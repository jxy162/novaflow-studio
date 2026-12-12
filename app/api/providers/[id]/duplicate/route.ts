import { NextResponse } from "next/server";
import { query, withTransaction } from "@/lib/db";
import { requireAdminUser } from "@/lib/api-auth";
import { assertMutationOrigin, HttpError, jsonError } from "@/lib/http";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    await requireAdminUser();
    const { id } = await context.params;
    const provider = await withTransaction(async (client) => {
      const source = await client.query<{
        name: string;
        kind: string;
        base_url: string | null;
        config: Record<string, unknown>;
        secret_ciphertext: string;
        notes: string;
        category: string;
      }>(
        "SELECT name, kind, base_url, config, secret_ciphertext, notes, category FROM providers WHERE id = $1",
        [id]
      );
      if (!source.rowCount) throw new HttpError(404, "模型服务不存在");
      const row = source.rows[0];
      const sort = await client.query<{ next_sort: number }>(
        "SELECT COALESCE(max(sort_index), -1) + 1 AS next_sort FROM providers"
      );
      const result = await client.query(
        `INSERT INTO providers (name, kind, base_url, config, secret_ciphertext, notes, category, sort_index, is_default)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,false)
         RETURNING id, name, kind, base_url, config, secret_ciphertext, is_default, notes, category, sort_index, created_at, updated_at`,
        [
          `${row.name} 副本`,
          row.kind,
          row.base_url,
          JSON.stringify(row.config),
          row.secret_ciphertext,
          row.notes,
          row.category,
          sort.rows[0].next_sort
        ]
      );
      return result.rows[0];
    });
    return NextResponse.json(
      {
        provider: {
          id: provider.id,
          name: provider.name,
          kind: provider.kind,
          baseUrl: provider.base_url,
          config: provider.config,
          hasSecret: true,
          isDefault: provider.is_default,
          notes: provider.notes,
          category: provider.category,
          sortIndex: provider.sort_index,
          createdAt: provider.created_at,
          updatedAt: provider.updated_at
        }
      },
      { status: 201 }
    );
  } catch (error) {
    return jsonError(error);
  }
}
