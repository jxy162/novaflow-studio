import { NextResponse } from "next/server";
import { unlink } from "node:fs/promises";
import { query } from "@/lib/db";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";
import { safeStoragePath } from "@/lib/media";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function DELETE(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    await apiUser();
    const { id } = await context.params;
    const result = await query<{ storage_path: string; thumbnail_path: string | null }>(
      "DELETE FROM assets WHERE id = $1 RETURNING storage_path, thumbnail_path",
      [id]
    );
    if (!result.rowCount) return NextResponse.json({ error: "资产不存在" }, { status: 404 });
    const asset = result.rows[0];
    await unlink(safeStoragePath(asset.storage_path)).catch(() => undefined);
    if (asset.thumbnail_path) await unlink(safeStoragePath(asset.thumbnail_path)).catch(() => undefined);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
