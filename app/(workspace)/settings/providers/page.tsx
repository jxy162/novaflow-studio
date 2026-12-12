import { query } from "@/lib/db";
import { requireAdminPage } from "@/lib/auth";
import { ProvidersClient } from "./providers-client";
import type { ProviderPublic } from "@/lib/types";

export const metadata = { title: "模型服务" };
export const dynamic = "force-dynamic";

export default async function ProvidersPage() {
  await requireAdminPage();
  const result = await query(
    `SELECT id, name, kind, base_url, config, secret_ciphertext, created_at, updated_at
       FROM providers ORDER BY created_at ASC`
  );
  const providers: ProviderPublic[] = result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    kind: row.kind,
    baseUrl: row.base_url,
    config: row.config,
    hasSecret: Boolean(row.secret_ciphertext),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }));
  return <ProvidersClient initialProviders={providers} />;
}
