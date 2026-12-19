import { query } from "@/lib/db";
import { requirePageUser } from "@/lib/auth";
import { listCharacters } from "@/lib/character-service";
import { serializeAsset } from "@/lib/assets";
import type { AssetRecord } from "@/lib/types";
import { CharactersClient } from "./characters-client";

export const metadata = { title: "人物定义" };
export const dynamic = "force-dynamic";

export default async function CharactersPage() {
  const user = await requirePageUser();
  const [characters, assetRows] = await Promise.all([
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
    thumbnailUrl: asset.thumbnailUrl,
    width: asset.width,
    height: asset.height
  }));
  return <CharactersClient initialCharacters={characters} assets={assets} />;
}
