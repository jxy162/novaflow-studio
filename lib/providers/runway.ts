import { abortableSleep, providerFetch, providerFetchWithRetry, readProviderJson, getPath, collectMediaUrls } from "./http";
import type { GenerationRequest, GenerationResult, ProviderRow } from "./types";
import { extractProviderUsage } from "../token-usage";

function runwayRatio(aspectRatio?: string, resolution?: string) {
  if (!aspectRatio) return undefined;
  if (aspectRatio.includes(":")) {
    const [w, h] = aspectRatio.split(":").map(Number);
    if (w && h) {
      if (resolution === "1080p") {
        const scale = 2160 / Math.max(w, h);
        return `${Math.round((w * scale) / 2) * 2}:${Math.round((h * scale) / 2) * 2}`;
      }
      const scale = 1280 / Math.min(w, h);
      return `${Math.round((w * scale) / 2) * 2}:${Math.round((h * scale) / 2) * 2}`;
    }
  }
  return aspectRatio;
}

export async function generateRunway(
  provider: ProviderRow,
  apiKey: string,
  request: GenerationRequest,
  onProgress?: (message: string) => Promise<void> | void,
  signal?: AbortSignal
): Promise<GenerationResult> {
  const config = provider.config;
  const baseUrl = (provider.base_url || "https://api.dev.runwayml.com").replace(/\/$/, "");
  const model = request.model;
  if (!model) throw new Error("A Runway model id is required");
  const endpoint = request.imageUrl ? "/v1/image_to_video" : "/v1/text_to_video";
  const body: Record<string, unknown> = {
    model,
    promptText: request.prompt,
    ...(config.params as Record<string, unknown> | undefined),
    ...(request.extra || {})
  };
  if (request.imageUrl) body.promptImage = request.imageUrl;
  if (request.duration) body.duration = request.duration;
  const ratio = runwayRatio(request.aspectRatio, request.resolution);
  if (ratio) body.ratio = config.ratioMap && (config.ratioMap as Record<string, string>)[ratio]
    ? (config.ratioMap as Record<string, string>)[ratio]
    : ratio;
  if (typeof request.seed === "number") body.seed = request.seed;
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    "X-Runway-Version": String(config.apiVersion || "2024-11-06")
  };

  const response = await providerFetch(`${baseUrl}${endpoint}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal
  });
  let task = (await readProviderJson(response)) as Record<string, unknown>;
  const id = String(task.id || "");
  if (!id) throw new Error("Runway did not return a task id");
  const timeoutMs = Number(config.timeoutSeconds || 1800) * 1000;
  const started = Date.now();
  let lastStatus = "";

  while (!["SUCCEEDED", "FAILED", "CANCELLED"].includes(String(task.status || "").toUpperCase())) {
    if (Date.now() - started >= timeoutMs) throw new Error("Runway generation timed out");
    await abortableSleep(Math.max(1, Number(config.pollIntervalSeconds || 4)) * 1000, signal);
    signal?.throwIfAborted();
    const statusResponse = await providerFetchWithRetry(`${baseUrl}/v1/tasks/${id}`, { headers, signal });
    task = (await readProviderJson(statusResponse)) as Record<string, unknown>;
    const status = String(task.status || "").toUpperCase();
    if (status !== lastStatus) {
      lastStatus = status;
      await onProgress?.(`Runway 状态：${status || "unknown"}`);
    }
  }

  if (String(task.status).toUpperCase() !== "SUCCEEDED") {
    throw new Error(`Runway generation failed: ${JSON.stringify(task).slice(0, 1200)}`);
  }
  const configuredPath = config.resultUrlPath as string | undefined;
  const configured = configuredPath ? getPath(task, configuredPath) : undefined;
  const urls =
    typeof configured === "string"
      ? [configured]
      : Array.isArray(task.output)
        ? task.output.filter((item): item is string => typeof item === "string")
        : collectMediaUrls(task.output);
  if (!urls.length) throw new Error("Runway completed without a downloadable video URL");
  return { urls, raw: task, requestId: id, usage: extractProviderUsage(task, config) ?? undefined };
}
