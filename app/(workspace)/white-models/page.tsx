import { query } from "@/lib/db";
import { requirePageUser } from "@/lib/auth";
import { listCharacters, listWhiteModels } from "@/lib/character-service";
import { serializeAsset } from "@/lib/assets";
import type { AssetRecord } from "@/lib/types";
import { WhiteModelsClient } from "./white-models-client";

export const metadata = { title: "白模设计" };
export const dynamic = "force-dynamic";

export default async function WhiteModelsPage() {
  const user = await requirePageUser();
  const [whiteModels, characters, assetRows] = await Promise.all([
    listWhiteModels(user),
    listCharacters(user),
    query<AssetRecord>(
      "SELECT * FROM assets WHERE owner_id = $1 AND kind = 'image' ORDER BY created_at DESC LIMIT 200",
      [user.id]
    )
  ]);
  const assets = assetRows.rows.map(serializeAsset).map((asset) => ({
    id: asset.id,
    name: asset.name,
    url: asset.url,
    thumbnailUrl: asset.thumbnailUrl
  }));
  return <WhiteModelsClient initialWhiteModels={whiteModels} characters={characters} assets={assets} />;
}
