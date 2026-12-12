import { query } from "@/lib/db";
import { requireAdminPage } from "@/lib/auth";
import { ProvidersClient } from "./providers-client";
import type { ProviderPublic } from "@/lib/types";

export const metadata = { title: "模型配置" };
export const dynamic = "force-dynamic";

export default async function ProvidersPage() {
  await requireAdminPage();
  const result = await query(
    `SELECT id, name, kind, base_url, config, secret_ciphertext, is_default, notes, category, sort_index, created_at, updated_at
       FROM providers ORDER BY COALESCE(sort_index, 999999), created_at ASC`
  );
  const providers: ProviderPublic[] = result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    kind: row.kind,
    baseUrl: row.base_url,
    config: row.config,
    hasSecret: Boolean(row.secret_ciphertext),
    isDefault: Boolean(row.is_default),
    notes: row.notes || "",
    category: row.category || "custom",
    sortIndex: Number(row.sort_index || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }));
  return <ProvidersClient initialProviders={providers} />;
}
