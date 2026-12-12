import { NextResponse } from "next/server";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { query } from "@/lib/db";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const body = z
      .object({
        currentPassword: z.string().min(1).max(200),
        newPassword: z.string().min(8).max(72)
      })
      .parse(await request.json());
    const result = await query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [user.id]);
    if (!result.rowCount || !(await bcrypt.compare(body.currentPassword, result.rows[0].password_hash))) {
      return NextResponse.json({ error: "当前密码不正确" }, { status: 400 });
    }
    const hash = await bcrypt.hash(body.newPassword, 12);
    await query("UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1", [user.id, hash]);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
