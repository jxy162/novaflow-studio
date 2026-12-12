import { NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";

export const runtime = "nodejs";

export async function PATCH(request: Request) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const body = z
      .object({
        name: z.string().trim().min(1).max(60).optional(),
        email: z.string().trim().email().max(200).nullable().optional()
      })
      .parse(await request.json());
    if (body.email) {
      const duplicate = await query(
        "SELECT 1 FROM users WHERE lower(email) = lower($1) AND id <> $2",
        [body.email, user.id]
      );
      if (duplicate.rowCount) return NextResponse.json({ error: "该邮箱已被其他账号使用" }, { status: 409 });
    }
    const result = await query<{
      id: string;
      username: string;
      email: string | null;
      name: string;
      role: "admin" | "user";
    }>(
      `UPDATE users
          SET name = COALESCE($2, name),
              email = CASE WHEN $3::boolean THEN $4 ELSE email END,
              updated_at = now()
        WHERE id = $1
        RETURNING id, username, email, name, role`,
      [user.id, body.name ?? null, body.email !== undefined, body.email || null]
    );
    return NextResponse.json({ user: result.rows[0] });
  } catch (error) {
    return jsonError(error);
  }
}
