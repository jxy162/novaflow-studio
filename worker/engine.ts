import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { createAsset, getAsset } from "../lib/assets";
import { env } from "../lib/env";
import {
  createVideoThumbnail,
  ensureStorage,
  extensionFor,
  ffmpegBinary,
  mediaKind,
  probeMedia,
  publicAssetUrl,
  safeStoragePath
} from "../lib/media";
import { assertSafeOutboundUrl } from "../lib/providers/http";
import { generateVideo, getProvider } from "../lib/providers";
import type { AssetRecord, WorkflowGraph, WorkflowNode } from "../lib/types";
import { GraphSchema, executionPlan } from "../lib/workflow";
import { estimateGenerationTokens, mergeUsage, type TokenUsage } from "../lib/token-usage";

const execFileAsync = promisify(execFile);

type MediaValue = {
  kind: "image" | "video";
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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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
  nodeId: string,
  handle: string,
  outputs: Map<string, NodeValue>
) {
  return graph.edges
    .filter((edge) => edge.target === nodeId && edge.targetHandle === handle)
    .map((edge) => outputs.get(edge.source))
    .filter((value): value is NodeValue => Boolean(value));
}

function toMedia(asset: AssetRecord): MediaValue {
  return {
    kind: asset.kind === "image" ? "image" : "video",
    assetId: asset.id,
    storagePath: asset.storage_path,
    mimeType: asset.mime_type,
    publicUrl: publicAssetUrl({ id: asset.id, storage_path: asset.storage_path }),
    localPath: safeStoragePath(asset.storage_path),
    name: asset.name
  };
}

function safeFilename(name: string) {
  return name.replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 90) || "video";
}

async function downloadGeneratedVideo(
  run: RunRow,
  node: WorkflowNode,
  url: string,
  index: number,
  providerName: string,
  signal?: AbortSignal
) {
  const target = await assertSafeOutboundUrl(url);
  const timeoutSignal = AbortSignal.timeout(10 * 60_000);
  const response = await fetch(target, {
    redirect: "follow",
    signal: signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal,
    headers: { "User-Agent": "NovaFlow-Studio/1.0" }
  });
  if (!response.ok || !response.body) throw new Error(`Could not download generated video: HTTP ${response.status}`);
  const contentType = (response.headers.get("content-type") || "video/mp4").split(";")[0].trim();
  const kind = mediaKind(contentType);
  if (kind !== "video") {
    throw new Error(`Provider returned ${contentType}, expected a video file`);
  }
  const maxBytes = env().MAX_DOWNLOAD_MB * 1024 * 1024;
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > maxBytes) throw new Error(`Generated video exceeds MAX_DOWNLOAD_MB (${env().MAX_DOWNLOAD_MB} MB)`);

  await ensureStorage();
  const extension = extensionFor(contentType, "", url);
  const relativePath = `generated/${randomUUID()}${extension}`;
  const fullPath = safeStoragePath(relativePath);
  let bytes = 0;
  const limiter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        callback(new Error(`Generated video exceeds MAX_DOWNLOAD_MB (${env().MAX_DOWNLOAD_MB} MB)`));
      } else {
        callback(null, chunk);
      }
    }
  });
  try {
    await pipeline(Readable.fromWeb(response.body as never), limiter, createWriteStream(fullPath));
  } catch (error) {
    await unlink(fullPath).catch(() => undefined);
    throw error;
  }

  const probed = await probeMedia(fullPath);
  const thumbnailPath = `thumbnails/${randomUUID()}.jpg`;
  const thumb = await createVideoThumbnail(fullPath, thumbnailPath);
  const baseName = safeFilename(`${run.workflow_name}-${nodeLabel(node)}-${index + 1}`);
  const asset = await createAsset({
    kind: "video",
    name: `${baseName}.mp4`,
    storagePath: relativePath,
    mimeType: contentType,
    sizeBytes: bytes,
    width: probed.width,
    height: probed.height,
    durationSeconds: probed.durationSeconds,
    source: providerName,
    thumbnailPath: thumb,
    runId: run.id,
    ownerId: run.created_by,
    metadata: { provider: providerName, sourceUrl: url }
  });
  return toMedia(asset);
}

async function createLocalVideoAsset(
  run: RunRow,
  node: WorkflowNode,
  relativePath: string,
  name: string,
  metadata: Record<string, unknown>
) {
  const { stat } = await import("node:fs/promises");
  const info = await stat(safeStoragePath(relativePath));
  const probed = await probeMedia(safeStoragePath(relativePath));
  const thumbnailPath = `thumbnails/${randomUUID()}.jpg`;
  const thumb = await createVideoThumbnail(safeStoragePath(relativePath), thumbnailPath);
  const asset = await createAsset({
    kind: "video",
    name,
    storagePath: relativePath,
    mimeType: "video/mp4",
    sizeBytes: info.size,
    width: probed.width,
    height: probed.height,
    durationSeconds: probed.durationSeconds,
    source: "ffmpeg",
    thumbnailPath: thumb,
    runId: run.id,
    ownerId: run.created_by,
    metadata
  });
  return toMedia(asset);
}

async function stitchVideos(
  run: RunRow,
  node: WorkflowNode,
  videos: MediaValue[]
): Promise<MediaValue> {
  if (videos.length < 2) throw new Error("视频拼接节点至少需要两段视频");
  const width = Math.max(256, configNumber(node, "width") || 1280);
  const height = Math.max(256, configNumber(node, "height") || 720);
  const fps = Math.max(12, configNumber(node, "fps") || 24);
  const outputRelative = `generated/${randomUUID()}.mp4`;
  const output = safeStoragePath(outputRelative);
  const args: string[] = ["-y"];
  for (const video of videos) args.push("-i", video.localPath);
  const filters = videos.map(
    (_, index) =>
      `[${index}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps}[v${index}]`
  );
  filters.push(`${videos.map((_, index) => `[v${index}]`).join("")}concat=n=${videos.length}:v=1:a=0[outv]`);
  args.push(
    "-filter_complex",
    filters.join(";"),
    "-map",
    "[outv]",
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
    "-an",
    output
  );
  try {
    await execFileAsync(ffmpegBinary(), args, { timeout: 45 * 60_000, maxBuffer: 4 * 1024 * 1024 });
  } catch (error) {
    await unlink(output).catch(() => undefined);
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`ffmpeg 拼接失败：${message.slice(0, 1200)}`);
  }
  return createLocalVideoAsset(run, node, outputRelative, `${safeFilename(nodeLabel(node))}.mp4`, {
    operation: "stitch",
    inputAssetIds: videos.map((video) => video.assetId)
  });
}

async function extractFrame(run: RunRow, node: WorkflowNode, video: MediaValue): Promise<MediaValue> {
  const timestamp = Math.max(0, configNumber(node, "timestamp") || 0);
  const relative = `generated/${randomUUID()}.jpg`;
  const output = safeStoragePath(relative);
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
  const { stat } = await import("node:fs/promises");
  const info = await stat(output);
  const asset = await createAsset({
    kind: "image",
    name: `${safeFilename(nodeLabel(node))}.jpg`,
    storagePath: relative,
    mimeType: "image/jpeg",
    sizeBytes: info.size,
    source: "ffmpeg",
    runId: run.id,
    ownerId: run.created_by,
    metadata: { operation: "extract-frame", timestamp, inputAssetId: video.assetId }
  });
  return toMedia(asset);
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
      const asset = await getAsset(assetId);
      if (!asset) throw new Error(`图片资产不存在：${assetId}`);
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

  if (node.type === "video") {
    const providerId = configString(node, "providerId");
    const model = configString(node, "model");
    if (!providerId) throw new Error("视频生成节点尚未选择模型服务");
    if (!model) throw new Error("视频生成节点尚未填写模型 ID");
    const promptValues = incomingValues(graph, node.id, "prompt", outputs);
    const imageValues = incomingValues(graph, node.id, "image", outputs);
    const prompt =
      promptValues.map((value) => value.text).filter(Boolean).join("\n\n") || configString(node, "prompt");
    if (!prompt.trim()) throw new Error("视频生成需要提示词输入");
    const image = imageValues.find((value) => value.image)?.image;
    const extra = node.data.config.extra;
    const providerRow = await getProvider(providerId);
    const count = Math.max(1, Math.min(4, configNumber(node, "count") || 1));
    const renderedPrompt = renderPrompt(prompt, run.input);
    const result = await generateVideo(
      providerRow,
      {
        model,
        prompt: renderedPrompt,
        negativePrompt: configString(node, "negativePrompt") || undefined,
        imageUrl: image?.publicUrl,
        duration: configNumber(node, "duration"),
        aspectRatio: configString(node, "aspectRatio") || undefined,
        resolution: configString(node, "resolution") || undefined,
        seed: configNumber(node, "seed"),
        count,
        extra: extra && typeof extra === "object" && !Array.isArray(extra) ? (extra as Record<string, unknown>) : {}
      },
      async (message) => emit(run.id, message, "info", node.id),
      signal
    );
    const videos: MediaValue[] = [];
    for (let index = 0; index < result.urls.length; index += 1) {
      videos.push(await downloadGeneratedVideo(run, node, result.urls[index], index, providerRow.name, signal));
    }
    const usage =
      result.usage ??
      estimateGenerationTokens({
        prompt: renderedPrompt,
        negativePrompt: configString(node, "negativePrompt") || undefined,
        count
      });
    return { videos, raw: result.raw, usage };
  }

  if (node.type === "stitch") {
    const videos = incomingValues(graph, node.id, "video", outputs).flatMap((value) => value.videos || []);
    const stitched = await stitchVideos(run, node, videos);
    return { videos: [stitched], raw: { operation: "stitch" } };
  }

  if (node.type === "extractFrame") {
    const video = incomingValues(graph, node.id, "video", outputs)
      .flatMap((value) => value.videos || [])
      .at(0);
    if (!video) throw new Error("视频抽帧节点缺少视频输入");
    const image = await extractFrame(run, node, video);
    return { image, raw: { operation: "extract-frame" } };
  }

  if (node.type === "output") {
    const videos = incomingValues(graph, node.id, "video", outputs).flatMap((value) => value.videos || []);
    const images = incomingValues(graph, node.id, "image", outputs).flatMap((value) => [
      ...(value.imageList || []),
      ...(value.image ? [value.image] : [])
    ]);
    if (!videos.length && !images.length) throw new Error("输出节点没有收到媒体结果");
    return { videos, imageList: images, raw: { output: true } };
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
      }))
    };
  });
}

export async function executeRun(run: RunRow) {
  const { query } = await import("../lib/db");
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




