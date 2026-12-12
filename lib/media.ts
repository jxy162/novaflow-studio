import { mkdir, stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { extname, isAbsolute, normalize, resolve, sep } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { env } from "./env";
import { signAssetToken } from "./crypto";
import type { AssetRecord } from "./types";

const execFileAsync = promisify(execFile);

export function ffmpegBinary() {
  return env().FFMPEG_PATH || "ffmpeg";
}

export function ffprobeBinary() {
  return env().FFPROBE_PATH || "ffprobe";
}

export function storageRoot() {
  return resolve(env().STORAGE_DIR);
}

export async function ensureStorage() {
  const root = storageRoot();
  await mkdir(resolve(root, "uploads"), { recursive: true });
  await mkdir(resolve(root, "generated"), { recursive: true });
  await mkdir(resolve(root, "thumbnails"), { recursive: true });
  return root;
}

export function safeStoragePath(relativePath: string) {
  const root = storageRoot();
  const normalized = normalize(relativePath).replaceAll("\\", "/");
  if (isAbsolute(normalized) || normalized.startsWith("../") || normalized.includes("/../")) {
    throw new Error("Invalid storage path");
  }
  const full = resolve(root, normalized);
  if (full !== root && !full.startsWith(root + sep)) throw new Error("Invalid storage path");
  return full;
}

export function mediaKind(mimeType: string): AssetRecord["kind"] {
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType.startsWith("audio/")) return "audio";
  return "other";
}

export function extensionFor(mimeType: string, candidateName = "", candidateUrl = "") {
  const byMime: Record<string, string> = {
    "video/mp4": ".mp4",
    "video/webm": ".webm",
    "video/quicktime": ".mov",
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "audio/mpeg": ".mp3",
    "audio/wav": ".wav"
  };
  const fromName = extname(candidateName).toLowerCase();
  if (fromName && fromName.length <= 6) return fromName;
  try {
    const fromUrl = extname(new URL(candidateUrl).pathname).toLowerCase();
    if (fromUrl && fromUrl.length <= 6) return fromUrl;
  } catch {
    // Ignore malformed candidate URLs.
  }
  return byMime[mimeType] || ".bin";
}

export function fileViewUrl(storagePath: string) {
  return `/api/files/${storagePath
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/")}`;
}

export function publicAssetUrl(asset: Pick<AssetRecord, "id" | "storage_path">) {
  const token = signAssetToken(asset.storage_path, asset.id, 86_400);
  return new URL(`/api/public/assets/${token}`, env().PUBLIC_APP_URL).toString();
}

export async function probeMedia(fullPath: string) {
  try {
    const { stdout } = await execFileAsync(
      ffprobeBinary(),
      [
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        fullPath
      ],
      { timeout: 30_000, maxBuffer: 5 * 1024 * 1024 }
    );
    const data = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: Array<{ codec_type?: string; width?: number; height?: number; duration?: string }>;
    };
    const video = data.streams?.find((stream) => stream.codec_type === "video");
    const audio = data.streams?.find((stream) => stream.codec_type === "audio");
    const duration = Number(data.format?.duration ?? video?.duration ?? audio?.duration ?? 0);
    return {
      width: video?.width ?? null,
      height: video?.height ?? null,
      durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : null
    };
  } catch {
    return { width: null, height: null, durationSeconds: null };
  }
}

export async function createVideoThumbnail(fullPath: string, relativeOutput: string, atSeconds = 0.5) {
  const output = safeStoragePath(relativeOutput);
  try {
    await execFileAsync(
      ffmpegBinary(),
      [
        "-y",
        "-ss",
        String(atSeconds),
        "-i",
        fullPath,
        "-frames:v",
        "1",
        "-vf",
        "scale='min(720,iw)':-2",
        "-q:v",
        "3",
        output
      ],
      { timeout: 60_000, maxBuffer: 2 * 1024 * 1024 }
    );
    return relativeOutput;
  } catch {
    return null;
  }
}

export async function fileStats(relativePath: string) {
  return stat(safeStoragePath(relativePath));
}

export function nodeReadStream(relativePath: string, start?: number, end?: number) {
  return createReadStream(safeStoragePath(relativePath), { start, end });
}

