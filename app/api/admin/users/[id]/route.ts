import { NextResponse } from "next/server";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { requireAdminUser } from "@/lib/api-auth";
import { env } from "@/lib/env";
import { query } from "@/lib/db";
import { assertMutationOrigin, HttpError, jsonError } from "@/lib/http";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    const admin = await requireAdminUser();
    const { id } = await context.params;
    const body = z
      .object({
        name: z.string().trim().min(1).max(60).optional(),
        email: z.string().email().max(200).nullable().optional(),
        role: z.enum(["admin", "user"]).optional(),
        isActive: z.boolean().optional(),
        tokenLimit: z.number().int().min(0).optional(),
        password: z.string().min(8).max(72).optional()
      })
      .parse(await request.json());
    if (id === admin.id && (body.role === "user" || body.isActive === false)) {
      throw new HttpError(400, "不能降级或停用当前登录的管理员");
    }
    const existing = await query<{ id: string }>("SELECT id FROM users WHERE id = $1", [id]);
    if (!existing.rowCount) throw new HttpError(404, "用户不存在");
    if (body.email) {
      const duplicate = await query(
        "SELECT 1 FROM users WHERE lower(email) = lower($1) AND id <> $2",
        [body.email, id]
      );
      if (duplicate.rowCount) throw new HttpError(409, "该邮箱已被其他账号使用");
    }
    const hash = body.password ? await bcrypt.hash(body.password, 12) : null;
    const result = await query<{
      id: string;
      username: string;
      email: string | null;
      name: string;
      role: string;
      is_active: boolean;
      token_limit: string;
    }>(
      `UPDATE users
          SET name = COALESCE($2, name),
              email = CASE WHEN $3::boolean THEN $4 ELSE email END,
              role = COALESCE($5, role),
              is_active = COALESCE($6, is_active),
              token_limit = COALESCE($7, token_limit),
              password_hash = COALESCE($8, password_hash),
              updated_at = now()
        WHERE id = $1
        RETURNING id, username, email, name, role, is_active, token_limit`,
      [
        id,
        body.name ?? null,
        body.email !== undefined,
        body.email || null,
        body.role ?? null,
        body.isActive ?? null,
        body.tokenLimit ?? null,
        hash
      ]
    );
    return NextResponse.json({ user: result.rows[0] });
  } catch (error) {
    return jsonError(error);
  }
}
