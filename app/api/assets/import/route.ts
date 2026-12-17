import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { writeFile, unlink } from "node:fs/promises";
import sharp from "sharp";
import { createAsset, serializeAsset } from "@/lib/assets";
import { env } from "@/lib/env";
import { apiUser, assertMutationOrigin, HttpError, jsonError } from "@/lib/http";
import { extensionFor, safeStoragePath } from "@/lib/media";
import { assertSafeOutboundUrl } from "@/lib/providers/http";
import { parseImageDataUrl } from "@/lib/image-import";
import { ensureConfiguredStorage } from "@/lib/storage";
import { withStorageMutationAccess } from "@/lib/storage-lock";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let relativePath: string | null = null;
  let thumbnailPath: string | null = null;
  let root: string | null = null;
  try {
    assertMutationOrigin(request);
    return await withStorageMutationAccess(async () => {
    const user = await apiUser();
    const body = (await request.json()) as { url?: unknown; dataUrl?: unknown };
    const url = typeof body.url === "string" ? body.url.trim() : "";
    const dataUrl = typeof body.dataUrl === "string" ? body.dataUrl.trim() : "";
    if (!url && !dataUrl) throw new HttpError(400, "请提供图片 URL 或 Data URL");
    const maxBytes = env().MAX_UPLOAD_MB * 1024 * 1024;
    let buffer: Buffer;
    let declaredType = "image/png";
    if (dataUrl) {
      const parsed = parseImageDataUrl(dataUrl);
      buffer = parsed.buffer;
      declaredType = parsed.mimeType;
    } else {
      const target = await assertSafeOutboundUrl(url);
      const response = await fetch(target, {
        redirect: "follow",
        signal: AbortSignal.timeout(45_000),
        headers: { "User-Agent": "NovaFlow-Studio/1.0", Accept: "image/*" }
      });
      if (!response.ok) throw new HttpError(502, `图片地址返回 HTTP ${response.status}`);
      declaredType = (response.headers.get("content-type") || "application/octet-stream").split(";")[0].trim();
      const declaredSize = Number(response.headers.get("content-length") || 0);
      if (declaredSize > maxBytes) throw new HttpError(413, `图片不能超过 ${env().MAX_UPLOAD_MB} MB`);
      buffer = Buffer.from(await response.arrayBuffer());
    }
    if (!buffer.length) throw new HttpError(400, "图片内容为空");
    if (buffer.length > maxBytes) throw new HttpError(413, `图片不能超过 ${env().MAX_UPLOAD_MB} MB`);

    const settings = await ensureConfiguredStorage();
    root = settings.mediaRoot;
    let metadata: sharp.Metadata;
    try {
      metadata = await sharp(buffer).metadata();
    } catch {
      throw new HttpError(415, "该地址不是可识别的图片，或图片格式不受支持");
    }
    const format = metadata.format === "jpg" ? "jpeg" : metadata.format || "png";
    const mimeType = `image/${format}`;
    const extension = extensionFor(mimeType, "", url || ".png");
    relativePath = `uploads/${randomUUID()}${extension}`;
    const fullPath = safeStoragePath(relativePath, root);
    await writeFile(fullPath, buffer);

    thumbnailPath = `thumbnails/${randomUUID()}.webp`;
    await sharp(buffer)
      .rotate()
      .resize({ width: 720, height: 720, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toFile(safeStoragePath(thumbnailPath, root));

    const asset = await createAsset({
      kind: "image",
      name: dataUrl
        ? `pasted-image.${format}`
        : (() => {
            try {
              return decodeURIComponent(new URL(url).pathname.split("/").pop() || `remote-image.${format}`);
            } catch {
              return `remote-image.${format}`;
            }
          })(),
      storagePath: relativePath,
      mimeType,
      sizeBytes: buffer.length,
      width: metadata.width || null,
      height: metadata.height || null,
      source: dataUrl ? "data-url" : "url-import",
      thumbnailPath,
      ownerId: user.id,
      storageRoot: root,
      metadata: { originalUrl: url || null, declaredType }
    });
    relativePath = null;
    thumbnailPath = null;
    return NextResponse.json({ asset: serializeAsset(asset) }, { status: 201 });
    });
  } catch (error) {
    if (relativePath) await unlink(safeStoragePath(relativePath, root)).catch(() => undefined);
    if (thumbnailPath) await unlink(safeStoragePath(thumbnailPath, root)).catch(() => undefined);
    return jsonError(error);
  }
}
