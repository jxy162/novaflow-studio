import { NextResponse } from "next/server";
import { z } from "zod";
import { encryptSecret } from "@/lib/crypto";
import { query, withTransaction } from "@/lib/db";
import { requireAdminUser } from "@/lib/api-auth";
import { apiUser, assertMutationOrigin, HttpError, jsonError } from "@/lib/http";
import { PROVIDER_KINDS, type ProviderKind } from "@/lib/types";
import { endpointSummary, prepareProviderConfig } from "@/lib/providers/config";
import { migrateProviderConfigs } from "@/lib/providers/migrate";

export const runtime = "nodejs";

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

export async function GET() {
  try {
    await apiUser();
    await migrateProviderConfigs();
    const result = await query(
      `SELECT id, name, kind, base_url, config, secret_ciphertext, is_default, notes, category, sort_index, created_at, updated_at
         FROM providers ORDER BY COALESCE(sort_index, 999999), created_at ASC`
    );
    return NextResponse.json({ providers: result.rows.map(publicProvider) });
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
        name: z.string().trim().min(1).max(80),
        kind: z.enum(PROVIDER_KINDS),
        baseUrl: z.string().url().nullish().or(z.literal("")),
        config: z.record(z.string(), z.unknown()).default({}),
        apiKey: z.string().min(1).max(1000),
        notes: z.string().max(500).default(""),
        category: z.string().max(40).default("custom"),
        isDefault: z.boolean().default(false)
      })
      .parse(await request.json());
    const prepared = prepareProviderConfig(body.kind, body.baseUrl || null, body.config);
    if (prepared.error) throw new HttpError(400, prepared.error);
    const provider = await withTransaction(async (client) => {
      const count = await client.query<{ count: number; next_sort: number }>(
        "SELECT count(*)::int AS count, COALESCE(max(sort_index), -1) + 1 AS next_sort FROM providers"
      );
      const shouldDefault = body.isDefault || count.rows[0].count === 0;
      if (shouldDefault) await client.query("UPDATE providers SET is_default = false");
      const result = await client.query(
        `INSERT INTO providers (name, kind, base_url, config, secret_ciphertext, notes, category, sort_index, is_default)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         RETURNING id, name, kind, base_url, config, secret_ciphertext, is_default, notes, category, sort_index, created_at, updated_at`,
        [
          body.name,
          body.kind,
          body.baseUrl || null,
          JSON.stringify(prepared.config),
          encryptSecret({ apiKey: body.apiKey }),
          body.notes,
          body.category,
          count.rows[0].next_sort,
          shouldDefault
        ]
      );
      return result.rows[0];
    });
    return NextResponse.json({ provider: publicProvider(provider) }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
