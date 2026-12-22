import { providerFetch, readProviderJson, getPath, collectMediaUrls } from "./http";
import { createGenerationPoller, generationTimeoutMs } from "./polling";
import type { GenerationRequest, GenerationResult, ProviderRow } from "./types";
import { extractProviderUsage } from "../token-usage";
import { resolveGenerationEndpoint, type ResolvedEndpoint } from "./config";
import { resolveMediaInput } from "./media-upload";
import { isHappyWan } from "../continuity";

type PlaceholderMap = Record<string, unknown>;

function renderValue(value: unknown, values: PlaceholderMap): unknown {
  if (typeof value === "string") {
    const exact = value.match(/^\{\{\s*([\w.]+)\s*\}\}$/);
    if (exact) return values[exact[1]] ?? "";
    return value.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_match, key: string) => String(values[key] ?? ""));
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

function numberOrUndefined(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function aliyunSize(request: GenerationRequest) {
  const width = numberOrUndefined(request.width);
  const height = numberOrUndefined(request.height);
  if (width && height) return `${width}*${height}`;
  const ratio = request.aspectRatio || "1:1";
  const map: Record<string, [number, number]> = {
    "1:1": [1024, 1024],
    "4:3": [1152, 864],
    "3:4": [864, 1152],
    "16:9": [1280, 720],
    "9:16": [720, 1280],
    "21:9": [1680, 720]
  };
  const [w, h] = map[ratio] || map["1:1"];
  return `${w}*${h}`;
}

function openaiSize(request: GenerationRequest) {
  const width = numberOrUndefined(request.width);
  const height = numberOrUndefined(request.height);
  if (width && height) return `${width}x${height}`;
  const ratio = request.aspectRatio || "1:1";
  if (ratio === "16:9" || ratio === "21:9") return "1792x1024";
  if (ratio === "9:16") return "1024x1792";
  return "1024x1024";
}

function cleanExtra(extra: Record<string, unknown> | undefined) {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(extra || {})) {
    if (key.startsWith("camera_") || key === "image_url" || key === "imageUrl") continue;
    if (value === undefined) continue;
    result[key] = value;
  }
  return result;
}

function aliyunBody(request: GenerationRequest) {
  const extra = cleanExtra(request.extra);
  if (request.kind === "image") {
    const content = request.imageUrl
      ? [{ text: request.prompt }, { image: request.imageUrl }]
      : [{ text: request.prompt }];
    return {
      model: request.model,
      input: { messages: [{ role: "user", content }] },
      parameters: {
        size: aliyunSize(request),
        n: request.count || 1,
        ...(typeof request.seed === "number" ? { seed: request.seed } : {}),
        ...(request.negativePrompt ? { negative_prompt: request.negativePrompt } : {}),
        prompt_extend: extra.prompt_extend ?? true,
        watermark: extra.watermark ?? false,
        ...extra
      }
    };
  }
  const references = request.referenceImages || [];
  const happyWan = isHappyWan(request.model);
  if (request.lastFrameUrl && (!happyWan || !request.imageUrl)) {
    throw new Error("HappyWan 尾帧控制需要同时提供首帧和尾帧");
  }
  if (references.length && (!happyWan || request.imageUrl || request.lastFrameUrl)) {
    throw new Error("多图参考不能与首尾帧控制混用，且需要 HappyWan");
  }
  const media = references.length
    ? references.map(image => ({ type: "reference_image", url: image.url }))
    : [
        ...(request.imageUrl ? [{ type: "first_frame", url: request.imageUrl }] : []),
        ...(request.lastFrameUrl ? [{ type: "last_frame", url: request.lastFrameUrl }] : [])
      ];
  return {
    model: request.model,
    input: {
      prompt: request.prompt,
      ...(request.negativePrompt ? { negative_prompt: request.negativePrompt } : {}),
      ...(media.length ? { media } : {})
    },
    parameters: {
      resolution: String(request.resolution || "720p").toUpperCase(),
      duration: request.duration || 5,
      ...(typeof request.seed === "number" ? { seed: request.seed } : {}),
      watermark: extra.watermark ?? false,
      ...extra,
      prompt_extend: references.length ? false : extra.prompt_extend ?? true,
      ...(happyWan && request.aspectRatio ? { ratio: request.aspectRatio } : {}),
      ...(references.length
        ? { reference_task_type: "reference" }
        : request.lastFrameUrl
          ? { reference_task_type: "auto" }
          : {})
    }
  };
}

function openaiImageBody(request: GenerationRequest) {
  return {
    model: request.model,
    prompt: request.prompt,
    n: request.count || 1,
    size: openaiSize(request),
    response_format: "url",
    ...cleanExtra(request.extra)
  };
}

function volcengineBody(request: GenerationRequest) {
  if (request.kind === "image") {
    return {
      model: request.model,
      prompt: request.prompt,
      size: openaiSize(request),
      response_format: "url",
      ...cleanExtra(request.extra)
    };
  }
  const content: Record<string, unknown>[] = [{ type: "text", text: request.prompt }];
  if (request.imageUrl) {
    content.push({ type: "image_url", image_url: { url: request.imageUrl }, role: "reference_image" });
  }
  return {
    model: request.model,
    content,
    ratio: request.aspectRatio || "16:9",
    duration: request.duration || 5,
    watermark: false,
    ...cleanExtra(request.extra)
  };
}

function zhipuBody(request: GenerationRequest) {
  if (request.kind === "image") {
    return {
      model: request.model,
      prompt: request.prompt,
      size: openaiSize(request),
      ...cleanExtra(request.extra)
    };
  }
  return {
    model: request.model,
    prompt: request.prompt,
    ...(request.imageUrl ? { image_url: request.imageUrl } : {}),
    ...cleanExtra(request.extra)
  };
}

export function buildProviderBody(endpoint: ResolvedEndpoint, request: GenerationRequest, values: PlaceholderMap) {
  const protocol = endpoint.protocol;
  if (
    request.requestBodyOverride !== undefined &&
    request.requestBodyOverride !== null &&
    request.requestBodyOverride !== "" &&
    (typeof request.requestBodyOverride !== "object" || Object.keys(request.requestBodyOverride as object).length > 0)
  ) {
    return parseBody(request.requestBodyOverride, values);
  }
  if (
    endpoint.createBody !== undefined &&
    endpoint.createBody !== null &&
    endpoint.createBody !== "" &&
    (typeof endpoint.createBody !== "object" || Object.keys(endpoint.createBody as object).length > 0)
  ) {
    return parseBody(endpoint.createBody, values);
  }
  if (protocol === "aliyun-dashscope") return JSON.stringify(aliyunBody(request));
  if (protocol === "volcengine-ark") return JSON.stringify(volcengineBody(request));
  if (protocol === "zhipu") return JSON.stringify(zhipuBody(request));
  if (protocol === "openai-compatible" || protocol === "siliconflow") {
    return JSON.stringify(request.kind === "image" ? openaiImageBody(request) : {
      model: request.model,
      prompt: request.prompt,
      duration: request.duration || 5,
      aspect_ratio: request.aspectRatio || "16:9",
      ...cleanExtra(request.extra)
    });
  }
  return JSON.stringify({
    model: request.model,
    prompt: request.prompt,
    ...(request.negativePrompt ? { negative_prompt: request.negativePrompt } : {}),
    ...(request.imageUrl ? { image_url: request.imageUrl } : {}),
    ...(request.duration ? { duration: request.duration } : {}),
    ...(request.aspectRatio ? { aspect_ratio: request.aspectRatio } : {}),
    ...(request.resolution ? { resolution: request.resolution } : {}),
    ...(request.width ? { width: request.width } : {}),
    ...(request.height ? { height: request.height } : {}),
    ...(typeof request.seed === "number" ? { seed: request.seed } : {}),
    ...(request.count ? { count: request.count } : {}),
    ...cleanExtra(request.extra)
  });
}

const IMAGE_RESULT_PATHS = [
  "data.0.url",
  "data[0].url",
  "images.0.url",
  "images[0].url",
  "output.results.0.url",
  "output.results[0].url",
  "output.choices.0.message.content.0.image",
  "result.images.0.url",
  "result.url",
  "url"
];

const VIDEO_RESULT_PATHS = [
  "output.video_url",
  "output.video.url",
  "output.results.0.video_url",
  "output.results[0].video_url",
  "content.video_url",
  "data.video_url",
  "data.output.video_url",
  "data.0.video_url",
  "videos.0.url",
  "video_url",
  "result.video_url",
  "result.url",
  "url"
];

export function resultPathsFor(endpoint: ResolvedEndpoint) {
  const fallbacks = endpoint.kind === "image" ? IMAGE_RESULT_PATHS : VIDEO_RESULT_PATHS;
  return [...new Set([...(endpoint.resultUrlPaths || []), ...fallbacks].filter(Boolean))];
}

function firstAtPaths(value: unknown, paths: string[]) {
  for (const path of paths) {
    const found = getPath(value, path);
    if (found !== undefined && found !== null && found !== "") return found;
  }
  return undefined;
}

function urlsFromValue(value: unknown) {
  if (typeof value === "string") return /^https?:\/\//i.test(value) ? [value] : [];
  if (Array.isArray(value)) {
    return value.flatMap((item) => {
      if (typeof item === "string") return /^https?:\/\//i.test(item) ? [item] : [];
      return collectMediaUrls(item);
    });
  }
  return collectMediaUrls(value);
}

function appendQueryAuth(url: string, endpoint: ResolvedEndpoint, apiKey: string) {
  if (!apiKey || endpoint.authType !== "query") return url;
  const parsed = new URL(url);
  parsed.searchParams.set(endpoint.authQueryParam || "api_key", apiKey);
  return parsed.toString();
}

function buildHeaders(
  endpoint: ResolvedEndpoint,
  apiKey: string,
  values: PlaceholderMap,
  purpose: "create" | "status" = "create"
) {
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...endpoint.headers
  };
  if (purpose === "create") {
    headers["Content-Type"] = "application/json";
  } else {
    for (const key of Object.keys(headers)) {
      const lower = key.toLowerCase();
      if (lower === "x-dashscope-async" || lower === "content-type") delete headers[key];
    }
  }
  if (apiKey && endpoint.authType === "bearer") {
    headers.Authorization = `${endpoint.authPrefix ?? "Bearer "}${apiKey}`;
  }
  if (apiKey && endpoint.authType === "header") {
    headers[endpoint.authHeader || "X-API-Key"] = `${endpoint.authPrefix || ""}${apiKey}`;
  }
  return renderValue(headers, values) as Record<string, string>;
}

function idFromResponse(body: unknown, endpoint: ResolvedEndpoint) {
  const paths = [
    endpoint.idPath,
    "output.task_id",
    "task_id",
    "id",
    "data.task_id",
    "data.id",
    "request_id"
  ].filter(Boolean);
  return String(firstAtPaths(body, paths) ?? "");
}

function statusFromResponse(body: unknown, endpoint: ResolvedEndpoint) {
  const paths = [
    endpoint.statusPath,
    "output.task_status",
    "task_status",
    "status",
    "data.status",
    "data.task_status",
    "task.status"
  ].filter(Boolean);
  return String(firstAtPaths(body, paths) ?? "");
}

function extractUrls(body: unknown, endpoint: ResolvedEndpoint) {
  const configured = firstAtPaths(body, resultPathsFor(endpoint));
  const urls = configured ? urlsFromValue(configured) : collectMediaUrls(body);
  return [...new Set(urls)];
}

export async function generateCustom(
  provider: ProviderRow,
  apiKey: string,
  request: GenerationRequest,
  onProgress?: (message: string) => Promise<void> | void,
  signal?: AbortSignal
): Promise<GenerationResult> {
  const config = provider.config;
  const kind = request.kind ?? "video";
  const resolved = resolveGenerationEndpoint(config, kind, request.model);
  const endpoint: ResolvedEndpoint = request.endpointOverride
    ? {
        ...resolved,
        ...request.endpointOverride,
        headers: {
          ...resolved.headers,
          ...((request.endpointOverride.headers as Record<string, string> | undefined) || {})
        }
      }
    : resolved;

  const media = await resolveMediaInput({
    url: request.imageUrl,
    localPath: request.imageLocalPath,
    protocol: endpoint.protocol,
    model: request.model,
    config,
    apiKey,
    signal
  });
  const lastFrame = request.lastFrameUrl || request.lastFrameLocalPath
    ? await resolveMediaInput({
        url: request.lastFrameUrl,
        localPath: request.lastFrameLocalPath,
        protocol: endpoint.protocol,
        model: request.model,
        config,
        apiKey,
        signal
      })
    : undefined;
  const resolvedRequest = {
    ...request,
    imageUrl: media?.url || request.imageUrl,
    lastFrameUrl: lastFrame?.url || request.lastFrameUrl
  };
  const referenceHeaders: Record<string, string> = {};
  if (request.referenceImages?.length) {
    if (!isHappyWan(request.model) || endpoint.protocol !== "aliyun-dashscope" || request.imageUrl || request.lastFrameUrl ||
        request.requestBodyOverride || endpoint.createBody || endpoint.createMethod.toUpperCase() !== "POST") {
      throw new Error("多图参考需要百炼 HappyWan 标准请求体，请移除首尾帧与请求体覆盖");
    }
    resolvedRequest.referenceImages = [];
    for (const image of request.referenceImages) {
      signal?.throwIfAborted();
      const input = await resolveMediaInput({ ...image, protocol: endpoint.protocol, model: request.model, config, apiKey, signal });
      if (!input) throw new Error("无法读取参考图片，已停止提交");
      Object.assign(referenceHeaders, input.headers);
      resolvedRequest.referenceImages.push({ url: input.url });
    }
  }
  if (request.lastFrameUrl || request.lastFrameLocalPath) {
    if (!isHappyWan(request.model) || endpoint.protocol !== "aliyun-dashscope" || !request.imageUrl ||
        request.referenceImages?.length || request.requestBodyOverride || endpoint.createBody ||
        endpoint.createMethod.toUpperCase() !== "POST") {
      throw new Error("首尾帧控制需要百炼 HappyWan 标准请求体，且不能与多图参考或请求体覆盖混用");
    }
    if (!lastFrame) throw new Error("无法读取静态尾帧，已停止提交");
  }
  const values: PlaceholderMap = {
    apiKey,
    model: resolvedRequest.model,
    prompt: resolvedRequest.prompt,
    negativePrompt: resolvedRequest.negativePrompt ?? "",
    imageUrl: resolvedRequest.imageUrl ?? "",
    lastFrameUrl: resolvedRequest.lastFrameUrl ?? "",
    duration: request.duration ?? "",
    aspectRatio: request.aspectRatio ?? "",
    resolution: request.resolution ?? "",
    seed: request.seed ?? "",
    width: request.width ?? "",
    height: request.height ?? "",
    kind,
    count: request.count ?? 1,
    ...request.extra
  };

  const headers = {
    ...buildHeaders(endpoint, apiKey, values, "create"),
    ...(media?.headers || {}),
    ...(lastFrame?.headers || {}),
    ...referenceHeaders
  };
  const createTarget = appendQueryAuth(String(renderValue(endpoint.createUrl, values)), endpoint, apiKey);
  const createMethod = String(endpoint.createMethod || "POST").toUpperCase();
  const body = ["GET", "HEAD"].includes(createMethod) ? undefined : buildProviderBody(endpoint, resolvedRequest, values);
  await onProgress?.(`Calling ${endpoint.protocol} ${kind} endpoint`);
  const createResponse = await providerFetch(createTarget, {
    method: createMethod,
    headers,
    body,
    signal
  }, kind === "video" && !endpoint.statusUrl ? generationTimeoutMs(endpoint.timeoutSeconds) : undefined);
  const created = await readProviderJson(createResponse);
  const requestId = idFromResponse(created, endpoint);

  if (!endpoint.statusUrl) {
    const urls = extractUrls(created, endpoint);
    if (!urls.length) {
      throw new Error(
        `Provider returned no ${kind} URL. Tried result paths: ${resultPathsFor(endpoint).join(", ")}`
      );
    }
    return {
      urls,
      raw: created,
      requestId: requestId || undefined,
      usage: extractProviderUsage(created, config) ?? undefined
    };
  }

  if (!requestId) {
    const immediateUrls = extractUrls(created, endpoint);
    if (immediateUrls.length) {
      return {
        urls: immediateUrls,
        raw: created,
        usage: extractProviderUsage(created, config) ?? undefined
      };
    }
    throw new Error(`Provider response is missing the task id at "${endpoint.idPath}"`);
  }

  const statusTarget = appendQueryAuth(
    String(renderValue(endpoint.statusUrl, { ...values, id: requestId })),
    endpoint,
    apiKey
  );
  const successValues = (endpoint.successValues || []).map((item) => item.toLowerCase());
  const failureValues = (endpoint.failureValues || []).map((item) => item.toLowerCase());
  const poller = createGenerationPoller({
    kind, signal, onProgress, createResponse,
    timeoutSeconds: endpoint.timeoutSeconds,
    pollIntervalSeconds: endpoint.pollIntervalSeconds
  });
  let lastStatus = "";
  if (createResponse.headers.has("retry-after")) await poller.wait(lastStatus);

  while (true) {
    const state = await poller.read(statusTarget, {
      method: String(endpoint.statusMethod || "GET").toUpperCase(),
      headers: buildHeaders(endpoint, apiKey, { ...values, id: requestId }, "status")
    });
    const status = statusFromResponse(state, endpoint);
    const normalized = status.toLowerCase();
    if (status !== lastStatus) {
      lastStatus = status;
      await onProgress?.(`${endpoint.protocol} task ${status || "unknown"}`);
    }
    if (failureValues.includes(normalized)) {
      throw new Error(`Provider generation failed: ${JSON.stringify(state).slice(0, 1200)}`);
    }
    if (successValues.includes(normalized) || (!normalized && extractUrls(state, endpoint).length)) {
      let final = state;
      if (endpoint.resultUrl) {
        const resultTarget = appendQueryAuth(
          String(renderValue(endpoint.resultUrl, { ...values, id: requestId })),
          endpoint,
          apiKey
        );
        final = await poller.read(resultTarget, {
          headers: buildHeaders(endpoint, apiKey, { ...values, id: requestId }, "status")
        }, "result");
      }
      const urls = extractUrls(final, endpoint);
      if (!urls.length) {
        throw new Error(`Provider completed without a downloadable ${kind} URL`);
      }
      return {
        urls,
        raw: final,
        requestId,
        usage: extractProviderUsage(final, config) ?? undefined
      };
    }
    await poller.wait(status);
  }
}
