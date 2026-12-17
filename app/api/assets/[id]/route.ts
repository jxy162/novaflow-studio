import { NextResponse } from "next/server";
import { unlink } from "node:fs/promises";
import { query } from "@/lib/db";
import { assertAssetAccess } from "@/lib/api-auth";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";
import { safeStoragePath } from "@/lib/media";
import { withStorageMutationAccess } from "@/lib/storage-lock";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function DELETE(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    return await withStorageMutationAccess(async () => {
    const user = await apiUser();
    const { id } = await context.params;
    const asset = await assertAssetAccess(id, user);
    if (user.role !== "admin" && asset.owner_id !== user.id) {
      return NextResponse.json({ error: "Only the asset owner can delete it" }, { status: 403 });
    }
    await query("DELETE FROM assets WHERE id = $1", [id]);
    await unlink(safeStoragePath(asset.storage_path, asset.storage_root)).catch(() => undefined);
    if (asset.thumbnail_path) await unlink(safeStoragePath(asset.thumbnail_path, asset.storage_root)).catch(() => undefined);
    return NextResponse.json({ ok: true });
    });
  } catch (error) {
    return jsonError(error);
  }
}
