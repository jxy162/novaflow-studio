import type { ProviderKind } from "../types";
import { inferProviderModelMode } from "./capabilities";

const PLACEHOLDER_HOST = "api.example.com";

export const PROVIDER_PROTOCOLS = [
  "auto",
  "generic-http",
  "openai-compatible",
  "aliyun-dashscope",
  "volcengine-ark",
  "zhipu",
  "minimax",
  "siliconflow"
] as const;

export type ProviderProtocol = (typeof PROVIDER_PROTOCOLS)[number];
export type MediaKind = "image" | "video";

export type ResolvedEndpoint = {
  protocol: string;
  kind: MediaKind;
  model: string;
  createUrl: string;
  createMethod: string;
  createBody?: unknown;
  statusUrl?: string;
  statusMethod: string;
  resultUrl?: string;
  idPath: string;
  statusPath: string;
  successValues: string[];
  failureValues: string[];
  resultUrlPaths: string[];
  headers: Record<string, string>;
  authType: string;
  authHeader: string;
  authPrefix: string;
  authQueryParam: string;
  pollIntervalSeconds: number;
  timeoutSeconds: number;
};

type EndpointPatch = Partial<Omit<ResolvedEndpoint, "kind" | "protocol" | "model">>;

function normalizeMediaInput(config: Record<string, unknown>, protocol: ProviderProtocol) {
  const current = object(config.mediaInput);
  const legacy = object(config.mediaUpload);
  const merged = { ...legacy, ...current };
  if (!text(merged.mode)) merged.mode = "auto";
  if (!text(merged.strategy)) merged.strategy = "auto";
  if (merged.maxInlineMb === undefined) merged.maxInlineMb = 20;
  if (merged.publicBaseUrl === undefined) merged.publicBaseUrl = "";
  if (merged.uploadPolicyUrl === undefined) merged.uploadPolicyUrl = "";
  if (protocol === "aliyun-dashscope" && merged.autoBase64 === undefined) {
    merged.autoBase64 = true;
  }
  config.mediaInput = merged;
}

function normalizeModelEntries(config: Record<string, unknown>) {
  if (!Array.isArray(config.models)) return;
  config.models = config.models.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return item;
    const model = { ...(item as Record<string, unknown>) };
    const id = text(model.id);
    if (!id) return model;
    const inferred = inferProviderModelMode(
      id,
      text(model.name),
      text(model.description),
      "custom",
      "unknown"
    );
    const current = text(model.mode);
    if (!current || (current === "both" && ["image-both", "text", "audio"].includes(inferred))) {
      model.mode = inferred;
    }
    return model;
  });
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function httpUrl(value: string) {
  try {
    const parsed = new URL(value);
    return ["http:", "https:"].includes(parsed.protocol) ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function isPlaceholder(value: string) {
  return value.includes(PLACEHOLDER_HOST);
}

function isBadLegacyUrl(value: string) {
  if (!value) return false;
  return (
    isPlaceholder(value) ||
    /\/compatible-mode\/v\d+\/v\d+\//i.test(value) ||
    /\/compatible-mode\/v\d+\/(video|images)\//i.test(value)
  );
}

function stripSlash(value: string) {
  return value.replace(/\/+$/, "");
}

function joinUrl(base: string, path: string) {
  const cleanBase = stripSlash(base);
  const cleanPath = path.replace(/^\/+/, "");
  return cleanBase ? `${cleanBase}/${cleanPath}` : cleanPath;
}

function endpointUrl(value: unknown) {
  const url = text(value);
  if (!url || isBadLegacyUrl(url)) return "";
  return url;
}

export function inferProviderProtocol(baseUrl: string | null | undefined, config: Record<string, unknown> = {}): ProviderProtocol {
  const explicit = text(config.protocol || config.providerProtocol).toLowerCase();
  if (explicit && explicit !== "auto") {
    if (PROVIDER_PROTOCOLS.includes(explicit as ProviderProtocol)) return explicit as ProviderProtocol;
    if (explicit === "aliyun" || explicit === "dashscope" || explicit === "aliyun-maas") return "aliyun-dashscope";
    if (explicit === "openai" || explicit === "openai-images") return "openai-compatible";
    if (explicit === "volcengine" || explicit === "ark") return "volcengine-ark";
    return "generic-http";
  }
  const base = text(baseUrl);
  if (!base) return "generic-http";
  let host = "";
  let pathname = "";
  try {
    const parsed = new URL(base);
    host = parsed.hostname.toLowerCase();
    pathname = parsed.pathname.toLowerCase();
  } catch {
    return "generic-http";
  }
  if (host.includes("maas.aliyuncs.com") || host.includes("dashscope.aliyuncs.com")) return "aliyun-dashscope";
  if (host.includes("ark.cn-beijing.volces.com") || host.includes("volces.com") && pathname.includes("/api/v3")) return "volcengine-ark";
  if (host.includes("open.bigmodel.cn")) return "zhipu";
  if (host.includes("minimax")) return "minimax";
  if (host.includes("siliconflow")) return "siliconflow";
  if (host.includes("openai.com")) return "openai-compatible";
  if (pathname.includes("/compatible-mode/")) return "openai-compatible";
  if (/\/v\d+(\/|$)/i.test(pathname)) return "openai-compatible";
  return "generic-http";
}

function compatibleModelsUrl(base: string, protocol: ProviderProtocol) {
  const clean = stripSlash(base);
  if (!clean) return "";
  try {
    const parsed = new URL(clean);
    if (protocol === "aliyun-dashscope") {
      const origin = parsed.origin;
      if (parsed.pathname.toLowerCase().includes("/compatible-mode/")) return `${clean}/models`;
      return `${origin}/compatible-mode/v1/models`;
    }
    if (protocol === "volcengine-ark") {
      const apiBase = clean.endsWith("/api/v3") ? clean : `${parsed.origin}/api/v3`;
      return `${apiBase}/models`;
    }
    if (protocol === "zhipu") {
      const apiBase = clean.endsWith("/api/paas/v4") ? clean : `${parsed.origin}/api/paas/v4`;
      return `${apiBase}/models`;
    }
  } catch {
    return "";
  }
  if (/\/v\d+$/i.test(clean)) return `${clean}/models`;
  return `${clean}/v1/models`;
}

function apiBaseFor(protocol: ProviderProtocol, base: string) {
  const clean = stripSlash(base);
  if (!clean) return "";
  try {
    const parsed = new URL(clean);
    if (protocol === "volcengine-ark") return clean.endsWith("/api/v3") ? clean : `${parsed.origin}/api/v3`;
    if (protocol === "zhipu") return clean.endsWith("/api/paas/v4") ? clean : `${parsed.origin}/api/paas/v4`;
    if (protocol === "aliyun-dashscope") return parsed.origin;
  } catch {
    return clean;
  }
  if (/\/v\d+$/i.test(clean)) return clean;
  return `${clean}/v1`;
}

function aliyunImagePath(model: string) {
  const id = model.toLowerCase();
  if (/wan2\.[67]|qwen-image|wanx2\.[6-9]|image-generation/.test(id)) {
    return "/api/v1/services/aigc/image-generation/generation";
  }
  if (/wanx|wan2\.[0-5]|text2image/.test(id)) {
    return "/api/v1/services/aigc/text2image/image-synthesis";
  }
  return "/api/v1/services/aigc/image-generation/generation";
}

function defaultHeaders(protocol: ProviderProtocol): Record<string, string> {
  if (protocol === "aliyun-dashscope") return { "X-DashScope-Async": "enable" };
  return {};
}

function protocolDefaults(
  protocol: ProviderProtocol,
  base: string,
  kind: MediaKind,
  model: string
): EndpointPatch {
  const defaults: EndpointPatch = {
    createMethod: "POST",
    statusMethod: "GET",
    idPath: "id",
    statusPath: "status",
    successValues: ["succeeded", "completed", "success", "done"],
    failureValues: ["failed", "error", "cancelled", "canceled"],
    resultUrlPaths: [],
    headers: defaultHeaders(protocol),
    authType: "bearer",
    authHeader: "Authorization",
    authPrefix: "Bearer ",
    authQueryParam: "api_key",
    pollIntervalSeconds: 3,
    timeoutSeconds: 1800
  };
  if (!base) return defaults;

  if (protocol === "aliyun-dashscope") {
    let origin = base;
    try {
      origin = new URL(base).origin;
    } catch {}
    defaults.createUrl =
      kind === "image"
        ? origin + aliyunImagePath(model)
        : origin + "/api/v1/services/aigc/video-generation/video-synthesis";
    defaults.statusUrl = origin + "/api/v1/tasks/{{id}}";
    defaults.idPath = "output.task_id";
    defaults.statusPath = "output.task_status";
    defaults.successValues = ["SUCCEEDED"];
    defaults.failureValues = ["FAILED", "CANCELED", "CANCELLED", "UNKNOWN"];
    defaults.resultUrlPaths =
      kind === "image"
        ? ["output.results.0.url", "output.choices.0.message.content.0.image", "output.results[0].url"]
        : ["output.video_url", "output.results.0.video_url", "output.video.url"];
    return defaults;
  }

  if (protocol === "volcengine-ark") {
    const apiBase = apiBaseFor(protocol, base);
    defaults.createUrl =
      kind === "image" ? `${apiBase}/images/generations` : `${apiBase}/contents/generations/tasks`;
    defaults.statusUrl = kind === "video" ? `${apiBase}/contents/generations/tasks/{{id}}` : undefined;
    defaults.idPath = kind === "video" ? "id" : "data.0.url";
    defaults.statusPath = "status";
    defaults.successValues = ["succeeded", "success"];
    defaults.failureValues = ["failed", "expired", "cancelled", "canceled"];
    defaults.resultUrlPaths =
      kind === "image"
        ? ["data.0.url", "data[0].url", "url"]
        : ["content.video_url", "video_url", "output.video_url"];
    return defaults;
  }

  if (protocol === "zhipu") {
    const apiBase = apiBaseFor(protocol, base);
    defaults.createUrl = kind === "image" ? `${apiBase}/images/generations` : `${apiBase}/videos/generations`;
    defaults.statusUrl = kind === "video" ? `${apiBase}/async-result/{{id}}` : undefined;
    defaults.idPath = "id";
    defaults.statusPath = "task_status";
    defaults.successValues = ["SUCCESS", "succeeded"];
    defaults.failureValues = ["FAIL", "failed", "CANCELED"];
    defaults.resultUrlPaths = kind === "image" ? ["data.0.url", "data[0].url"] : ["video_result.0.url", "video_result[0].url", "url"];
    return defaults;
  }

  if (protocol === "openai-compatible" || protocol === "siliconflow") {
    const apiBase = apiBaseFor("openai-compatible", base);
    if (kind === "image") {
      defaults.createUrl = `${apiBase}/images/generations`;
      defaults.idPath = "id";
      defaults.resultUrlPaths = ["data.0.url", "data[0].url", "url"];
    } else if (/sora/i.test(model)) {
      defaults.createUrl = `${apiBase}/videos`;
      defaults.statusUrl = `${apiBase}/videos/{{id}}`;
      defaults.idPath = "id";
      defaults.statusPath = "status";
      defaults.resultUrlPaths = ["url", "video_url", "output.url"];
    }
    return defaults;
  }

  if (protocol === "minimax") {
    const apiBase = apiBaseFor("openai-compatible", base);
    defaults.createUrl = kind === "video" ? `${apiBase}/video_generation` : undefined;
    defaults.statusUrl = kind === "video" ? `${apiBase}/query/video_generation?task_id={{id}}` : undefined;
    defaults.idPath = "task_id";
    defaults.statusPath = "task.status";
    defaults.resultUrlPaths = ["file_id", "task.file_id"];
    return defaults;
  }

  return defaults;
}

function readFlatEndpoint(config: Record<string, unknown>, kind: MediaKind): EndpointPatch {
  const prefix = kind === "image" ? "image" : "video";
  const shared = {
    createUrl: endpointUrl(config.createUrl),
    createMethod: text(config.createMethod),
    statusUrl: endpointUrl(config.statusUrl),
    statusMethod: text(config.statusMethod),
    resultUrl: endpointUrl(config.resultUrl),
    idPath: text(config.idPath),
    statusPath: text(config.statusPath),
    successValues: Array.isArray(config.successValues) ? config.successValues.map(String) : undefined,
    failureValues: Array.isArray(config.failureValues) ? config.failureValues.map(String) : undefined,
    resultUrlPaths: Array.isArray(config.resultUrlPaths) ? config.resultUrlPaths.map(String) : undefined,
    headers: object(config.headers) as Record<string, string>,
    authType: text(config.authType),
    authHeader: text(config.authHeader),
    authPrefix: typeof config.authPrefix === "string" ? config.authPrefix : undefined,
    authQueryParam: text(config.authQueryParam),
    pollIntervalSeconds: Number(config.pollIntervalSeconds) || undefined,
    timeoutSeconds: Number(config.timeoutSeconds) || undefined
  };
  const specific = {
    createUrl: endpointUrl(config[`${prefix}CreateUrl`]),
    createMethod: text(config[`${prefix}CreateMethod`]),
    createBody: config[`${prefix}CreateBody`] ?? config[`${prefix}Body`],
    statusUrl: endpointUrl(config[`${prefix}StatusUrl`]),
    statusMethod: text(config[`${prefix}StatusMethod`]),
    resultUrl: endpointUrl(config[`${prefix}ResultUrl`]),
    idPath: text(config[`${prefix}IdPath`]),
    statusPath: text(config[`${prefix}StatusPath`]),
    successValues: Array.isArray(config[`${prefix}SuccessValues`]) ? (config[`${prefix}SuccessValues`] as unknown[]).map(String) : undefined,
    failureValues: Array.isArray(config[`${prefix}FailureValues`]) ? (config[`${prefix}FailureValues`] as unknown[]).map(String) : undefined,
    resultUrlPaths: Array.isArray(config[`${prefix}ResultUrlPaths`])
      ? (config[`${prefix}ResultUrlPaths`] as unknown[]).map(String)
      : typeof config[`${prefix}ResultUrlPath`] === "string"
        ? [String(config[`${prefix}ResultUrlPath`])]
        : typeof config.resultUrlPath === "string"
          ? [String(config.resultUrlPath)]
          : undefined,
    headers: object(config[`${prefix}Headers`]) as Record<string, string>
  };
  return compactPatch({ ...shared, ...specific });
}

function compactPatch(patch: EndpointPatch): EndpointPatch {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value) && value.length === 0) continue;
    if (typeof value === "object" && !Array.isArray(value) && Object.keys(value as object).length === 0) continue;
    result[key] = value;
  }
  return result as EndpointPatch;
}

function mergeEndpoint(base: ResolvedEndpoint, patch: EndpointPatch | undefined): ResolvedEndpoint {
  if (!patch) return base;
  const merged: ResolvedEndpoint = {
    ...base,
    ...patch,
    headers: { ...base.headers, ...(patch.headers || {}) }
  };
  if (patch.successValues?.length) {
    merged.successValues = [...new Set([...base.successValues, ...patch.successValues])];
  }
  if (patch.failureValues?.length) {
    merged.failureValues = [...new Set([...base.failureValues, ...patch.failureValues])];
  }
  if (patch.resultUrlPaths?.length) {
    merged.resultUrlPaths = [...new Set([...base.resultUrlPaths, ...patch.resultUrlPaths])];
  }
  return merged;
}

function modelOverrides(config: Record<string, unknown>, model: string): Record<string, unknown>[] {
  const overrides = object(config.modelOverrides);
  const list: Record<string, unknown>[] = [];
  if (object(overrides["*"])) list.push(object(overrides["*"]));
  if (model && object(overrides[model])) list.push(object(overrides[model]));
  return list;
}

export function resolveGenerationEndpoint(
  config: Record<string, unknown>,
  kind: MediaKind,
  model: string
): ResolvedEndpoint {
  const baseUrl = text(config.apiBaseUrl) || text(config.baseUrl) || text(config.createUrl);
  const protocol = inferProviderProtocol(baseUrl, config);
  let endpoint: ResolvedEndpoint = {
    protocol,
    kind,
    model,
    createUrl: "",
    createMethod: "POST",
    statusMethod: "GET",
    idPath: "id",
    statusPath: "status",
    successValues: ["succeeded", "completed", "success", "done"],
    failureValues: ["failed", "error", "cancelled", "canceled"],
    resultUrlPaths: [],
    headers: {},
    authType: "bearer",
    authHeader: "Authorization",
    authPrefix: "Bearer ",
    authQueryParam: "api_key",
    pollIntervalSeconds: 3,
    timeoutSeconds: 1800,
    ...protocolDefaults(protocol, baseUrl, kind, model)
  };

  endpoint = mergeEndpoint(endpoint, readFlatEndpoint(config, kind));
  endpoint = mergeEndpoint(endpoint, object(config[kind]) as EndpointPatch);
  endpoint = mergeEndpoint(endpoint, object(object(config.endpoints)[kind]) as EndpointPatch);
  for (const override of modelOverrides(config, model)) {
    endpoint = mergeEndpoint(endpoint, override as EndpointPatch);
  }
  if (!endpoint.createBody && config.createBody && (protocol === "generic-http" || protocol === "minimax")) {
    endpoint.createBody = config.createBody;
  }

  const auth = object(config.auth);
  if (auth.type) endpoint.authType = String(auth.type);
  if (auth.header) endpoint.authHeader = String(auth.header);
  if (typeof auth.prefix === "string") endpoint.authPrefix = auth.prefix;
  if (auth.queryParam) endpoint.authQueryParam = String(auth.queryParam);

  endpoint.createUrl = endpointUrl(endpoint.createUrl);
  endpoint.statusUrl = endpointUrl(endpoint.statusUrl) || undefined;
  endpoint.resultUrl = endpointUrl(endpoint.resultUrl) || undefined;

  if (!endpoint.createUrl) {
    throw new Error(
      `Provider protocol "${protocol}" has no ${kind} generation endpoint. Fill the provider's ${kind}.createUrl or set a Base URL / protocol that can derive it.`
    );
  }
  if (!httpUrl(endpoint.createUrl.replace(/\{\{\s*id\s*\}\}/g, "task-id"))) {
    throw new Error(`The ${kind} generation endpoint must be a complete http(s) URL`);
  }
  if (endpoint.statusUrl && !httpUrl(endpoint.statusUrl.replace(/\{\{\s*id\s*\}\}/g, "task-id"))) {
    throw new Error(`The ${kind} status endpoint must be a complete http(s) URL`);
  }
  return endpoint;
}

export function prepareProviderConfig(
  kind: ProviderKind,
  baseUrl: string | null | undefined,
  input: Record<string, unknown>
): {
  config: Record<string, unknown>;
  error?: string;
  warnings?: string[];
  protocol?: string;
  endpointErrors?: Partial<Record<MediaKind, string>>;
} {
  const config = { ...input };
  normalizeModelEntries(config);
  if (kind !== "custom") {
    config.protocol = text(config.protocol) || kind;
    return { config, protocol: String(config.protocol) };
  }

  const base = stripSlash(text(baseUrl));
  const protocol = inferProviderProtocol(base, config);
  config.protocol = protocol;
  config.apiBaseUrl = text(config.apiBaseUrl) || base;
  normalizeMediaInput(config, protocol);
  const warnings: string[] = [];

  for (const key of ["createUrl", "statusUrl", "resultUrl"]) {
    if (isBadLegacyUrl(text(config[key]))) {
      warnings.push(`Removed legacy placeholder ${key} and replaced it with protocol defaults.`);
      delete config[key];
    }
  }
  for (const prefix of ["image", "video"]) {
    for (const suffix of ["CreateUrl", "StatusUrl", "ResultUrl"]) {
      const key = `${prefix}${suffix}`;
      if (isBadLegacyUrl(text(config[key]))) {
        warnings.push(`Removed legacy placeholder ${key}.`);
        delete config[key];
      }
    }
  }
  for (const key of ["image", "video", "endpoints"]) {
    if (object(config[key]) && Object.keys(object(config[key])).length === 0) delete config[key];
  }

  if (protocol !== "generic-http" && protocol !== "minimax" && config.createBody) {
    delete config.createBody;
    warnings.push("Removed legacy shared createBody; use image.createBody / video.createBody for protocol-specific bodies.");
  }

  if (protocol === "aliyun-dashscope") {
    if (!text(config.modelsUrl) || isBadLegacyUrl(text(config.modelsUrl))) {
      config.modelsUrl = compatibleModelsUrl(text(config.apiBaseUrl), protocol);
    }
    if (!text(config.authType) || text(config.authHeader) === "X-API-Key") {
      config.authType = "bearer";
      config.authHeader = "Authorization";
      config.authPrefix = "Bearer ";
    }
    if (text(config.idPath) === "data.task_id" || text(config.idPath) === "data.taskId") delete config.idPath;
    if (text(config.statusPath) === "data.status") delete config.statusPath;
    if (["data.output.video_url", "data.output.video.url", "data.status"].includes(text(config.resultUrlPath))) {
      delete config.resultUrlPath;
    }
    if (["data.task_id", "data.status"].includes(text(config.imageIdPath))) delete config.imageIdPath;
    if (["data.task_id", "data.status"].includes(text(config.videoIdPath))) delete config.videoIdPath;
  } else if (protocol === "openai-compatible" || protocol === "siliconflow" || protocol === "volcengine-ark" || protocol === "zhipu") {
    if (!text(config.modelsUrl) || isBadLegacyUrl(text(config.modelsUrl))) {
      config.modelsUrl = compatibleModelsUrl(text(config.apiBaseUrl), protocol);
    }
    if (!text(config.authType)) {
      config.authType = "bearer";
      config.authHeader = "Authorization";
      config.authPrefix = "Bearer ";
    }
  }

  const endpointErrors: Partial<Record<MediaKind, string>> = {};
  for (const mediaKind of ["image", "video"] as const) {
    try {
      resolveGenerationEndpoint(config, mediaKind, "");
    } catch (error) {
      endpointErrors[mediaKind] = error instanceof Error ? error.message : String(error);
    }
  }

  if (!text(config.apiBaseUrl) && !endpointErrors.image && !endpointErrors.video) {
    return { config, protocol, warnings, endpointErrors };
  }
  if (!text(config.apiBaseUrl) && endpointErrors.image && endpointErrors.video) {
    return {
      config,
      protocol,
      warnings,
      endpointErrors,
      error: "Custom HTTP provider needs a Base URL or at least one image/video generation endpoint."
    };
  }

  for (const key of ["imageCreateUrl", "imageStatusUrl", "imageResultUrl", "videoCreateUrl", "videoStatusUrl", "videoResultUrl"]) {
    const value = text(config[key]);
    if (value && !httpUrl(value.replace(/\{\{\s*id\s*\}\}/g, "task-id"))) {
      return { config, protocol, warnings, endpointErrors, error: `${key} must be a complete http(s) URL` };
    }
  }

  return { config, protocol, warnings, endpointErrors };
}

export function endpointSummary(config: Record<string, unknown>, model = "") {
  const result: Partial<Record<MediaKind, ResolvedEndpoint | { error: string }>> = {};
  for (const kind of ["image", "video"] as const) {
    try {
      result[kind] = resolveGenerationEndpoint(config, kind, model);
    } catch (error) {
      result[kind] = { error: error instanceof Error ? error.message : String(error) };
    }
  }
  return result;
}
