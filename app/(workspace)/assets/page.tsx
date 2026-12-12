import { query } from "@/lib/db";
import { requirePageUser } from "@/lib/auth";
import { serializeAsset } from "@/lib/assets";
import { AssetsClient } from "./assets-client";
import type { AssetRecord } from "@/lib/types";

export const metadata = { title: "资产库" };
export const dynamic = "force-dynamic";

export default async function AssetsPage() {
  const user = await requirePageUser();
  const result = await query<AssetRecord>(
    "SELECT * FROM assets WHERE owner_id = $1 ORDER BY created_at DESC LIMIT 200",
    [user.id]
  );
  return <AssetsClient initialAssets={result.rows.map(serializeAsset)} />;
}
