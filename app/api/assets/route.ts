import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { serializeAsset } from "@/lib/assets";
import { apiUser, jsonError } from "@/lib/http";
import type { AssetRecord } from "@/lib/types";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const user = await apiUser();
    const url = new URL(request.url);
    const kind = url.searchParams.get("kind");
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") || 100)));
    const allowed = ["image", "video", "audio", "other"];
    const result =
      kind && allowed.includes(kind)
        ? await query<AssetRecord>(
            "SELECT * FROM assets WHERE owner_id = $1 AND kind = $2 ORDER BY created_at DESC LIMIT $3",
            [user.id, kind, limit]
          )
        : await query<AssetRecord>(
            "SELECT * FROM assets WHERE owner_id = $1 ORDER BY created_at DESC LIMIT $2",
            [user.id, limit]
          );
    return NextResponse.json({ assets: result.rows.map(serializeAsset) });
  } catch (error) {
    return jsonError(error);
  }
}
