import { abortableSleep, providerFetch, readProviderJson, getPath, collectMediaUrls } from "./http";
import type { GenerationRequest, GenerationResult, ProviderRow } from "./types";
import { extractProviderUsage } from "../token-usage";

type PlaceholderMap = Record<string, unknown>;

function renderValue(value: unknown, values: PlaceholderMap): unknown {
  if (typeof value === "string") {
    const exact = value.match(/^\{\{\s*([\w.]+)\s*\}\}$/);
    if (exact) return values[exact[1]] ?? "";
    return value.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key: string) => String(values[key] ?? ""));
  }
  if (Array.isArray(value)) return value.map((item) => renderValue(item, values));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, renderValue(item, values)])
    );
  }
  return value;
}

function parseBody(value: unknown, values: PlaceholderMap) {
  if (typeof value === "string") return renderValue(value, values) as string;
  return JSON.stringify(renderValue(value ?? {}, values));
}

export async function generateCustom(
  provider: ProviderRow,
  apiKey: string,
  request: GenerationRequest,
  onProgress?: (message: string) => Promise<void> | void,
  signal?: AbortSignal
): Promise<GenerationResult> {
  const config = provider.config;
  const createUrl = String(config.createUrl || "");
  if (!createUrl) throw new Error("Custom provider is missing config.createUrl");
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(config.headers as Record<string, string> | undefined)
  };
  const authType = String(config.authType || "bearer");
  if (apiKey && authType === "bearer") headers.Authorization = `Bearer ${apiKey}`;
  if (apiKey && authType === "header") {
    headers[String(config.authHeader || "X-API-Key")] = `${String(config.authPrefix || "")}${apiKey}`;
  }

  const baseValues: PlaceholderMap = {
    apiKey,
    model: request.model,
    prompt: request.prompt,
    negativePrompt: request.negativePrompt ?? "",
    imageUrl: request.imageUrl ?? "",
    duration: request.duration ?? "",
    aspectRatio: request.aspectRatio ?? "",
    resolution: request.resolution ?? "",
    seed: request.seed ?? "",
    width: request.width ?? "",
    height: request.height ?? "",
    kind: request.kind ?? "video",
    count: request.count ?? 1,
    ...request.extra
  };

  const createTarget = String(renderValue(createUrl, baseValues));
  const createResponse = await providerFetch(createTarget, {
    method: String(config.createMethod || "POST"),
    headers: renderValue(headers, baseValues) as Record<string, string>,
    body: ["GET", "HEAD"].includes(String(config.createMethod || "POST").toUpperCase())
      ? undefined
      : parseBody(config.createBody, baseValues),
    signal
  });
  const created = await readProviderJson(createResponse);
  const idPath = String(config.idPath || "id");
  const requestId = String(getPath(created, idPath) ?? "");
  const resultUrlPath = String(config.resultUrlPath || "");
  const statusUrlTemplate = String(config.statusUrl || "");

  if (!statusUrlTemplate) {
    const configured = resultUrlPath ? getPath(created, resultUrlPath) : undefined;
    const urls =
      typeof configured === "string"
        ? [configured]
        : Array.isArray(configured)
          ? configured.filter((item): item is string => typeof item === "string")
          : collectMediaUrls(created);
    if (!urls.length) throw new Error("Custom provider returned no result URL");
    return { urls, raw: created, requestId: requestId || undefined, usage: extractProviderUsage(created, config) ?? undefined };
  }

  if (!requestId) throw new Error(`Custom provider response is missing "${idPath}"`);
  const statusUrl = String(renderValue(statusUrlTemplate, { ...baseValues, id: requestId }));
  const successValues = (config.successValues as string[] | undefined)?.map((item) => item.toLowerCase()) || [
    "succeeded",
    "completed",
    "success",
    "done"
  ];
  const failureValues = (config.failureValues as string[] | undefined)?.map((item) => item.toLowerCase()) || [
    "failed",
    "error",
    "cancelled",
    "canceled"
  ];
  const statusPath = String(config.statusPath || "status");
  const timeoutMs = Number(config.timeoutSeconds || 1800) * 1000;
  const started = Date.now();
  let lastStatus = "";

  while (Date.now() - started < timeoutMs) {
    await abortableSleep(Math.max(1, Number(config.pollIntervalSeconds || 3)) * 1000, signal);
    signal?.throwIfAborted();
    const response = await providerFetch(statusUrl, {
      method: String(config.statusMethod || "GET"),
      headers: renderValue(headers, { ...baseValues, id: requestId }) as Record<string, string>,
      signal
    });
    const state = await readProviderJson(response);
    const status = String(getPath(state, statusPath) ?? "").toLowerCase();
    if (status !== lastStatus) {
      lastStatus = status;
      await onProgress?.(`自定义 API 状态：${status || "unknown"}`);
    }
    if (failureValues.includes(status)) {
      throw new Error(`Custom provider generation failed: ${JSON.stringify(state).slice(0, 1200)}`);
    }
    if (successValues.includes(status)) {
      let final = state;
      if (config.resultUrl) {
        const resultUrl = String(renderValue(config.resultUrl, { ...baseValues, id: requestId }));
        const resultResponse = await providerFetch(resultUrl, {
          headers: renderValue(headers, { ...baseValues, id: requestId }) as Record<string, string>,
          signal
        });
        final = await readProviderJson(resultResponse);
      }
      const configured = resultUrlPath ? getPath(final, resultUrlPath) : undefined;
      const urls =
        typeof configured === "string"
          ? [configured]
          : Array.isArray(configured)
            ? configured.filter((item): item is string => typeof item === "string")
            : collectMediaUrls(final);
      if (!urls.length) throw new Error("Custom provider completed without a downloadable result URL");
      return { urls, raw: final, requestId, usage: extractProviderUsage(final, config) ?? undefined };
    }
  }
  throw new Error("Custom provider generation timed out");
}
