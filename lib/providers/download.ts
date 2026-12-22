import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { env } from "../env";
import { extensionFor, mediaKind, safeStoragePath } from "../media";
import { readProviderResource } from "./http";

type MediaKind = "image" | "video" | "audio";

async function saveResponse(
  response: Response,
  url: string,
  expectedKind: MediaKind,
  generatedDir: string,
  signal: AbortSignal
) {
  if (!response.ok || !response.body) throw new Error(`Could not download generated ${expectedKind}: HTTP ${response.status}`);
  const contentType = (response.headers.get("content-type") || "").split(";")[0].trim();
  const kind = mediaKind(contentType);
  if (kind !== expectedKind && contentType !== "application/octet-stream") {
    throw new Error(`Provider returned ${contentType || "unknown content type"}, expected ${expectedKind}`);
  }
  const maxBytes = env().MAX_DOWNLOAD_MB * 1024 * 1024;
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > maxBytes) throw new Error(`Generated file exceeds MAX_DOWNLOAD_MB (${env().MAX_DOWNLOAD_MB} MB)`);

  const folder = expectedKind === "video" ? "videos" : expectedKind === "image" ? "images" : "audio";
  const relativeFolder = `${folder}/${randomUUID()}`;
  const guessedExtension = extensionFor(contentType || `${expectedKind}/${expectedKind === "image" ? "png" : "mp4"}`, "", url);
  const extension = guessedExtension === ".bin"
    ? expectedKind === "video" ? ".mp4" : expectedKind === "image" ? ".png" : ".mp3"
    : guessedExtension;
  const relativePath = `${relativeFolder}${extension}`;
  const fullPath = safeStoragePath(relativePath, generatedDir);
  await mkdir(resolve(generatedDir, folder), { recursive: true });

  let bytes = 0;
  const limiter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      idleTimer.refresh();
      bytes += chunk.length;
      if (bytes > maxBytes) {
        callback(new Error(`Generated file exceeds MAX_DOWNLOAD_MB (${env().MAX_DOWNLOAD_MB} MB)`));
      } else {
        callback(null, chunk);
      }
    }
  });
  // Leave time for another attempt if a CDN stalls mid-stream.
  const idleTimer = setTimeout(() => {
    limiter.destroy(new DOMException("Media download stalled", "TimeoutError"));
  }, 60_000);
  try {
    await pipeline(Readable.fromWeb(response.body as never), limiter, createWriteStream(fullPath), { signal });
  } catch (error) {
    await unlink(fullPath).catch(() => undefined);
    throw error;
  } finally {
    clearTimeout(idleTimer);
  }
  return { contentType, extension, relativePath, fullPath, bytes };
}

export function downloadProviderMedia(
  url: string,
  kind: MediaKind,
  generatedDir: string,
  signal?: AbortSignal,
  onProgress?: (message: string) => Promise<void> | void
) {
  const timeoutMs = 10 * 60_000;
  const deadline = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
  return readProviderResource(
    url,
    { headers: { Accept: "*/*" }, signal: combined },
    (response) => saveResponse(response, url, kind, generatedDir, combined),
    {
      timeoutMs,
      maxRetries: 3,
      onRetry: (reason, attempt, delay) =>
        onProgress?.(`下载遇到 ${reason}，${Math.ceil(delay / 1000)} 秒后第 ${attempt} 次重试`)
    }
  );
}
