import { NextResponse } from "next/server";
import { z } from "zod";
import bcrypt from "bcryptjs";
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
    const body = z
      .object({ email: z.string().email(), password: z.string().min(1).max(200) })
      .parse(await request.json());
    const result = await query<{ id: string; email: string; name: string; password_hash: string }>(
      "SELECT id, email, name, password_hash FROM users WHERE lower(email) = lower($1)",
      [body.email.trim()]
    );
    const user = result.rows[0];
    const valid = user ? await bcrypt.compare(body.password, user.password_hash) : false;
    if (!user || !valid) {
      attempts.set(key, {
        count: bucket && bucket.resetAt > now ? bucket.count + 1 : 1,
        resetAt: bucket && bucket.resetAt > now ? bucket.resetAt : now + 15 * 60_000
      });
      return NextResponse.json({ error: "邮箱或密码错误" }, { status: 401 });
    }
    attempts.delete(key);
    const sessionUser = { id: user.id, email: user.email, name: user.name };
    await createSession(sessionUser);
    return NextResponse.json({ user: sessionUser });
  } catch (error) {
    return jsonError(error);
  }
}
