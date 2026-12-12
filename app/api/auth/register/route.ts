import { NextResponse } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { assertMutationOrigin, jsonError } from "@/lib/http";

export const runtime = "nodejs";

const registerAttempts = new Map<string, { count: number; resetAt: number }>();

function clientKey(request: Request) {
  return request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
}

export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    if (!env().ALLOW_REGISTRATION) {
      return NextResponse.json({ error: "当前部署已关闭注册" }, { status: 403 });
    }
    const key = clientKey(request);
    const now = Date.now();
    const bucket = registerAttempts.get(key);
    if (bucket && bucket.resetAt > now && bucket.count >= 5) {
      return NextResponse.json({ error: "注册请求过多，请稍后再试" }, { status: 429 });
    }
    const body = z
      .object({
        username: z
          .string()
          .trim()
          .regex(/^[\p{L}\p{N}_-]{3,32}$/u, "用户名需为 3-32 位字母、数字、下划线或短横线"),
        password: z.string().min(8, "密码至少 8 位").max(72, "密码最多 72 位")
      })
      .parse(await request.json());

    const { query } = await import("@/lib/db");
    const duplicate = await query("SELECT 1 FROM users WHERE lower(username) = lower($1)", [body.username]);
    if (duplicate.rowCount) {
      return NextResponse.json({ error: "该用户名已被使用" }, { status: 409 });
    }
    const bcrypt = (await import("bcryptjs")).default;
    const hash = await bcrypt.hash(body.password, 12);
    let result;
    try {
      result = await query<{
        id: string;
        username: string;
        email: string | null;
        name: string;
        role: "admin" | "user";
      }>(
        `INSERT INTO users (username, email, name, password_hash, role, is_active, token_limit, last_login_at)
         VALUES ($1, NULL, $2, $3, 'user', true, $4, now())
         RETURNING id, username, email, name, role`,
        [body.username, body.username, hash, env().DEFAULT_TOKEN_LIMIT]
      );
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "23505") {
        return NextResponse.json({ error: "该用户名已被使用" }, { status: 409 });
      }
      throw error;
    }
    registerAttempts.set(key, {
      count: bucket && bucket.resetAt > now ? bucket.count + 1 : 1,
      resetAt: bucket && bucket.resetAt > now ? bucket.resetAt : now + 60 * 60_000
    });
    const user = result.rows[0];
    const { createSession } = await import("@/lib/auth");
    await createSession(user);
    return NextResponse.json({ user }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
