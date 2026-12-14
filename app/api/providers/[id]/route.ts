import { NextResponse } from "next/server";
import { z } from "zod";
import { encryptSecret } from "@/lib/crypto";
import { query, withTransaction } from "@/lib/db";
import { requireAdminUser } from "@/lib/api-auth";
import { assertMutationOrigin, HttpError, jsonError } from "@/lib/http";
import { PROVIDER_KINDS, type ProviderKind } from "@/lib/types";
import { endpointSummary, prepareProviderConfig } from "@/lib/providers/config";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

function publicProvider(row: Record<string, unknown>) {
  const prepared = prepareProviderConfig(
    row.kind as ProviderKind,
    row.base_url as string | null,
    (row.config || {}) as Record<string, unknown>
  );
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    baseUrl: row.base_url,
    config: prepared.config,
    configError: prepared.error,
    configWarnings: prepared.warnings || [],
    protocol: prepared.protocol || prepared.config.protocol || row.kind,
    endpointErrors: prepared.endpointErrors || {},
    resolvedEndpoints: endpointSummary(
      prepared.config,
      String(prepared.config.defaultModel || "")
    ),
    hasSecret: Boolean(row.secret_ciphertext),
    isDefault: Boolean(row.is_default),
    notes: row.notes || "",
    category: row.category || "custom",
    sortIndex: Number(row.sort_index || 0),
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
        apiKey: z.string().max(1000).optional(),
        notes: z.string().max(500).optional(),
        category: z.string().max(40).optional(),
        isDefault: z.boolean().optional()
      })
      .parse(await request.json());
    const existing = await query<{
      secret_ciphertext: string;
      kind: "fal" | "replicate" | "runway" | "custom";
      base_url: string | null;
      config: Record<string, unknown>;
    }>(
      "SELECT secret_ciphertext, kind, base_url, config FROM providers WHERE id = $1",
      [id]
    );
    if (!existing.rowCount) return NextResponse.json({ error: "模型服务不存在" }, { status: 404 });
    const current = existing.rows[0];
    const mergedKind = body.kind ?? current.kind;
    const mergedBaseUrl = body.baseUrl !== undefined ? body.baseUrl || null : current.base_url;
    let preparedConfig = { ...(current.config || {}), ...(body.config || {}) };
    if (body.kind || body.config || body.baseUrl !== undefined) {
      const prepared = prepareProviderConfig(mergedKind, mergedBaseUrl, preparedConfig);
      if (prepared.error) throw new HttpError(400, prepared.error);
      preparedConfig = prepared.config;
    }
    const provider = await withTransaction(async (client) => {
      if (body.isDefault) await client.query("UPDATE providers SET is_default = false WHERE id <> $1", [id]);
      const result = await client.query(
        `UPDATE providers
            SET name = COALESCE($2, name),
                kind = COALESCE($3, kind),
                base_url = CASE WHEN $4::boolean THEN $5 ELSE base_url END,
                config = COALESCE($6, config),
                secret_ciphertext = $7,
                notes = COALESCE($8, notes),
                category = COALESCE($9, category),
                is_default = COALESCE($10, is_default),
                updated_at = now()
          WHERE id = $1
          RETURNING id, name, kind, base_url, config, secret_ciphertext, is_default, notes, category, sort_index, created_at, updated_at`,
        [
          id,
          body.name ?? null,
          body.kind ?? null,
          body.baseUrl !== undefined,
          body.baseUrl || null,
          body.config || body.kind || body.baseUrl !== undefined ? JSON.stringify(preparedConfig) : null,
          body.apiKey ? encryptSecret({ apiKey: body.apiKey }) : current.secret_ciphertext,
          body.notes ?? null,
          body.category ?? null,
          body.isDefault ?? null
        ]
      );
      const hasDefault = await client.query("SELECT 1 FROM providers WHERE is_default = true LIMIT 1");
      if (!hasDefault.rowCount) {
        await client.query(
          "UPDATE providers SET is_default = true WHERE id = (SELECT id FROM providers ORDER BY COALESCE(sort_index, 999999), created_at LIMIT 1)"
        );
      }
      return result.rows[0];
    });
    return NextResponse.json({ provider: publicProvider(provider) });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    await requireAdminUser();
    const { id } = await context.params;
    await withTransaction(async (client) => {
      const result = await client.query("DELETE FROM providers WHERE id = $1 RETURNING id", [id]);
      if (!result.rowCount) throw new Error("模型服务不存在");
      const hasDefault = await client.query("SELECT 1 FROM providers WHERE is_default = true LIMIT 1");
      if (!hasDefault.rowCount) {
        await client.query(
          "UPDATE providers SET is_default = true WHERE id = (SELECT id FROM providers ORDER BY COALESCE(sort_index, 999999), created_at LIMIT 1)"
        );
      }
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
