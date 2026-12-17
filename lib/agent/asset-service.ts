import { randomUUID } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import sharp from "sharp";
import { lookup as mimeLookup } from "mime-types";
import { assertAssetAccess } from "@/lib/api-auth";
import { createAsset, serializeAsset } from "@/lib/assets";
import { env } from "@/lib/env";
import { HttpError } from "@/lib/http";
import type { SessionUser } from "@/lib/auth";
import { parseImageDataUrl } from "@/lib/image-import";
import {
  createVideoThumbnail,
  extensionFor,
  mediaKind,
  probeMedia,
  safeStoragePath
} from "@/lib/media";
import { assertSafeOutboundUrl } from "@/lib/providers/http";
import { ensureConfiguredStorage } from "@/lib/storage";
import type { AssetRecord } from "@/lib/types";
import { inspectAssetMedia } from "./media-inspection";

function accessibleAssetWhere() {
  return `($2::boolean = true
    OR a.owner_id = $1
    OR a.owner_id IS NULL
    OR (w.id IS NOT NULL AND (
      w.created_by = $1
      OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = w.team_id AND tm.user_id = $1)
      OR EXISTS (SELECT 1 FROM workflow_collaborators wc WHERE wc.workflow_id = w.id AND wc.user_id = $1)
    )))`;
}

export async function listAgentAssets(
  actor: SessionUser,
  options: { kind?: AssetRecord["kind"]; query?: string; limit?: number } = {}
) {
  const limit = Math.min(200, Math.max(1, Number(options.limit || 50)));
  const kind = options.kind && ["image", "video", "audio", "other"].includes(options.kind) ? options.kind : null;
  const search = (options.query || "").trim();
  const result = await query<AssetRecord>(
    `SELECT a.*
       FROM assets a
       LEFT JOIN runs r ON r.id = a.run_id
       LEFT JOIN workflows w ON w.id = r.workflow_id
      WHERE ${accessibleAssetWhere()}
        AND ($3::text IS NULL OR a.kind = $3)
        AND ($4::text = '' OR a.name ILIKE '%' || $4 || '%')
      ORDER BY a.created_at DESC
      LIMIT $5`,
    [actor.id, actor.role === "admin", kind, search, limit]
  );
  return result.rows.map(serializeAsset);
}

async function query<T extends Record<string, unknown>>(sql: string, values: unknown[]) {
  const { query: dbQuery } = await import("@/lib/db");
  return dbQuery<T>(sql, values);
}

export async function getAgentAssetRow(actor: SessionUser, assetId: string) {
  await assertAssetAccess(assetId, actor);
  const result = await query<AssetRecord>("SELECT * FROM assets WHERE id = $1", [assetId]);
  if (!result.rows[0]) throw new HttpError(404, "资产不存在");
  return result.rows[0];
}

export async function inspectAgentAsset(
  actor: SessionUser,
  assetId: string,
  options: { localPath?: boolean; includeFrames?: boolean; includeAudio?: boolean; maxFrames?: number } = {}
) {
  const asset = await getAgentAssetRow(actor, assetId);
  const inspected = await inspectAssetMedia(asset, options);
  return { ...inspected, url: serializeAsset(asset).url, thumbnailUrl: serializeAsset(asset).thumbnailUrl };
}

export async function importAgentAssetFromBuffer(
  actor: SessionUser,
  input: {
    fileName: string;
    declaredType: string;
    buffer: Buffer;
    source: string;
    metadata?: Record<string, unknown>;
  }
) {
  const maxBytes = env().MAX_UPLOAD_MB * 1024 * 1024;
  if (!input.buffer.length) throw new HttpError(400, "文件内容为空");
  if (input.buffer.length > maxBytes) throw new HttpError(413, `文件不能超过 ${env().MAX_UPLOAD_MB} MB`);
  const kind = mediaKind(input.declaredType);
  if (!["image", "video", "audio"].includes(kind)) throw new HttpError(415, "仅支持图片、视频或音频文件");
  const settings = await ensureConfiguredStorage();
  const root = settings.mediaRoot;
  const extension = extensionFor(input.declaredType, input.fileName);
  const relativePath = `uploads/${randomUUID()}${extension}`;
  const fullPath = safeStoragePath(relativePath, root);
  let thumbnailPath: string | null = null;
  try {
    await writeFile(fullPath, input.buffer);
    let mimeType = input.declaredType;
    let width: number | null = null;
    let height: number | null = null;
    let durationSeconds: number | null = null;
    if (kind === "image") {
      const image = sharp(input.buffer);
      const metadata = await image.metadata();
      width = metadata.width ?? null;
      height = metadata.height ?? null;
      mimeType = metadata.format ? `image/${metadata.format === "jpg" ? "jpeg" : metadata.format}` : input.declaredType;
      thumbnailPath = `thumbnails/${randomUUID()}.webp`;
      await sharp(input.buffer)
        .rotate()
        .resize({ width: 720, height: 720, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 82 })
        .toFile(safeStoragePath(thumbnailPath, root));
    } else {
      const probed = await probeMedia(fullPath);
      width = probed.width;
      height = probed.height;
      durationSeconds = probed.durationSeconds;
      if (kind === "video") {
        const candidate = `thumbnails/${randomUUID()}.jpg`;
        thumbnailPath = await createVideoThumbnail(fullPath, candidate, 0.5, root);
      }
    }
    const asset = await createAsset({
      kind: kind as AssetRecord["kind"],
      name: input.fileName,
      storagePath: relativePath,
      mimeType,
      sizeBytes: input.buffer.length,
      width,
      height,
      durationSeconds,
      source: input.source,
      thumbnailPath,
      ownerId: actor.id,
      storageRoot: root,
      metadata: input.metadata || {}
    });
    return serializeAsset(asset);
  } catch (error) {
    await unlink(fullPath).catch(() => undefined);
    if (thumbnailPath) await unlink(safeStoragePath(thumbnailPath, root)).catch(() => undefined);
    if (error instanceof HttpError) throw error;
    throw new HttpError(415, "无法解析该媒体文件");
  }
}

export async function importAgentAssetFromDataUrl(actor: SessionUser, dataUrl: string, name?: string) {
  const parsed = parseImageDataUrl(dataUrl);
  const format = parsed.mimeType.split("/")[1]?.replace("jpeg", "jpg") || "png";
  return importAgentAssetFromBuffer(actor, {
    fileName: name?.trim() || `agent-image.${format}`,
    declaredType: parsed.mimeType,
    buffer: parsed.buffer,
    source: "agent-data-url"
  });
}

export async function importAgentAssetFromUrl(actor: SessionUser, url: string) {
  const target = await assertSafeOutboundUrl(url);
  const response = await fetch(target, {
    redirect: "follow",
    signal: AbortSignal.timeout(45_000),
    headers: { "User-Agent": "NovaFlow-Studio/1.0", Accept: "image/*,video/*,audio/*" }
  });
  if (!response.ok) throw new HttpError(502, `媒体地址返回 HTTP ${response.status}`);
  const declaredType = (response.headers.get("content-type") || "application/octet-stream").split(";")[0].trim();
  const declaredSize = Number(response.headers.get("content-length") || 0);
  const maxBytes = env().MAX_UPLOAD_MB * 1024 * 1024;
  if (declaredSize > maxBytes) throw new HttpError(413, `文件不能超过 ${env().MAX_UPLOAD_MB} MB`);
  const buffer = Buffer.from(await response.arrayBuffer());
  let name = `agent-media-${randomUUID().slice(0, 8)}`;
  try {
    name = decodeURIComponent(new URL(url).pathname.split("/").pop() || name);
  } catch {}
  return importAgentAssetFromBuffer(actor, {
    fileName: name,
    declaredType,
    buffer,
    source: "agent-url",
    metadata: { originalUrl: url }
  });
}

export async function importAgentAssetFromPath(actor: SessionUser, filePath: string, name?: string) {
  const normalized = filePath.trim();
  if (!normalized || !isAbsolute(normalized)) throw new HttpError(400, "filePath 必须是绝对路径");
  const resolved = resolve(normalized);
  const maxBytes = env().MAX_UPLOAD_MB * 1024 * 1024;
  let buffer: Buffer;
  try {
    const stat = await import("node:fs/promises").then((fs) => fs.stat(resolved));
    if (stat.size > maxBytes) throw new HttpError(413, `文件不能超过 ${env().MAX_UPLOAD_MB} MB`);
    buffer = await readFile(resolved);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, `无法读取本地文件：${resolved}`);
  }
  const fileName = name?.trim() || resolved.split(/[\\/]/).pop() || `agent-file-${randomUUID().slice(0, 8)}`;
  const declaredType = String(mimeLookup(fileName) || "application/octet-stream");
  return importAgentAssetFromBuffer(actor, {
    fileName,
    declaredType,
    buffer,
    source: "agent-local-file",
    metadata: { sourcePath: resolved }
  });
}

export async function deleteAgentAsset(actor: SessionUser, assetId: string) {
  const asset = await getAgentAssetRow(actor, assetId);
  if (actor.role !== "admin" && asset.owner_id !== actor.id) {
    throw new HttpError(403, "Only the asset owner can delete it");
  }
  const { query: dbQuery } = await import("@/lib/db");
  await dbQuery("DELETE FROM assets WHERE id = $1", [assetId]);
  await unlink(safeStoragePath(asset.storage_path, asset.storage_root || undefined)).catch(() => undefined);
  if (asset.thumbnail_path) await unlink(safeStoragePath(asset.thumbnail_path, asset.storage_root || undefined)).catch(() => undefined);
  return { ok: true as const };
}
