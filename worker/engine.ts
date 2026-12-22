import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { FinishingSchema, joinFixedTimeline, replaceAudio, subtitleText, titleTrack, validateFinishing } from "../lib/finishing";
import { resolve } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { createAsset, getAsset } from "../lib/assets";
import { chooseReferenceAsset } from "../lib/character";
import { continuityPlan, framePairInstructions, isHappyWan } from "../lib/continuity";
import { blockingGuide } from "../lib/blocking";
import { loadCharacterGenerationContext } from "../lib/character-service";
import { downloadProviderMedia } from "../lib/providers/download";
import {
  createVideoThumbnail,
  ensureStorage,
  ffmpegBinary,
  probeMedia,
  publicAssetUrl,
  safeStoragePath
} from "../lib/media";
import { assertSafeOutboundUrl } from "../lib/providers/http";
import { generateImage, generateVideo, getProvider } from "../lib/providers";
import { resolveGenerationEndpoint } from "../lib/providers/config";
import { ensureConfiguredStorage, type StorageSettings } from "../lib/storage";
import { resolveClipSourceIndices } from "../lib/timeline";
import type { AssetRecord, NodeDataType, WorkflowGraph, WorkflowNode } from "../lib/types";
import { GraphSchema, executionPlan, getNodePorts } from "../lib/workflow";
import { estimateGenerationTokens, mergeUsage, type TokenUsage } from "../lib/token-usage";

const execFileAsync = promisify(execFile);

type MediaKind = "image" | "video" | "audio";

type MediaValue = {
  kind: MediaKind;
  assetId: string;
  storagePath: string;
  mimeType: string;
  publicUrl: string;
  localPath: string;
  name: string;
};

type NodeValue = {
  text?: string;
  image?: MediaValue;
  imageList?: MediaValue[];
  videos?: MediaValue[];
  audio?: MediaValue;
  audioList?: MediaValue[];
  raw?: unknown;
  usage?: TokenUsage;
};

type RunRow = {
  id: string;
  workflow_id: string;
  workflow_name: string;
  input: Record<string, unknown>;
  created_by: string | null;
};

export class CancelledError extends Error {
  constructor() {
    super("Run cancelled by user");
  }
}

let activeStorage: StorageSettings | null = null;

async function storage() {
  if (!activeStorage) activeStorage = await ensureConfiguredStorage();
  return activeStorage;
}

async function emit(
  runId: string,
  message: string,
  level: "info" | "success" | "warning" | "error" = "info",
  nodeId: string | null = null,
  payload?: unknown
) {
  const { query } = await import("../lib/db");
  await query(
    "INSERT INTO run_events (run_id, level, node_id, message, payload) VALUES ($1,$2,$3,$4,$5)",
    [runId, level, nodeId, message, payload ? JSON.stringify(payload) : null]
  );
}

async function updateProgress(runId: string, progress: number, currentNodeId: string | null = null) {
  const { query } = await import("../lib/db");
  await query("UPDATE runs SET progress = $2, current_node_id = COALESCE($3, current_node_id) WHERE id = $1", [
    runId,
    Math.max(0, Math.min(100, Math.round(progress))),
    currentNodeId
  ]);
}

async function isCancelled(runId: string) {
  const { query } = await import("../lib/db");
  const result = await query<{ cancel_requested: boolean }>(
    "SELECT cancel_requested FROM runs WHERE id = $1",
    [runId]
  );
  return result.rows[0]?.cancel_requested === true;
}

function nodeLabel(node: WorkflowNode) {
  return node.data.label || node.type;
}

function configString(node: WorkflowNode, key: string, fallback = "") {
  const value = node.data.config[key];
  return typeof value === "string" ? value : fallback;
}

function configNumber(node: WorkflowNode, key: string) {
  const value = node.data.config[key];
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function configBoolean(node: WorkflowNode, key: string, fallback = false) {
  const value = node.data.config[key];
  return typeof value === "boolean" ? value : fallback;
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function getByPath(value: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((current, key) => {
    if (current && typeof current === "object") return (current as Record<string, unknown>)[key];
    return undefined;
  }, value);
}

function renderPrompt(template: string, input: Record<string, unknown>) {
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key: string) => {
    const value = getByPath(input, key);
    return value === undefined || value === null ? "" : String(value);
  });
}

function incomingValues(
  graph: WorkflowGraph,
  node: WorkflowNode,
  dataType: NodeDataType,
  outputs: Map<string, NodeValue>
) {
  const handles = new Set(
    getNodePorts(node.type, node.data.extraPorts)
      .inputs.filter((port) => port.dataType === dataType)
      .map((port) => port.id)
  );
  return graph.edges
    .filter((edge) => edge.target === node.id && edge.targetHandle && handles.has(edge.targetHandle))
    .map((edge) => outputs.get(edge.source))
    .filter((value): value is NodeValue => Boolean(value));
}

function toMedia(asset: AssetRecord): MediaValue {
  return {
    kind: asset.kind === "image" ? "image" : asset.kind === "audio" ? "audio" : "video",
    assetId: asset.id,
    storagePath: asset.storage_path,
    mimeType: asset.mime_type,
    publicUrl: publicAssetUrl({ id: asset.id, storage_path: asset.storage_path }),
    localPath: safeStoragePath(asset.storage_path, asset.storage_root),
    name: asset.name
  };
}

async function readableAsset(id: string, run: RunRow) {
  const asset = await getAsset(id);
  if (!asset) throw new Error(`资产不存在：${id}`);
  if (asset.owner_id && run.created_by && asset.owner_id !== run.created_by) {
    const { query } = await import("../lib/db");
    const access = await query(
      `SELECT 1
         FROM workflows w
        WHERE w.id = $1
          AND (
            w.created_by = $2
            OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = w.team_id AND tm.user_id = $2)
            OR EXISTS (SELECT 1 FROM workflow_collaborators wc WHERE wc.workflow_id = w.id AND wc.user_id = $2)
          )`,
      [run.workflow_id, asset.owner_id]
    );
    if (!access.rowCount) throw new Error(`没有权限使用该资产：${asset.name}`);
  }
  return asset;
}

function safeFilename(name: string) {
  return name.replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 90) || "media";
}

async function metadataForFile(fullPath: string, kind: MediaKind) {
  if (kind === "image") {
    const info = await sharp(fullPath).metadata();
    return {
      width: info.width ?? null,
      height: info.height ?? null,
      durationSeconds: null,
      hasAudio: false
    };
  }
  const info = await probeMedia(fullPath);
  return {
    width: info.width,
    height: info.height,
    durationSeconds: info.durationSeconds,
    hasAudio: info.hasAudio
  };
}

async function downloadGeneratedMedia(
  run: RunRow,
  node: WorkflowNode,
  url: string,
  index: number,
  providerName: string,
  expectedKind: MediaKind,
  signal?: AbortSignal
) {
  const settings = await storage();
  await mkdir(resolve(settings.generatedDir, "thumbnails"), { recursive: true });
  const { contentType, extension, relativePath, fullPath, bytes } = await downloadProviderMedia(
    url, expectedKind, settings.generatedDir, signal,
    async (message) => emit(run.id, message, "info", node.id)
  );

  const probed = await metadataForFile(fullPath, expectedKind);
  let thumbnailPath: string | null = null;
  if (expectedKind === "video") {
    const candidate = `thumbnails/${randomUUID()}.jpg`;
    thumbnailPath = await createVideoThumbnail(fullPath, candidate, 0.5, settings.generatedDir);
  } else if (expectedKind === "image") {
    const candidate = `thumbnails/${randomUUID()}.webp`;
    try {
      await sharp(fullPath)
        .rotate()
        .resize({ width: 720, height: 720, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 82 })
        .toFile(safeStoragePath(candidate, settings.generatedDir));
      thumbnailPath = candidate;
    } catch {
      thumbnailPath = null;
    }
  }

  const baseName = safeFilename(`${run.workflow_name}-${nodeLabel(node)}-${index + 1}`);
  const asset = await createAsset({
    kind: expectedKind,
    name: `${baseName}${extension}`,
    storagePath: relativePath,
    mimeType: contentType && contentType !== "application/octet-stream" ? contentType : expectedKind === "image" ? "image/png" : expectedKind === "video" ? "video/mp4" : "audio/mpeg",
    sizeBytes: bytes,
    width: probed.width,
    height: probed.height,
    durationSeconds: probed.durationSeconds,
    source: providerName,
    thumbnailPath,
    runId: run.id,
    ownerId: run.created_by,
    storageRoot: settings.generatedDir,
    metadata: { provider: providerName, sourceUrl: url, mediaKind: expectedKind }
  });
  return toMedia(asset);
}

async function createLocalAsset(
  run: RunRow,
  node: WorkflowNode,
  relativePath: string,
  name: string,
  kind: MediaKind,
  metadata: Record<string, unknown>
) {
  const settings = await storage();
  const fullPath = safeStoragePath(relativePath, settings.generatedDir);
  const info = await stat(fullPath);
  const probed = await metadataForFile(fullPath, kind);
  let thumbnailPath: string | null = null;
  if (kind === "video") {
    const candidate = `thumbnails/${randomUUID()}.jpg`;
    thumbnailPath = await createVideoThumbnail(fullPath, candidate, 0.5, settings.generatedDir);
  } else if (kind === "image") {
    const candidate = `thumbnails/${randomUUID()}.webp`;
    await sharp(fullPath)
      .rotate()
      .resize({ width: 720, height: 720, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toFile(safeStoragePath(candidate, settings.generatedDir));
    thumbnailPath = candidate;
  }
  const asset = await createAsset({
    kind,
    name,
    storagePath: relativePath,
    mimeType: kind === "video" ? "video/mp4" : kind === "image" ? `image/${relativePath.split(".").pop() === "jpg" ? "jpeg" : relativePath.split(".").pop() || "png"}` : "audio/mpeg",
    sizeBytes: info.size,
    width: probed.width,
    height: probed.height,
    durationSeconds: probed.durationSeconds,
    source: "ffmpeg",
    thumbnailPath,
    runId: run.id,
    ownerId: run.created_by,
    storageRoot: settings.generatedDir,
    metadata
  });
  return toMedia(asset);
}
function atempoFilter(speed: number) {
  let remaining = speed;
  const parts: string[] = [];
  while (remaining > 2) {
    parts.push("atempo=2");
    remaining /= 2;
  }
  while (remaining < 0.5) {
    parts.push("atempo=0.5");
    remaining /= 0.5;
  }
  if (Math.abs(remaining - 1) > 0.001) parts.push(`atempo=${remaining.toFixed(4)}`);
  return parts.join(",");
}

function colorValue(value: string) {
  return /^#[0-9a-f]{6}$/i.test(value) ? value : "#000000";
}

function transitionName(value: string) {
  const allowed = new Set(["fade", "dissolve", "fadeblack", "fadewhite", "wipeleft", "wiperight", "slideleft", "slideright", "circleopen", "circleclose"]);
  return allowed.has(value) ? value : "fade";
}

async function renderTimeline(
  run: RunRow,
  node: WorkflowNode,
  videos: MediaValue[],
  music: MediaValue | undefined,
  mode: "edit" | "stitch"
) {
  if (!videos.length) throw new Error(mode === "stitch" ? "视频拼接节点至少需要一段视频" : "视频剪辑节点缺少视频输入");

  const width = Math.round(clamp(configNumber(node, "width") || 1280, 128, 4096));
  const height = Math.round(clamp(configNumber(node, "height") || 720, 128, 4096));
  const fps = Math.round(clamp(configNumber(node, "fps") || 24, 6, 60));
  const fit = configString(node, "fit", "contain");
  const background = colorValue(configString(node, "background", "#000000")).replace("#", "0x");
  const audioMode = configString(node, "audioMode", "concat");
  const transition = configString(node, "transition", "cut");
  const transitionDuration = clamp(configNumber(node, "transitionDuration") || 0.4, 0.05, 3);
  const audioVolume = clamp(configNumber(node, "audioVolume") ?? 1, 0, 4);
  const musicVolume = clamp(configNumber(node, "musicVolume") ?? 0.35, 0, 4);
  const sampleRate = Math.round(clamp(configNumber(node, "sampleRate") || 48000, 8000, 192000));
  const channels = Math.round(clamp(configNumber(node, "channels") || 2, 1, 2));
  const normalizeAudio = configBoolean(node, "normalizeAudio", true);
  const fadeIn = clamp(configNumber(node, "fadeIn") || 0, 0, 60);
  const fadeOut = clamp(configNumber(node, "fadeOut") || 0, 0, 60);
  const videoCodec = configString(node, "videoCodec", "libx264");
  const preset = configString(node, "preset", "medium");
  const crf = Math.round(clamp(configNumber(node, "crf") || 18, 0, 51));
  const pixelFormat = configString(node, "pixelFormat", "yuv420p");
  const audioCodec = configString(node, "audioCodec", "aac");
  const audioBitrate = configString(node, "audioBitrate", "192k");
  const faststart = configBoolean(node, "faststart", true);

  const probes = await Promise.all(videos.map((video) => probeMedia(video.localPath)));
  const clipConfigs = (Array.isArray(node.data.config.clips) ? node.data.config.clips : []).map((item) =>
    item && typeof item === "object" && !Array.isArray(item) ? (item as Record<string, unknown>) : {}
  );
  // Legacy clips map positionally (one per incoming video). Workbench-written
  // clips carry sourceIndex so a source can be split, duplicated, reordered or
  // omitted without changing the graph. Both modes share this resolver with
  // the editor timeline so previews and rendered output stay in sync.
  const resolvedClips = resolveClipSourceIndices(clipConfigs, videos.length);
  if (!resolvedClips.length) {
    throw new Error(
      mode === "stitch"
        ? "视频拼接节点的时间线没有可用片段，请打开剪辑工作台重新添加素材"
        : "视频剪辑节点的时间线没有可用片段，请打开剪辑工作台重新添加素材"
    );
  }

  const clipData = resolvedClips.map(({ clipIndex, sourceIndex }) => {
    const video = videos[sourceIndex];
    const probe = probes[sourceIndex];
    const clip = clipConfigs[clipIndex] || {};
    const sourceDuration = probe.durationSeconds || 5;
    const trimStart = clamp(Number(clip.trimStart) || 0, 0, Math.max(0, sourceDuration - 0.05));
    const trimEnd = clip.trimEnd === undefined || clip.trimEnd === "" ? sourceDuration : clamp(Number(clip.trimEnd) || sourceDuration, trimStart + 0.05, sourceDuration);
    const speed = clamp(Number(clip.speed) || 1, 0.25, 4);
    const rawVolume = clip.volume === undefined || clip.volume === "" ? (clip.muted ? 0 : 1) : Number(clip.volume);
    const volume = clamp(Number.isFinite(rawVolume) ? rawVolume : 1, 0, 4) * audioVolume;
    const duration = Math.max(0.05, (trimEnd - trimStart) / speed);
    return {
      video,
      probe,
      sourceIndex,
      trimStart,
      trimEnd,
      speed,
      volume,
      muted: Boolean(clip.muted),
      duration,
      transition: String(clip.transition || transition),
      transitionDuration: clamp(Number(clip.transitionDuration) || transitionDuration, 0.05, 3)
    };
  });

  const useTransitions = transition !== "cut" && clipData.length > 1;
  // Video clip starts and xfade overlaps. Audio is laid out against the same
  // plan so a transition can never leave the audio stream longer than (or
  // ahead of) the rendered video.
  const clipStarts: number[] = [0];
  const boundaryOverlaps: number[] = [0];
  for (let index = 1; index < clipData.length; index += 1) {
    const overlap = useTransitions
      ? Math.min(clipData[index].transitionDuration, clipData[index - 1].duration / 2, clipData[index].duration / 2)
      : 0;
    boundaryOverlaps[index] = overlap;
    clipStarts[index] = clipStarts[index - 1] + clipData[index - 1].duration - overlap;
  }
  const outputDuration = clipStarts[clipData.length - 1] + clipData[clipData.length - 1].duration;
  const plan = validateFinishing(node.data.config.finishing, outputDuration, clipData.length, audioMode !== "none" || Boolean(music), useTransitions);
  const args: string[] = ["-y", "-filter_complex_threads", "4"];
  for (const clip of clipData) args.push("-threads", "2", "-i", clip.video.localPath);
  let musicIndex = -1;
  if (music) {
    musicIndex = clipData.length;
    if (configBoolean(node, "musicLoop", true)) args.push("-stream_loop", "-1");
    args.push("-i", music.localPath);
  }

  const filters: string[] = [];
  for (let index = 0; index < clipData.length; index += 1) {
    const clip = clipData[index];
    const blur = fit === "blur" && clip.probe.width && clip.probe.height && clip.probe.width * height !== clip.probe.height * width;
    const fitFilter =
      fit === "cover"
        ? `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos,crop=${width}:${height}`
        : fit === "stretch"
          ? `scale=${width}:${height}:flags=lanczos`
          : `scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=${background}`;
    const speedFilter = Math.abs(clip.speed - 1) < 0.001 ? "setpts=PTS-STARTPTS" : `setpts=(PTS-STARTPTS)/${clip.speed}`;
    const fadeFilters: string[] = [];
    const clipFade = configNumber(node, "clipFade");
    if (clipFade && index === 0) fadeFilters.push(`fade=t=in:st=0:d=${clipFade}`);
    const trimmed = `[${index}:v]trim=start=${clip.trimStart.toFixed(3)}:end=${clip.trimEnd.toFixed(3)},${speedFilter}`;
    const tail = `setsar=1,fps=${fps},format=yuv420p${fadeFilters.map(item => "," + item).join("")}[v${index}]`;
    if (blur) {
      filters.push(
        `${trimmed},split=2[front${index}][back${index}]`,
        `[back${index}]scale=320:180,gblur=sigma=8,eq=brightness=-0.07,scale=${width}:${height},setsar=1[bg${index}]`,
        `[front${index}]scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=lanczos,setsar=1[fg${index}]`,
        `[bg${index}][fg${index}]overlay=(W-w)/2:(H-h)/2,${tail}`
      );
    } else {
      filters.push(`${trimmed},${fitFilter},${tail}`);
    }
  }

  if (plan.dissolves.length) {
    joinFixedTimeline(filters, clipData.map(c => c.duration), fps, plan);
  } else if (useTransitions) {
    let current = "v0";
    let offset = clipData[0].duration;
    for (let index = 1; index < clipData.length; index += 1) {
      const clip = clipData[index];
      const duration = Math.min(clip.transitionDuration, clipData[index - 1].duration / 2, clip.duration / 2);
      offset -= duration;
      const out = `x${index}`;
      filters.push(`[${current}][v${index}]xfade=transition=${transitionName(String(clipData[index - 1].transition || transition))}:duration=${duration.toFixed(3)}:offset=${offset.toFixed(3)}[${out}]`);
      current = out;
      offset += clip.duration;
    }
    filters.push(`[${current}]null[vout]`);
  } else {
    filters.push(`${clipData.map((_, index) => `[v${index}]`).join("")}concat=n=${clipData.length}:v=1:a=0[vout]`);
  }

  const wantsAudio = audioMode !== "none" || Boolean(music);
  let audioLabel: string | null = null;
  const audioFilters: string[] = [];
  if (wantsAudio) {
    let currentAudio = "acat";
    if (audioMode !== "none") {
      // `first` only consumes clip 0's audio. Creating unused [a1]… pads
      // makes ffmpeg reject the whole filter graph as having unconnected
      // outputs, so only build the audio sources the chosen mode consumes.
      const audioSourceCount = audioMode === "first" ? 1 : clipData.length;
      for (let index = 0; index < audioSourceCount; index += 1) {
        const clip = clipData[index];
        const fade = Math.min(plan.audioFadeMs / 1000, clip.duration / 3);
        const smooth = fade ? `,afade=t=in:d=${fade},afade=t=out:st=${clip.duration-fade}:d=${fade}` : "";
        if (clip.probe.hasAudio && !clip.muted) {
          const tempo = atempoFilter(clip.speed);
          audioFilters.push(
            `[${index}:a]atrim=start=${clip.trimStart.toFixed(3)}:end=${clip.trimEnd.toFixed(3)},asetpts=PTS-STARTPTS${tempo ? `,${tempo}` : ""},volume=${clip.volume},aresample=${sampleRate},aformat=sample_fmts=fltp:channel_layouts=${channels === 1 ? "mono" : "stereo"}${smooth}[a${index}]`
          );
        } else {
          audioFilters.push(
            `anullsrc=r=${sampleRate}:cl=${channels === 1 ? "mono" : "stereo"},atrim=0:${clip.duration.toFixed(3)},asetpts=PTS-STARTPTS[a${index}]`
          );
        }
      }
      if (audioMode === "mix") {
        // Keep each clip's original audio aligned with its video start instead
        // of mixing every clip from t=0.
        audioFilters.push(
          clipData
            .map((_, index) => `[a${index}]adelay=${Math.round(clipStarts[index] * 1000)}:all=1[ad${index}]`)
            .join(";")
        );
        audioFilters.push(`${clipData.map((_, index) => `[ad${index}]`).join("")}amix=inputs=${clipData.length}:duration=longest:dropout_transition=0[acat]`);
      } else if (audioMode === "first") {
        audioFilters.push(`[a0]anull[acat]`);
      } else if (useTransitions) {
        // Use the same overlap as the video xfade at every boundary. This both
        // keeps original audio in sync and makes the audio chain exactly
        // `outputDuration` long.
        let current = "a0";
        for (let index = 1; index < clipData.length; index += 1) {
          const out = `ac${index}`;
          audioFilters.push(
            `[${current}][a${index}]acrossfade=d=${boundaryOverlaps[index].toFixed(3)}:c1=tri:c2=tri[${out}]`
          );
          current = out;
        }
        audioFilters.push(`[${current}]anull[acat]`);
      } else {
        audioFilters.push(`${clipData.map((_, index) => `[a${index}]`).join("")}concat=n=${clipData.length}:v=0:a=1[acat]`);
      }
    }
    if (musicIndex >= 0) {
      audioFilters.push(
        `[${musicIndex}:a]atrim=0:${outputDuration.toFixed(3)},asetpts=PTS-STARTPTS,volume=${musicVolume},aresample=${sampleRate},aformat=sample_fmts=fltp:channel_layouts=${channels === 1 ? "mono" : "stereo"}[music]`
      );
      if (audioMode === "none") {
        audioFilters.push(`[music]anull[acat]`);
      } else {
        audioFilters.push(`[acat][music]amix=inputs=2:duration=longest:dropout_transition=0,atrim=0:${outputDuration.toFixed(3)}[amixed]`);
        currentAudio = "amixed";
      }
    }
    // Pad short chains (`first`, silent clips) and trim long ones (concat/mix
    // with transitions) to the exact rendered video duration before loudness
    // and fade processing.
    audioFilters.push(
      `[${currentAudio}]apad=whole_dur=${outputDuration.toFixed(3)},atrim=0:${outputDuration.toFixed(3)},asetpts=PTS-STARTPTS[afill]`
    );
    currentAudio = "afill";
    if (normalizeAudio) {
      audioFilters.push(`[${currentAudio}]loudnorm=I=-16:TP=-1.5:LRA=11[anorm]`);
      currentAudio = "anorm";
    }
    if (fadeIn > 0) {
      audioFilters.push(`[${currentAudio}]afade=t=in:st=0:d=${fadeIn}[afin]`);
      currentAudio = "afin";
    }
    if (fadeOut > 0) {
      audioFilters.push(`[${currentAudio}]afade=t=out:st=${Math.max(0, outputDuration - fadeOut).toFixed(3)}:d=${fadeOut}[afout]`);
      currentAudio = "afout";
    }
    // loudnorm can add a small priming tail; trim/pad once more after every
    // audio stage so the audio stream ends exactly at the video duration.
    audioFilters.push(
      `[${currentAudio}]apad=whole_dur=${outputDuration.toFixed(3)},atrim=0:${outputDuration.toFixed(3)},asetpts=PTS-STARTPTS,anull[aout]`
    );
    audioLabel = "aout";
  }
  filters.push(...audioFilters);
  if (plan.recalls.length) {
    replaceAudio(filters, plan, outputDuration);
    audioLabel = "quoted";
  }
  const grade: string[] = [];
  if (plan.tone === "paper") grade.push("eq=contrast=0.97:saturation=0.91", "colorbalance=rs=-0.018:bs=0.018:rh=0.024:bh=-0.018");
  if (plan.titles.length) grade.push("ass=titles.ass");
  if (grade.length) filters.push(`[vout]${grade.join(",")}[finished]`);
  const captionIndex = clipData.length + (musicIndex >= 0 ? 1 : 0);
  if (plan.captions.length) args.push("-i", "captions.srt");

  const relativePath = `videos/${randomUUID()}.mp4`;
  const settings = await storage();
  await mkdir(resolve(settings.generatedDir, "videos"), { recursive: true });
  const output = safeStoragePath(relativePath, settings.generatedDir);
  args.push(
    "-filter_complex_script", "edit.ffgraph",
    "-map", grade.length ? "[finished]" : "[vout]",
    ...(plan.captions.length ? ["-map", `${captionIndex}:s:0`, "-c:s", "mov_text", "-metadata:s:s:0", "language=zho", "-disposition:s:0", "0"] : []),
    ...(audioLabel ? ["-map", `[${audioLabel}]`] : []),
    "-c:v",
    videoCodec,
    "-preset",
    preset,
    "-crf",
    String(crf),
    "-pix_fmt",
    pixelFormat,
    ...(audioLabel ? ["-c:a", audioCodec, "-b:a", audioBitrate, "-ar", String(sampleRate), "-ac", String(channels)] : ["-an"]),
    ...(faststart ? ["-movflags", "+faststart"] : []),
    output
  );
  // Long timelines exceed Windows' command-line limit. Only generated filenames enter the filter graph.
  const work = await mkdtemp(resolve(tmpdir(), "novaflow-edit-"));
  try {
    await writeFile(resolve(work, "edit.ffgraph"), filters.join(";"));
    if (plan.titles.length) {
      const font = process.platform === "win32" ? "KaiTi" : process.platform === "darwin" ? "Kaiti SC" : "Noto Serif CJK SC";
      await writeFile(resolve(work, "titles.ass"), titleTrack(plan.titles, font));
    }
    if (plan.captions.length) await writeFile(resolve(work, "captions.srt"), subtitleText(plan.captions));
    await execFileAsync(ffmpegBinary(), args, { cwd: work, windowsHide: true, timeout: 60 * 60_000, maxBuffer: 8 * 1024 * 1024 });
  } catch (error) {
    await unlink(output).catch(() => undefined);
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`ffmpeg ${mode === "stitch" ? "拼接" : "剪辑"}失败：${message.slice(-1600)}`);
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 3 });
  }

  return createLocalAsset(run, node, relativePath, `${safeFilename(nodeLabel(node))}.mp4`, "video", {
    operation: mode,
    inputAssetIds: videos.map((video) => video.assetId),
    musicAssetId: music?.assetId || null,
      clipSettings: clipData.map((clip) => ({
        sourceIndex: clip.sourceIndex,
        trimStart: clip.trimStart,
      trimEnd: clip.trimEnd,
      speed: clip.speed,
      volume: clip.volume,
      muted: clip.muted
    })),
    settings: { width, height, fps, fit, transition, audioMode, sampleRate, channels }
  });
}

async function applyCameraMotion(run: RunRow, node: WorkflowNode, video: MediaValue) {
  const settings = await storage();
  const probe = await probeMedia(video.localPath);
  const duration = probe.durationSeconds || configNumber(node, "duration") || 5;
  const fps = Math.round(clamp(configNumber(node, "fps") || 30, 12, 60));
  const width = Math.round(clamp(probe.width || configNumber(node, "width") || 1280, 128, 4096));
  const height = Math.round(clamp(probe.height || configNumber(node, "height") || 720, 128, 4096));
  const preset = configString(node, "preset", "dolly-in");
  const intensity = clamp(configNumber(node, "intensity") ?? 5, 0, 10) / 10;
  const frames = Math.max(1, Math.round(duration * fps));

  let startZoom = 1;
  let endZoom = 1;
  let startPanX = 0;
  let endPanX = 0;
  let startPanY = 0;
  let endPanY = 0;
  let shake = 0;

  const keyframes = Array.isArray(node.data.config.keyframes)
    ? node.data.config.keyframes.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item))
    : [];
  if (keyframes.length >= 2) {
    const first = keyframes[0];
    const last = keyframes[keyframes.length - 1];
    const firstPos = Array.isArray(first.position) ? first.position.map(Number) : [0, 1.6, 5];
    const lastPos = Array.isArray(last.position) ? last.position.map(Number) : [0, 1.6, 4];
    const firstTarget = Array.isArray(first.target) ? first.target.map(Number) : [0, 1.2, 0];
    const lastTarget = Array.isArray(last.target) ? last.target.map(Number) : [0, 1.2, 0];
    const dist = (pos: number[], target: number[]) => Math.max(0.2, Math.hypot(pos[0] - target[0], pos[1] - target[1], pos[2] - target[2]));
    const firstDist = dist(firstPos, firstTarget);
    const lastDist = dist(lastPos, lastTarget);
    const depth = Math.max(0.2, firstTarget[2] || 1);
    const rawZoom = clamp(firstDist / lastDist, 0.7, 1.8);
    if (rawZoom < 1) {
      startZoom = 1 / rawZoom;
      endZoom = 1;
    } else {
      startZoom = 1;
      endZoom = rawZoom;
    }
    startPanX = clamp((firstTarget[0] - firstPos[0]) / depth, -0.5, 0.5);
    endPanX = clamp((lastTarget[0] - lastPos[0]) / depth, -0.5, 0.5);
    startPanY = clamp((firstTarget[1] - firstPos[1]) / depth, -0.5, 0.5);
    endPanY = clamp((lastTarget[1] - lastPos[1]) / depth, -0.5, 0.5);
  } else {
    const side = preset.includes("left") || preset.includes("right") ? 1 : 0;
    const vertical = preset.includes("up") || preset.includes("down") ? 1 : 0;
    if (["dolly-in", "zoom-in", "push-in"].includes(preset)) endZoom = 1 + 0.2 * intensity;
    if (["dolly-out", "zoom-out", "pull-out"].includes(preset)) startZoom = 1 + 0.2 * intensity;
    if (preset.includes("truck") || preset.includes("pan") || preset.includes("orbit")) {
      const delta = 0.16 * intensity * side;
      startPanX = preset.includes("left") ? delta : -delta;
      endPanX = -startPanX;
    }
    if (preset.includes("pedestal") || preset.includes("tilt")) {
      const delta = 0.12 * intensity * vertical;
      startPanY = preset.includes("up") ? delta : -delta;
      endPanY = -startPanY;
    }
    if (preset.includes("orbit")) endZoom = 1 + 0.12 * intensity;
    if (preset === "handheld") {
      endZoom = 1 + 0.05 * intensity;
      shake = 0.012 * intensity;
    }
  }

  const zExpr = `min(max(1.0+(${(endZoom - startZoom).toFixed(5)})*on/${frames},1.0),2.0)`;
  const xBase = `(iw-iw/zoom)/2`;
  const yBase = `(ih-ih/zoom)/2`;
  const xExpr = `${xBase}+${(startPanX * intensity * 0.8).toFixed(5)}*iw+${((endPanX - startPanX) * intensity * 0.8 * 0.5).toFixed(5)}*iw*on/${frames}`;
  const yExpr = `${yBase}+${(startPanY * intensity * 0.8).toFixed(5)}*ih+${((endPanY - startPanY) * intensity * 0.8 * 0.5).toFixed(5)}*ih*on/${frames}`;
  const shakeExpr = shake > 0 ? `+${shake.toFixed(4)}*sin(on/2.7)` : "";
  const filter = `scale=iw*2:ih*2,zoompan=z='${zExpr}':x='${xExpr}${shakeExpr}':y='${yExpr}${shakeExpr}':d=1:s=${width}x${height}:fps=${fps},format=yuv420p`;
  const relativePath = `videos/${randomUUID()}.mp4`;
  await mkdir(resolve(settings.generatedDir, "videos"), { recursive: true });
  const output = safeStoragePath(relativePath, settings.generatedDir);
  const args = [
    "-y",
    "-i",
    video.localPath,
    "-filter_complex",
    `[0:v]${filter}[vout]`,
    "-map",
    "[vout]",
    ...(probe.hasAudio ? ["-map", "0:a?", "-c:a", "aac", "-b:a", "192k"] : ["-an"]),
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    "18",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    "-t",
    duration.toFixed(3),
    output
  ];
  try {
    await execFileAsync(ffmpegBinary(), args, { timeout: 45 * 60_000, maxBuffer: 8 * 1024 * 1024 });
  } catch (error) {
    await unlink(output).catch(() => undefined);
    throw new Error(`ffmpeg 运镜渲染失败：${error instanceof Error ? error.message.slice(0, 1600) : String(error)}`);
  }
  return createLocalAsset(run, node, relativePath, `${safeFilename(nodeLabel(node))}.mp4`, "video", {
    operation: "camera",
    preset,
    keyframes,
    intensity,
    inputAssetId: video.assetId
  });
}

async function downloadRemoteAudio(run: RunRow, node: WorkflowNode, url: string) {
  return downloadGeneratedMedia(run, node, url, 0, "remote-audio", "audio");
}

async function loadAudioInput(run: RunRow, node: WorkflowNode, outputs: Map<string, NodeValue>) {
  const direct = incomingValues({ nodes: [], edges: [] }, node, "audio", outputs);
  if (direct.length) return direct[0].audio;
  const assetId = configString(node, "assetId");
  if (assetId) {
    const asset = await readableAsset(assetId, run);
    if (asset.kind !== "audio") throw new Error("音频输入节点需要选择音频资产");
    return toMedia(asset);
  }
  const url = configString(node, "url");
  if (url) return downloadRemoteAudio(run, node, url);
  return undefined;
}
async function executeNode(
  run: RunRow,
  node: WorkflowNode,
  graph: WorkflowGraph,
  outputs: Map<string, NodeValue>,
  signal?: AbortSignal
): Promise<NodeValue> {
  if (node.type === "prompt") {
    const template = configString(node, "text");
    return { text: renderPrompt(template, run.input) };
  }

  if (node.type === "imageInput") {
    const assetId = configString(node, "assetId");
    const url = configString(node, "url");
    if (assetId) {
      const asset = await readableAsset(assetId, run);
      if (asset.kind !== "image") throw new Error(`图片资产不存在或类型不正确：${assetId}`);
      return { image: toMedia(asset) };
    }
    if (url) {
      const safeUrl = (await assertSafeOutboundUrl(url)).toString();
      return {
        image: {
          kind: "image",
          assetId: "",
          storagePath: "",
          mimeType: "image/*",
          publicUrl: safeUrl,
          localPath: "",
          name: "remote-image"
        }
      };
    }
    throw new Error("图片输入节点尚未选择素材或填写 URL");
  }

  if (node.type === "videoInput") {
    const assetId = configString(node, "assetId");
    const url = configString(node, "url");
    let video: MediaValue | undefined;
    if (assetId) {
      const asset = await readableAsset(assetId, run);
      if (asset.kind !== "video") throw new Error("视频输入节点需要选择视频资产");
      video = toMedia(asset);
    } else if (url) {
      video = await downloadGeneratedMedia(run, node, url, 0, "remote-video", "video", signal);
    }
    if (!video) throw new Error("视频输入节点尚未选择素材或填写 URL");
    return { videos: [video], raw: { operation: "video-input" } };
  }

  if (node.type === "audioInput") {
    const audio = await loadAudioInput(run, node, outputs);
    if (!audio) {
      await emit(run.id, "音频输入未配置，已跳过", "warning", node.id);
      return {};
    }
    return { audio, audioList: [audio] };
  }

  if (node.type === "imageGen") {
    const providerId = configString(node, "providerId");
    const model = configString(node, "model");
    if (!providerId) throw new Error("图片生成节点尚未选择模型服务");
    if (!model) throw new Error("图片生成节点尚未填写模型 ID");
    const promptValues = incomingValues(graph, node, "text", outputs);
    const imageValues = incomingValues(graph, node, "image", outputs);
    const prompt = promptValues.map((value) => value.text).filter(Boolean).join("\n\n") || configString(node, "prompt");
    if (!prompt.trim()) throw new Error("图片生成需要提示词输入");
    const reference = imageValues.find((value) => value.image)?.image;
    const extra = node.data.config.extra;
    const providerRow = await getProvider(providerId);
    const count = Math.max(1, Math.min(8, configNumber(node, "count") || 1));
    const renderedPrompt = renderPrompt(prompt, run.input);
    const result = await generateImage(
      providerRow,
      {
        model,
        prompt: renderedPrompt,
        negativePrompt: configString(node, "negativePrompt") || undefined,
        imageUrl: reference?.publicUrl,
        imageLocalPath: reference?.localPath,
        aspectRatio: configString(node, "aspectRatio") || undefined,
        resolution: configString(node, "resolution") || undefined,
        width: configNumber(node, "width"),
        height: configNumber(node, "height"),
        seed: configNumber(node, "seed"),
        count,
        extra: extra && typeof extra === "object" && !Array.isArray(extra) ? (extra as Record<string, unknown>) : {},
        ...(node.data.config.endpointOverride && typeof node.data.config.endpointOverride === "object" && !Array.isArray(node.data.config.endpointOverride)
          ? { endpointOverride: node.data.config.endpointOverride as Record<string, unknown> }
          : {}),
        ...(node.data.config.requestBodyOverride !== undefined && node.data.config.requestBodyOverride !== ""
          ? {
              requestBodyOverride:
                typeof node.data.config.requestBodyOverride === "string" ||
                (node.data.config.requestBodyOverride && typeof node.data.config.requestBodyOverride === "object" && !Array.isArray(node.data.config.requestBodyOverride))
                  ? (node.data.config.requestBodyOverride as Record<string, unknown> | string)
                  : undefined
            }
          : {})
      },
      async (message) => emit(run.id, message, "info", node.id),
      signal
    );
    const images: MediaValue[] = [];
    for (let index = 0; index < result.urls.length; index += 1) {
      images.push(await downloadGeneratedMedia(run, node, result.urls[index], index, providerRow.name, "image", signal));
    }
    const usage = result.usage ?? estimateGenerationTokens({ prompt: renderedPrompt, negativePrompt: configString(node, "negativePrompt") || undefined, count });
    return { image: images[0], imageList: images, raw: result.raw, usage };
  }

  if (node.type === "video") {
    const providerId = configString(node, "providerId");
    const model = configString(node, "model");
    if (!providerId) throw new Error("视频生成节点尚未选择模型服务");
    if (!model) throw new Error("视频生成节点尚未填写模型 ID");
    const promptValues = incomingValues(graph, node, "text", outputs);
    const imageValues = incomingValues(graph, node, "image", outputs);
    const prompt = promptValues.map((value) => value.text).filter(Boolean).join("\n\n") || configString(node, "prompt");
    if (!prompt.trim()) throw new Error("视频生成需要提示词输入");
    const connectedImage = imageValues.find((value) => value.image)?.image;
    const characterContext = await loadCharacterGenerationContext(run.created_by, {
      characterIds: node.data.config.characterIds,
      whiteModelId: node.data.config.whiteModelId
    });
    const referenceChoice = chooseReferenceAsset({
      source: configString(node, "referenceSource", "auto"),
      connectedAssetId: connectedImage?.assetId,
      characters: characterContext.characters,
      whiteModel: characterContext.whiteModel
    });
    const source = configString(node, "referenceSource", "auto");
    const multi = source === "continuity";
    const framePair = source === "firstLast";
    let referenceImage = multi || source === "none" ? undefined : connectedImage;
    if (!multi && !framePair && referenceChoice.assetId && referenceChoice.assetId !== connectedImage?.assetId) {
      // Character/white-model references are optional. A deleted reference
      // must never block generation; fall back to the connected image (or no
      // image) instead of throwing.
      try {
        const referenceAsset = await readableAsset(referenceChoice.assetId, run);
        if (referenceAsset.kind === "image") referenceImage = toMedia(referenceAsset);
      } catch {
        /* keep connected reference if the optional lookup fails */
      }
    }
    const characterSuffix = characterContext.promptBlock ? `\n\n${characterContext.promptBlock}` : "";
    const extra = node.data.config.extra;
    const providerRow = await getProvider(providerId);
    const count = Math.max(1, Math.min(4, configNumber(node, "count") || 1));
    const referenceImages: Array<{ url: string; localPath?: string }> = [];
    let direction = "";
    let lastFrameImage: MediaValue | undefined;
    if (multi) {
      if (!isHappyWan(model) || providerRow.kind !== "custom") throw new Error("多图参考仅支持百炼 HappyWan");
      const plan = continuityPlan(node.data.config, characterContext.characters, characterContext.whiteModel, connectedImage?.assetId || connectedImage?.publicUrl);
      if (plan.missing.length && configBoolean(node, "strictReferences", true)) {
        throw new Error("缺少图片，已暂停提交：" + plan.missing.join("、"));
      }
      if (!plan.images.length) throw new Error("多图参考模式至少需要一张图片");
      for (const { assetId } of plan.images) {
        const image = connectedImage && assetId === (connectedImage.assetId || connectedImage.publicUrl)
          ? connectedImage : toMedia(await readableAsset(assetId, run));
        if (image.kind !== "image") throw new Error("参考素材必须是图片");
        referenceImages.push({ url: image.publicUrl, localPath: image.localPath });
      }
      direction = "\n" + plan.instructions;
      if (characterContext.whiteModel && configBoolean(node, "blockingGuide", true)) {
        const guide = blockingGuide(characterContext.whiteModel.layout);
        const png = await sharp(Buffer.from(guide.svg)).png().toBuffer();
        referenceImages.push({url:"data:image/png;base64," + png.toString("base64")});
        direction += `\n@Image${referenceImages.length}：${guide.description}`;
      }
      await emit(run.id, `已核对 ${referenceImages.length} 张参考图，画幅 ${configString(node, "aspectRatio")}`, "info", node.id);
    } else if (framePair) {
      if (!isHappyWan(model) || providerRow.kind !== "custom") {
        throw new Error("首尾帧硬约束仅支持百炼 HappyWan");
      }
      if (!connectedImage) throw new Error("首尾帧硬约束需要连接静态首帧图片");
      const expectedFirst = configString(node, "staticFirstFrameAssetId");
      if (expectedFirst && connectedImage.assetId && expectedFirst !== connectedImage.assetId) {
        throw new Error("静态首帧资产与图片输入连线不一致");
      }
      const lastFrameAssetId = configString(node, "staticLastFrameAssetId");
      if (!lastFrameAssetId) throw new Error("首尾帧硬约束需要指定静态尾帧图片");
      const lastFrameAsset = await readableAsset(lastFrameAssetId, run);
      if (lastFrameAsset.kind !== "image") throw new Error("静态尾帧必须是图片资产");
      lastFrameImage = toMedia(lastFrameAsset);
      direction = `\n${framePairInstructions(node.data.config)}`;
      await emit(run.id, "已核对静态首帧与尾帧控制图片", "info", node.id);
    }
    const cameraPreset = configString(node, "cameraPreset", "none");
    const cameraDescription = configString(node, "cameraDescription");
    const cameraSuffix =
      cameraPreset !== "none"
        ? ` Camera motion: ${cameraPreset}${cameraDescription ? `, ${cameraDescription}` : ""}.`
        : cameraDescription
          ? ` ${cameraDescription}`
          : "";
    const renderedPrompt = renderPrompt(prompt, run.input);
    const result = await generateVideo(
      providerRow,
      {
        model,
        prompt: `${renderedPrompt}${cameraSuffix}${characterSuffix}${direction}`,
        referenceImages: multi ? referenceImages : undefined,
        negativePrompt: configString(node, "negativePrompt") || undefined,
        imageUrl: referenceImage?.publicUrl,
        imageLocalPath: referenceImage?.localPath,
        lastFrameUrl: lastFrameImage?.publicUrl,
        lastFrameLocalPath: lastFrameImage?.localPath,
        duration: configNumber(node, "duration"),
        aspectRatio: configString(node, "aspectRatio") || undefined,
        resolution: configString(node, "resolution") || undefined,
        seed: configNumber(node, "seed"),
        count,
        extra: {
          ...(extra && typeof extra === "object" && !Array.isArray(extra) ? (extra as Record<string, unknown>) : {}),
          ...(cameraPreset !== "none" ? { camera_motion: cameraPreset, camera_intensity: configNumber(node, "cameraIntensity") || 5 } : {})
        },
        ...(node.data.config.endpointOverride && typeof node.data.config.endpointOverride === "object" && !Array.isArray(node.data.config.endpointOverride)
          ? { endpointOverride: node.data.config.endpointOverride as Record<string, unknown> }
          : {}),
        ...(node.data.config.requestBodyOverride !== undefined && node.data.config.requestBodyOverride !== ""
          ? {
              requestBodyOverride:
                typeof node.data.config.requestBodyOverride === "string" ||
                (node.data.config.requestBodyOverride && typeof node.data.config.requestBodyOverride === "object" && !Array.isArray(node.data.config.requestBodyOverride))
                  ? (node.data.config.requestBodyOverride as Record<string, unknown> | string)
                  : undefined
            }
          : {})
      },
      async (message) => emit(run.id, message, "info", node.id),
      signal
    );
    const videos: MediaValue[] = [];
    for (let index = 0; index < result.urls.length; index += 1) {
      videos.push(await downloadGeneratedMedia(run, node, result.urls[index], index, providerRow.name, "video", signal));
    }
    const usage = result.usage ?? estimateGenerationTokens({ prompt: renderedPrompt, negativePrompt: configString(node, "negativePrompt") || undefined, count });
    return { videos, raw: result.raw, usage };
  }

  if (node.type === "edit" || node.type === "stitch") {
    const videos = incomingValues(graph, node, "video", outputs).flatMap((value) => value.videos || []);
    let music = incomingValues(graph, node, "audio", outputs).find((value) => value.audio)?.audio;
    const musicAssetId = configString(node, "musicAssetId");
    if (!music && musicAssetId) {
      const asset = await readableAsset(musicAssetId, run);
      if (asset.kind !== "audio") throw new Error("背景音乐资产不是音频");
      music = toMedia(asset);
    }
    const edited = await renderTimeline(run, node, videos, music, node.type);
    return { videos: [edited], raw: { operation: node.type } };
  }

  if (node.type === "camera") {
    const video = incomingValues(graph, node, "video", outputs)
      .flatMap((value) => value.videos || [])
      .at(0);
    if (!video) throw new Error("运镜设计节点缺少视频输入");
    const moved = await applyCameraMotion(run, node, video);
    return { videos: [moved], raw: { operation: "camera" } };
  }

  if (node.type === "extractFrame") {
    const video = incomingValues(graph, node, "video", outputs)
      .flatMap((value) => value.videos || [])
      .at(0);
    if (!video) throw new Error("视频抽帧节点缺少视频输入");
    const settings = await storage();
    const relative = `images/${randomUUID()}.jpg`;
    await mkdir(resolve(settings.generatedDir, "images"), { recursive: true });
    const output = safeStoragePath(relative, settings.generatedDir);
    const timestamp = Math.max(0, configNumber(node, "timestamp") || 0);
    try {
      await execFileAsync(
        ffmpegBinary(),
        ["-y", "-ss", String(timestamp), "-i", video.localPath, "-frames:v", "1", "-q:v", "2", output],
        { timeout: 5 * 60_000, maxBuffer: 2 * 1024 * 1024 }
      );
    } catch (error) {
      await unlink(output).catch(() => undefined);
      throw new Error(`ffmpeg 抽帧失败：${error instanceof Error ? error.message : String(error)}`);
    }
    const image = await createLocalAsset(run, node, relative, `${safeFilename(nodeLabel(node))}.jpg`, "image", {
      operation: "extract-frame",
      timestamp,
      inputAssetId: video.assetId
    });
    return { image, imageList: [image], raw: { operation: "extract-frame" } };
  }

  if (node.type === "output") {
    const videos = incomingValues(graph, node, "video", outputs).flatMap((value) => value.videos || []);
    const images = incomingValues(graph, node, "image", outputs)
      .flatMap((value) => [...(value.imageList || []), ...(value.image ? [value.image] : [])])
      .filter((item, index, list) => list.findIndex((candidate) => candidate.assetId === item.assetId) === index);
    const audios = incomingValues(graph, node, "audio", outputs)
      .flatMap((value) => [...(value.audioList || []), ...(value.audio ? [value.audio] : [])])
      .filter((item, index, list) => list.findIndex((candidate) => candidate.assetId === item.assetId) === index);
    if (!videos.length && !images.length && !audios.length) throw new Error("输出节点没有收到媒体结果");
    return { videos, imageList: images, audioList: audios, raw: { output: true } };
  }

  throw new Error(`Unsupported node type: ${node.type}`);
}

function serializeOutputs(outputs: Map<string, NodeValue>, graph: WorkflowGraph) {
  const outputNodes = graph.nodes.filter((node) => node.type === "output");
  return outputNodes.map((node) => {
    const value = outputs.get(node.id);
    return {
      nodeId: node.id,
      label: nodeLabel(node),
      videos: (value?.videos || []).map((video) => ({
        assetId: video.assetId,
        name: video.name,
        mimeType: video.mimeType
      })),
      images: (value?.imageList || []).map((image) => ({
        assetId: image.assetId,
        name: image.name,
        mimeType: image.mimeType
      })),
      audios: (value?.audioList || []).map((audio) => ({
        assetId: audio.assetId,
        name: audio.name,
        mimeType: audio.mimeType
      }))
    };
  });
}

// Catch missing references in later shots before the first paid request.
async function checkContinuity(run: RunRow, nodes: WorkflowNode[], graph: WorkflowGraph, signal: AbortSignal) {
  const checked = new Set<string>();
  const providerCache = new Map<string, Awaited<ReturnType<typeof getProvider>>>();
  for (const node of nodes) {
    signal.throwIfAborted();
    const config = node.data.config;
    if (node.type === "edit" && config.finishing) {
      const settings = FinishingSchema.parse(config.finishing);
      if (Array.isArray(config.clips) && config.clips.length) {
        validateFinishing(settings, 86400, config.clips.length, true, configString(node,"transition","cut") !== "cut");
      }
    }
    if (node.type !== "video") continue;
    if (config.referenceSource === "firstLast") {
      if (!isHappyWan(configString(node, "model"))) throw new Error(nodeLabel(node) + " 需要 HappyWan 首尾帧控制");
      const providerId = configString(node, "providerId");
      if (!providerId) throw new Error(nodeLabel(node) + " 尚未选择百炼服务");
      let provider = providerCache.get(providerId);
      if (!provider) {
        provider = await getProvider(providerId);
        providerCache.set(providerId, provider);
      }
      const baseEndpoint = resolveGenerationEndpoint(provider.config, "video", configString(node, "model"));
      const endpointOverride =
        config.endpointOverride && typeof config.endpointOverride === "object" && !Array.isArray(config.endpointOverride)
          ? (config.endpointOverride as Record<string, unknown>)
          : {};
      const endpointProtocol =
        typeof endpointOverride.protocol === "string" ? endpointOverride.protocol : baseEndpoint.protocol;
      const endpointCreateMethod =
        typeof endpointOverride.createMethod === "string" ? endpointOverride.createMethod : baseEndpoint.createMethod;
      const endpointCreateBody =
        endpointOverride.createBody !== undefined ? endpointOverride.createBody : baseEndpoint.createBody;
      if (provider.kind !== "custom" || endpointProtocol !== "aliyun-dashscope") {
        throw new Error(nodeLabel(node) + " 需要百炼 DashScope HappyWan 服务");
      }
      if (endpointCreateMethod.toUpperCase() !== "POST" || endpointCreateBody || config.requestBodyOverride) {
        throw new Error(nodeLabel(node) + " 首尾帧控制不支持自定义请求体或非 POST 创建请求");
      }
      const lastFrameAssetId = configString(node, "staticLastFrameAssetId");
      if (!lastFrameAssetId) throw new Error(nodeLabel(node) + " 缺少静态尾帧图片");
      const incoming = graph.edges.find(e => e.target === node.id && e.targetHandle === "image");
      const imageNode = incoming && graph.nodes.find(n => n.id === incoming.source);
      if (imageNode?.type !== "imageInput") throw new Error(nodeLabel(node) + " 需要连接静态首帧图片");
      const connectedId = typeof imageNode.data.config.assetId === "string" ? imageNode.data.config.assetId : "";
      const firstFrameAssetId = configString(node, "staticFirstFrameAssetId");
      if (!connectedId || !firstFrameAssetId) throw new Error(nodeLabel(node) + " 缺少静态首帧图片资产");
      if (firstFrameAssetId !== connectedId) {
        throw new Error(nodeLabel(node) + " 的静态首帧资产与图片输入连线不一致");
      }
      for (const [assetId, label] of [
        [connectedId, "首帧"],
        [lastFrameAssetId, "尾帧"]
      ] as const) {
        if (!assetId || checked.has(assetId)) continue;
        const asset = await readableAsset(assetId, run);
        if (asset.kind !== "image" || !await stat(toMedia(asset).localPath).then(s => s.isFile()).catch(() => false)) {
          throw new Error(nodeLabel(node) + " 缺少静态" + label + "图片文件");
        }
        checked.add(assetId);
      }
      continue;
    }
    if (config.referenceSource !== "continuity") continue;
    if (!isHappyWan(configString(node,"model"))) throw new Error(nodeLabel(node) + " 需要 HappyWan 多图模式");
    const context = await loadCharacterGenerationContext(run.created_by, {
      characterIds: config.characterIds, whiteModelId: config.whiteModelId
    });
    const incoming = graph.edges.find(e => e.target === node.id && e.targetHandle === "image");
    const source = incoming && graph.nodes.find(n => n.id === incoming.source);
    const connected = source?.type === "imageInput" ? configString(source,"assetId") : undefined;
    const refs = continuityPlan(config, context.characters, context.whiteModel, connected);
    if (!refs.images.length && !source) throw new Error(nodeLabel(node) + " 至少需要一张参考图");
    if (refs.missing.length && configBoolean(node, "strictReferences", true)) {
      throw new Error(nodeLabel(node) + " 缺少参考图：" + refs.missing.join("、"));
    }
    for (const {assetId, label} of refs.images) {
      if (checked.has(assetId)) continue;
      const asset = await readableAsset(assetId, run);
      if (asset.kind !== "image" || !await stat(toMedia(asset).localPath).then(s => s.isFile()).catch(() => false))
        throw new Error(nodeLabel(node) + " 缺少图片文件：" + label);
      checked.add(assetId);
    }
  }
}

export async function executeRun(run: RunRow) {
  const { query } = await import("../lib/db");
  activeStorage = await ensureConfiguredStorage(true);
  const workflowResult = await query<{ graph: unknown }>("SELECT graph FROM workflows WHERE id = $1", [
    run.workflow_id
  ]);
  if (!workflowResult.rowCount) throw new Error("Workflow no longer exists");
  const graph = GraphSchema.parse(workflowResult.rows[0].graph);
  const plan = executionPlan(graph);
  if (!plan.length) throw new Error("工作流没有可执行节点");

  const outputs = new Map<string, NodeValue>();
  const usageValues: TokenUsage[] = [];
  const abortController = new AbortController();
  const cancelWatcher = setInterval(() => {
    void isCancelled(run.id)
      .then((cancelled) => {
        if (cancelled) abortController.abort();
      })
      .catch(() => undefined);
  }, 2000);
  cancelWatcher.unref?.();
  await emit(run.id, `开始执行「${run.workflow_name}」，共 ${plan.length} 个节点`);
  try {
    await checkContinuity(run, plan, graph, abortController.signal);
    for (let index = 0; index < plan.length; index += 1) {
      if (abortController.signal.aborted || (await isCancelled(run.id))) throw new CancelledError();
      const node = plan[index];
      await updateProgress(run.id, 5 + (index / plan.length) * 90, node.id);
      await emit(run.id, `执行节点：${nodeLabel(node)}`, "info", node.id);
      try {
        const value = await executeNode(run, node, graph, outputs, abortController.signal);
        outputs.set(node.id, value);
        if (value.usage) usageValues.push(value.usage);
        await emit(run.id, `${nodeLabel(node)} 完成`, "success", node.id);
      } catch (error) {
        if (abortController.signal.aborted || (await isCancelled(run.id))) throw new CancelledError();
        await emit(
          run.id,
          `${nodeLabel(node)} 失败：${error instanceof Error ? error.message : String(error)}`,
          "error",
          node.id
        );
        throw error;
      }
    }
  } finally {
    clearInterval(cancelWatcher);
    const usage = mergeUsage(usageValues);
    await query(
      "UPDATE runs SET prompt_tokens = $2, completion_tokens = $3, total_tokens = $4, token_source = $5 WHERE id = $1",
      [run.id, usage.promptTokens, usage.completionTokens, usage.totalTokens, usage.source]
    );
  }

  if (await isCancelled(run.id)) throw new CancelledError();
  const output = serializeOutputs(outputs, graph);
  await query(
    "UPDATE runs SET status = 'succeeded', progress = 100, output = $2, current_node_id = NULL, finished_at = now() WHERE id = $1",
    [run.id, JSON.stringify(output)]
  );
  await emit(run.id, "工作流执行完成", "success", null, output);
  return output;
}
