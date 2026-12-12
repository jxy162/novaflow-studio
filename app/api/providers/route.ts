import { NextResponse } from "next/server";
import { z } from "zod";
import { encryptSecret } from "@/lib/crypto";
import { query } from "@/lib/db";
import { requireAdminUser } from "@/lib/api-auth";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";
import { PROVIDER_KINDS } from "@/lib/types";

export const runtime = "nodejs";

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

export async function GET() {
  try {
    await apiUser();
    const result = await query(
      `SELECT id, name, kind, base_url, config, secret_ciphertext, created_at, updated_at
         FROM providers ORDER BY created_at ASC`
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
        apiKey: z.string().min(1).max(1000)
      })
      .parse(await request.json());
    const result = await query(
      `INSERT INTO providers (name, kind, base_url, config, secret_ciphertext)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING id, name, kind, base_url, config, secret_ciphertext, created_at, updated_at`,
      [
        body.name,
        body.kind,
        body.baseUrl || null,
        JSON.stringify(body.config),
        encryptSecret({ apiKey: body.apiKey })
      ]
    );
    return NextResponse.json({ provider: publicProvider(result.rows[0]) }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
