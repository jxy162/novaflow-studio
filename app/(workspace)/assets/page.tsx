import { query } from "@/lib/db";
import { requirePageUser } from "@/lib/auth";
import { serializeAsset } from "@/lib/assets";
import { AssetsClient } from "./assets-client";
import type { AssetRecord } from "@/lib/types";

export const metadata = { title: "资产库" };
export const dynamic = "force-dynamic";

export default async function AssetsPage() {
  await requirePageUser();
  const result = await query<AssetRecord>("SELECT * FROM assets ORDER BY created_at DESC LIMIT 200");
  return <AssetsClient initialAssets={result.rows.map(serializeAsset)} />;
}
