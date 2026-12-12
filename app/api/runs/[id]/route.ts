import { NextResponse } from "next/server";
import { serializeAsset } from "@/lib/assets";
import { query } from "@/lib/db";
import { assertRunAccess } from "@/lib/api-auth";
import { apiUser, jsonError } from "@/lib/http";
import type { AssetRecord } from "@/lib/types";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  try {
    const user = await apiUser();
    const { id } = await context.params;
    await assertRunAccess(id, user);
    const url = new URL(request.url);
    const eventLimit = Math.min(500, Math.max(1, Number(url.searchParams.get("eventLimit") || 200)));
    const runs = await query("SELECT * FROM runs WHERE id = $1", [id]);
    const [events, assets] = await Promise.all([
      query("SELECT * FROM run_events WHERE run_id = $1 ORDER BY id ASC LIMIT $2", [id, eventLimit]),
      query<AssetRecord>("SELECT * FROM assets WHERE run_id = $1 ORDER BY created_at ASC", [id])
    ]);
    return NextResponse.json({
      run: runs.rows[0],
      events: events.rows,
      assets: assets.rows.map(serializeAsset)
    });
  } catch (error) {
    return jsonError(error);
  }
}
