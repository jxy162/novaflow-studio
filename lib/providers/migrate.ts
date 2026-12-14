import { query } from "../db";
import { prepareProviderConfig } from "./config";

let migrated = false;

export async function migrateProviderConfigs() {
  if (migrated) return 0;
  migrated = true;
  const result = await query<{
    id: string;
    kind: "fal" | "replicate" | "runway" | "custom";
    base_url: string | null;
    config: Record<string, unknown>;
  }>("SELECT id, kind, base_url, config FROM providers");
  let updated = 0;
  for (const row of result.rows) {
    if (row.kind !== "custom") continue;
    const prepared = prepareProviderConfig(row.kind, row.base_url, row.config || {});
    if (JSON.stringify(prepared.config) === JSON.stringify(row.config || {})) continue;
    await query("UPDATE providers SET config = $2, updated_at = now() WHERE id = $1", [
      row.id,
      JSON.stringify(prepared.config)
    ]);
    updated += 1;
  }
  return updated;
}
