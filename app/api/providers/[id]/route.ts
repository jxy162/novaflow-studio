import { NextResponse } from "next/server";
import { z } from "zod";
import { encryptSecret } from "@/lib/crypto";
import { query } from "@/lib/db";
import { requireAdminUser } from "@/lib/api-auth";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";
import { PROVIDER_KINDS } from "@/lib/types";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

function publicProvider(row: Record<string, unknown>) {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    baseUrl: row.base_url,
    config: row.config,
    hasSecret: Boolean(row.secret_ciphertext),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export async function PATCH(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    await requireAdminUser();
    const { id } = await context.params;
    const body = z
      .object({
        name: z.string().trim().min(1).max(80).optional(),
        kind: z.enum(PROVIDER_KINDS).optional(),
        baseUrl: z.string().url().nullish().or(z.literal("")).optional(),
        config: z.record(z.string(), z.unknown()).optional(),
        apiKey: z.string().max(1000).optional()
      })
      .parse(await request.json());
    const existing = await query<{ secret_ciphertext: string }>(
      "SELECT secret_ciphertext FROM providers WHERE id = $1",
      [id]
    );
    if (!existing.rowCount) return NextResponse.json({ error: "模型服务不存在" }, { status: 404 });
    const result = await query(
      `UPDATE providers
          SET name = COALESCE($2, name),
              kind = COALESCE($3, kind),
              base_url = CASE WHEN $4::boolean THEN $5 ELSE base_url END,
              config = COALESCE($6, config),
              secret_ciphertext = $7,
              updated_at = now()
        WHERE id = $1
        RETURNING id, name, kind, base_url, config, secret_ciphertext, created_at, updated_at`,
      [
        id,
        body.name ?? null,
        body.kind ?? null,
        body.baseUrl !== undefined,
        body.baseUrl || null,
        body.config ? JSON.stringify(body.config) : null,
        body.apiKey ? encryptSecret({ apiKey: body.apiKey }) : existing.rows[0].secret_ciphertext
      ]
    );
    return NextResponse.json({ provider: publicProvider(result.rows[0]) });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    await requireAdminUser();
    const { id } = await context.params;
    const result = await query("DELETE FROM providers WHERE id = $1 RETURNING id", [id]);
    if (!result.rowCount) return NextResponse.json({ error: "模型服务不存在" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
