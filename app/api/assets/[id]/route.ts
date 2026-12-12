import { NextResponse } from "next/server";
import { unlink } from "node:fs/promises";
import { query } from "@/lib/db";
import { assertAssetAccess } from "@/lib/api-auth";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";
import { safeStoragePath } from "@/lib/media";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function DELETE(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const { id } = await context.params;
    const asset = await assertAssetAccess(id, user);
    await query("DELETE FROM assets WHERE id = $1", [id]);
    await unlink(safeStoragePath(asset.storage_path)).catch(() => undefined);
    if (asset.thumbnail_path) await unlink(safeStoragePath(asset.thumbnail_path)).catch(() => undefined);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
