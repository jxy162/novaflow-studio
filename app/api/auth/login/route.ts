import { NextResponse } from "next/server";
import { z } from "zod";
import { createSession } from "@/lib/auth";
import { query } from "@/lib/db";
import { assertMutationOrigin, jsonError } from "@/lib/http";

export const runtime = "nodejs";

const attempts = new Map<string, { count: number; resetAt: number }>();

function clientKey(request: Request) {
  return request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
}

export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    const key = clientKey(request);
    const now = Date.now();
    const bucket = attempts.get(key);
    if (bucket && bucket.resetAt > now && bucket.count >= 10) {
      return NextResponse.json({ error: "尝试次数过多，请稍后再试" }, { status: 429 });
    }
    const raw = (await request.json()) as Record<string, unknown>;
    const body = z
      .object({
        identifier: z.string().trim().min(3).max(200).optional(),
        username: z.string().trim().min(3).max(200).optional(),
        email: z.string().trim().min(3).max(200).optional(),
        password: z.string().min(1).max(200)
      })
      .parse(raw);
    const identifier = body.identifier || body.username || body.email || "";
    const result = await query<{
      id: string;
      username: string;
      email: string | null;
      name: string;
      role: "admin" | "user";
      password_hash: string;
      is_active: boolean;
    }>(
      `SELECT id, username, email, name, role, password_hash, is_active
         FROM users
        WHERE lower(username) = lower($1)
           OR (email IS NOT NULL AND lower(email) = lower($1))
        LIMIT 1`,
      [identifier]
    );
    const user = result.rows[0];
    const bcrypt = (await import("bcryptjs")).default;
    const valid = user ? await bcrypt.compare(body.password, user.password_hash) : false;
    if (!user || !valid || !user.is_active) {
      attempts.set(key, {
        count: bucket && bucket.resetAt > now ? bucket.count + 1 : 1,
        resetAt: bucket && bucket.resetAt > now ? bucket.resetAt : now + 15 * 60_000
      });
      return NextResponse.json({ error: "用户名或密码错误" }, { status: 401 });
    }
    attempts.delete(key);
    await query("UPDATE users SET last_login_at = now() WHERE id = $1", [user.id]);
    const sessionUser = {
      id: user.id,
      username: user.username,
      email: user.email,
      name: user.name,
      role: user.role
    };
    await createSession(sessionUser);
    return NextResponse.json({ user: sessionUser });
  } catch (error) {
    return jsonError(error);
  }
}
