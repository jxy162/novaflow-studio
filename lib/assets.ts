import { query } from "./db";
import { fileViewUrl, publicAssetUrl } from "./media";
import type { AssetRecord } from "./types";

export async function getAsset(id: string) {
  const result = await query<AssetRecord>("SELECT * FROM assets WHERE id = $1", [id]);
  return result.rows[0] ?? null;
}

export function serializeAsset(asset: AssetRecord) {
  return {
    id: asset.id,
    kind: asset.kind,
    name: asset.name,
    storagePath: asset.storage_path,
    mimeType: asset.mime_type,
    sizeBytes: asset.size_bytes,
    width: asset.width,
    height: asset.height,
    durationSeconds: asset.duration_seconds,
    source: asset.source,
    thumbnailPath: asset.thumbnail_path,
    runId: asset.run_id,
    metadata: asset.metadata,
    createdAt: asset.created_at,
    externalStorage: Boolean(asset.storage_root),
    url: fileViewUrl(asset.storage_path),
    publicUrl: publicAssetUrl({ id: asset.id, storage_path: asset.storage_path }),
    thumbnailUrl: asset.thumbnail_path ? fileViewUrl(asset.thumbnail_path) : null
  };
}

export async function createAsset(input: {
  kind: AssetRecord["kind"];
  name: string;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
  width?: number | null;
  height?: number | null;
  durationSeconds?: number | null;
  source: string;
  thumbnailPath?: string | null;
  runId?: string | null;
  ownerId?: string | null;
  storageRoot?: string | null;
  metadata?: Record<string, unknown>;
}) {
  let ownerId = input.ownerId ?? null;
  if (!ownerId && input.runId) {
    const owner = await query<{ created_by: string | null }>(
      "SELECT created_by FROM runs WHERE id = $1",
      [input.runId]
    );
    ownerId = owner.rows[0]?.created_by ?? null;
  }
  const result = await query<AssetRecord>(
    `INSERT INTO assets
      (kind, name, storage_path, mime_type, size_bytes, width, height, duration_seconds, source, thumbnail_path, run_id, owner_id, storage_root, metadata)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     RETURNING *`,
    [
      input.kind,
      input.name,
      input.storagePath,
      input.mimeType,
      input.sizeBytes,
      input.width ?? null,
      input.height ?? null,
      input.durationSeconds ?? null,
      input.source,
      input.thumbnailPath ?? null,
      input.runId ?? null,
      ownerId,
      input.storageRoot ?? null,
      JSON.stringify(input.metadata ?? {})
    ]
  );
  return result.rows[0];
}