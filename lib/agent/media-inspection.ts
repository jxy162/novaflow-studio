import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import sharp from "sharp";
import { ffmpegBinary, probeMedia, safeStoragePath } from "@/lib/media";
import type { AssetRecord } from "@/lib/types";

const execFileAsync = promisify(execFile);

export type AgentImageAttachment = {
  mimeType: string;
  dataBase64: string;
  label: string;
};

export type AgentAudioAttachment = {
  mimeType: string;
  dataBase64: string;
  label: string;
};

export type InspectedAgentAsset = {
  id: string;
  kind: AssetRecord["kind"];
  name: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  source: string;
  storagePath: string;
  localPath?: string;
  fileUrl?: string;
  thumbnailUrl?: string;
  metadata: Record<string, unknown>;
  images: AgentImageAttachment[];
  audio?: AgentAudioAttachment;
  notes: string[];
};

async function imagePreview(fullPath: string): Promise<AgentImageAttachment | null> {
  try {
    const buffer = await sharp(fullPath)
      .rotate()
      .resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 80 })
      .toBuffer();
    return { mimeType: "image/jpeg", dataBase64: buffer.toString("base64"), label: "image-preview" };
  } catch {
    return null;
  }
}

async function videoFrames(fullPath: string, durationSeconds: number | null, maxFrames = 3): Promise<AgentImageAttachment[]> {
  const safeDuration = durationSeconds && Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : null;
  const fractions = maxFrames <= 1 ? [0.5] : maxFrames === 2 ? [0.25, 0.75] : [0.1, 0.5, 0.9];
  const frames: AgentImageAttachment[] = [];
  for (let index = 0; index < fractions.length; index += 1) {
    const at = safeDuration ? Math.max(0, safeDuration * fractions[index]) : 0.5;
    try {
      const { stdout } = await execFileAsync(
        ffmpegBinary(),
        [
          "-y",
          "-ss",
          at.toFixed(3),
          "-i",
          fullPath,
          "-frames:v",
          "1",
          "-vf",
          "scale='min(1024,iw)':-2",
          "-q:v",
          "3",
          "-f",
          "image2pipe",
          "-vcodec",
          "mjpeg",
          "-"
        ],
        { timeout: 60_000, maxBuffer: 12 * 1024 * 1024, encoding: "buffer" }
      );
      const buffer = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout as unknown as Uint8Array);
      if (buffer.length) {
        frames.push({
          mimeType: "image/jpeg",
          dataBase64: buffer.toString("base64"),
          label: `frame-${index + 1}${safeDuration ? `-${at.toFixed(1)}s` : ""}`
        });
      }
    } catch {
      // Individual frame extraction failures are reported via notes by the caller.
    }
  }
  return frames;
}

export async function inspectAssetMedia(
  asset: AssetRecord,
  options: { localPath?: boolean; includeFrames?: boolean; includeAudio?: boolean; maxFrames?: number } = {}
): Promise<InspectedAgentAsset> {
  const fullPath = safeStoragePath(asset.storage_path, asset.storage_root || undefined);
  const notes: string[] = [];
  const images: AgentImageAttachment[] = [];
  let audio: AgentAudioAttachment | undefined;
  const duration = asset.duration_seconds === null || asset.duration_seconds === undefined ? null : Number(asset.duration_seconds);
  const result: InspectedAgentAsset = {
    id: asset.id,
    kind: asset.kind,
    name: asset.name,
    mimeType: asset.mime_type,
    sizeBytes: Number(asset.size_bytes || 0),
    width: asset.width,
    height: asset.height,
    durationSeconds: duration,
    source: asset.source,
    storagePath: asset.storage_path,
    ...(options.localPath ? { localPath: fullPath } : {}),
    metadata: asset.metadata || {},
    images,
    notes
  };

  if (asset.kind === "image") {
    const preview = await imagePreview(fullPath);
    if (preview) images.push(preview);
    else notes.push("无法生成图片预览");
  } else if (asset.kind === "video") {
    let effectiveDuration = duration;
    if (!effectiveDuration) {
      const probed = await probeMedia(fullPath);
      effectiveDuration = probed.durationSeconds;
      result.width = result.width ?? probed.width;
      result.height = result.height ?? probed.height;
      result.durationSeconds = effectiveDuration;
    }
    if (options.includeFrames !== false) {
      images.push(...(await videoFrames(fullPath, effectiveDuration, options.maxFrames ?? 3)));
      if (!images.length) notes.push("视频抽帧失败，可尝试查看缩略图或直接读取视频文件");
    }
    if (!images.length && asset.thumbnail_path) {
      try {
        const thumbBuffer = await readFile(safeStoragePath(asset.thumbnail_path, asset.storage_root || undefined));
        images.push({ mimeType: "image/jpeg", dataBase64: thumbBuffer.toString("base64"), label: "video-thumbnail" });
      } catch {
        notes.push("无法读取视频缩略图");
      }
    }
  } else if (asset.kind === "audio") {
    const probed = await probeMedia(fullPath);
    result.durationSeconds = result.durationSeconds ?? probed.durationSeconds;
    result.metadata = {
      ...result.metadata,
      sampleRate: probed.sampleRate,
      channels: probed.channels,
      hasAudio: probed.hasAudio
    };
    if (options.includeAudio) {
      if (Number(asset.size_bytes || 0) <= 12 * 1024 * 1024) {
        try {
          const buffer = await readFile(fullPath);
          audio = { mimeType: asset.mime_type || "audio/mpeg", dataBase64: buffer.toString("base64"), label: "audio-track" };
          result.audio = audio;
        } catch {
          notes.push("无法读取音频文件");
        }
      } else {
        notes.push("音频文件过大，未内联；可通过运行记录或文件信息查看");
      }
    } else {
      notes.push("仅返回音频元数据；如需模型聆听音频，请启用音频内联");
    }
  }
  return result;
}

export async function collectAgentAssetAttachments(
  assets: AssetRecord[],
  options: { maxAssets?: number; maxImagesPerAsset?: number; includeAudio?: boolean } = {}
) {
  const maxAssets = Math.min(6, Math.max(1, options.maxAssets ?? 4));
  const images: Array<AgentImageAttachment & { assetId: string; assetName: string }> = [];
  const audio: Array<AgentAudioAttachment & { assetId: string; assetName: string }> = [];
  const inspected: InspectedAgentAsset[] = [];
  for (const asset of assets.slice(0, maxAssets)) {
    const item = await inspectAssetMedia(asset, {
      includeFrames: true,
      includeAudio: options.includeAudio,
      maxFrames: options.maxImagesPerAsset ?? 3
    });
    inspected.push(item);
    for (const image of item.images) {
      images.push({ ...image, assetId: asset.id, assetName: asset.name, label: `${asset.name} · ${image.label}` });
    }
    if (item.audio) audio.push({ ...item.audio, assetId: asset.id, assetName: asset.name, label: `${asset.name} · ${item.audio.label}` });
  }
  return { images, audio, inspected };
}
