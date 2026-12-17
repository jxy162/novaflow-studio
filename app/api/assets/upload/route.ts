import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { writeFile, unlink } from "node:fs/promises";
import sharp from "sharp";
import { lookup as mimeLookup } from "mime-types";
import { createAsset, serializeAsset } from "@/lib/assets";
import { env } from "@/lib/env";
import { apiUser, assertMutationOrigin, HttpError, jsonError } from "@/lib/http";
import {
  createVideoThumbnail,
  extensionFor,
  mediaKind,
  probeMedia,
  safeStoragePath
} from "@/lib/media";
import { ensureConfiguredStorage } from "@/lib/storage";
import { withStorageMutationAccess } from "@/lib/storage-lock";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let relativePath: string | null = null;
  let root: string | null = null;
  try {
    assertMutationOrigin(request);
    return await withStorageMutationAccess(async () => {
    const user = await apiUser();
    const form = await request.formData();
    const value = form.get("file");
    if (!value || typeof (value as File).arrayBuffer !== "function") {
      throw new HttpError(400, "请选择要上传的文件");
    }
    const file = value as File;
    const maxBytes = env().MAX_UPLOAD_MB * 1024 * 1024;
    if (file.size <= 0) throw new HttpError(400, "文件为空");
    if (file.size > maxBytes) {
      throw new HttpError(413, `文件不能超过 ${env().MAX_UPLOAD_MB} MB`);
    }
    const declaredType = file.type || String(mimeLookup(file.name) || "application/octet-stream");
    const kind = mediaKind(declaredType);
    if (!["image", "video", "audio"].includes(kind)) {
      throw new HttpError(415, "仅支持图片、视频或音频文件");
    }
    const settings = await ensureConfiguredStorage();
    root = settings.mediaRoot;
    const extension = extensionFor(declaredType, file.name);
    relativePath = `uploads/${randomUUID()}${extension}`;
    const fullPath = safeStoragePath(relativePath, root);
    const buffer = Buffer.from(await file.arrayBuffer());
    await writeFile(fullPath, buffer);

    let mimeType = declaredType;
    let width: number | null = null;
    let height: number | null = null;
    let durationSeconds: number | null = null;
    let thumbnailPath: string | null = null;

    if (kind === "image") {
      try {
        const image = sharp(buffer);
        const metadata = await image.metadata();
        width = metadata.width ?? null;
        height = metadata.height ?? null;
        mimeType = metadata.format ? `image/${metadata.format === "jpg" ? "jpeg" : metadata.format}` : declaredType;
        thumbnailPath = `thumbnails/${randomUUID()}.webp`;
        await sharp(buffer)
          .rotate()
          .resize({ width: 720, height: 720, fit: "inside", withoutEnlargement: true })
          .webp({ quality: 82 })
          .toFile(safeStoragePath(thumbnailPath, root));
      } catch {
        throw new HttpError(415, "无法解析该图片文件");
      }
    } else if (kind === "video") {
      const probed = await probeMedia(fullPath);
      width = probed.width;
      height = probed.height;
      durationSeconds = probed.durationSeconds;
      const candidate = `thumbnails/${randomUUID()}.jpg`;
      thumbnailPath = await createVideoThumbnail(fullPath, candidate, 0.5, root);
    }

    const asset = await createAsset({
      kind,
      name: file.name,
      storagePath: relativePath,
      mimeType,
      sizeBytes: file.size,
      width,
      height,
      durationSeconds,
      source: "upload",
      thumbnailPath,
      ownerId: user.id,
      storageRoot: root
    });
    relativePath = null;
    return NextResponse.json({ asset: serializeAsset(asset) }, { status: 201 });
    });
  } catch (error) {
    if (relativePath) await unlink(safeStoragePath(relativePath, root)).catch(() => undefined);
    return jsonError(error);
  }
}
