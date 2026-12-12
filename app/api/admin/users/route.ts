import { NextResponse } from "next/server";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { getAdminUsers } from "@/lib/admin";
import { requireAdminUser } from "@/lib/api-auth";
import { env } from "@/lib/env";
import { query } from "@/lib/db";
import { assertMutationOrigin, jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireAdminUser();
    if (env().NOVAFLOW_DESKTOP) return NextResponse.json({ error: "桌面版不提供用户管理" }, { status: 403 });
    const search = new URL(request.url).searchParams.get("q") || "";
    return NextResponse.json({ users: await getAdminUsers(search) });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    await requireAdminUser();
    const body = z
      .object({
        username: z.string().trim().regex(/^[\p{L}\p{N}_-]{3,32}$/u),
        password: z.string().min(8).max(72),
        name: z.string().trim().min(1).max(60).optional(),
        email: z.string().email().max(200).nullable().optional(),
        role: z.enum(["admin", "user"]).default("user"),
        tokenLimit: z.number().int().min(0).default(0)
      })
      .parse(await request.json());
    const existing = await query(
      "SELECT 1 FROM users WHERE lower(username) = lower($1) OR ($2::text IS NOT NULL AND lower(email) = lower($2))",
      [body.username, body.email || null]
    );
    if (existing.rowCount) return NextResponse.json({ error: "用户名或邮箱已存在" }, { status: 409 });
    const hash = await bcrypt.hash(body.password, 12);
    const result = await query<{ id: string }>(
      `INSERT INTO users (username, email, name, password_hash, role, is_active, token_limit)
       VALUES ($1,$2,$3,$4,$5,true,$6) RETURNING id`,
      [body.username, body.email || null, body.name || body.username, hash, body.role, body.tokenLimit]
    );
    return NextResponse.json({ id: result.rows[0].id }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
