import { randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import { lookup } from "mime-types";
import { providerFetch, readProviderJson } from "./http";

type UploadPolicy = {
  policy: string;
  signature: string;
  upload_dir: string;
  upload_host: string;
  oss_access_key_id: string;
  x_oss_object_acl: string;
  x_oss_forbid_overwrite: string;
  max_file_size_mb?: number;
};

type CachedUpload = { url: string; expiresAt: number };

const uploadCache = new Map<string, CachedUpload>();

export type MediaInputMode = "auto" | "passthrough" | "base64" | "dashscope-upload" | "public-url";

export type MediaInputConfig = {
  mode: MediaInputMode;
  publicBaseUrl: string;
  uploadPolicyUrl: string;
  maxInlineMb: number;
};

export type ResolvedMediaInput = {
  url: string;
  mode: Exclude<MediaInputMode, "auto">;
  headers: Record<string, string>;
};

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function numberValue(value: unknown, fallback: number) {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

export function mediaInputConfig(config: Record<string, unknown>): MediaInputConfig {
  const input = { ...object(config.mediaUpload), ...object(config.mediaInput) };
  const rawMode = text(input.mode || input.strategy || "auto").toLowerCase();
  const mode: MediaInputMode =
    rawMode === "upload" || rawMode === "dashscope-upload" || rawMode === "dashscope-temp-upload"
      ? "dashscope-upload"
      : rawMode === "public" || rawMode === "public-url" || rawMode === "url"
        ? "public-url"
        : rawMode === "base64" || rawMode === "inline" || rawMode === "data-url"
          ? "base64"
          : rawMode === "passthrough" || rawMode === "off" || rawMode === "disabled"
            ? "passthrough"
            : "auto";
  return {
    mode,
    publicBaseUrl: text(input.publicBaseUrl || input.publicUrl || config.publicBaseUrl),
    uploadPolicyUrl: text(input.policyUrl || input.uploadPolicyUrl),
    maxInlineMb: numberValue(input.maxInlineMb || input.maxInlineSizeMb, 20)
  };
}

export function isLocalMediaUrl(value: string | undefined) {
  if (!value) return false;
  if (value.startsWith("data:") || value.startsWith("oss://")) return false;
  try {
    const url = new URL(value);
    if (url.protocol === "file:") return true;
    return ["127.0.0.1", "localhost", "::1", "[::1]", "0.0.0.0"].includes(url.hostname.toLowerCase());
  } catch {
    return value.startsWith("file:") || value.startsWith("./") || value.startsWith("../") || value.startsWith("/");
  }
}

function pathnameFromLocalValue(value: string) {
  try {
    const url = new URL(value);
    return `${url.pathname}${url.search}`;
  } catch {
    return value;
  }
}

function defaultPolicyUrl(protocol: string, config: Record<string, unknown>) {
  const configured = text(object(config.mediaInput).policyUrl || object(config.mediaUpload).policyUrl);
  if (configured) return configured;
  const base = text(config.apiBaseUrl) || text(config.baseUrl);
  if (!base) return "https://dashscope.aliyuncs.com/api/v1/uploads";
  try {
    const host = new URL(base).hostname.toLowerCase();
    if (host.includes("token-plan")) return "";
    if (host === "maas.qianwenaiapi.com" || host.endsWith(".qianwenaiapi.com")) {
      return "https://maas.qianwenaiapi.com/api/v1/uploads";
    }
    if (host.includes("dashscope-intl")) return "https://dashscope-intl.aliyuncs.com/api/v1/uploads";
  } catch {}
  if (protocol === "aliyun-dashscope") return "https://dashscope.aliyuncs.com/api/v1/uploads";
  return "";
}

function mimeForPath(localPath: string) {
  return lookup(localPath) || "application/octet-stream";
}

async function localFile(localPath: string, maxInlineMb: number) {
  const fileInfo = await stat(localPath).catch(() => undefined);
  if (!fileInfo?.isFile()) throw new Error(`Local media file does not exist: ${localPath}`);
  if (fileInfo.size > maxInlineMb * 1024 * 1024) {
    throw new Error(
      `Local media is ${(fileInfo.size / 1024 / 1024).toFixed(1)} MB, above mediaInput.maxInlineMb (${maxInlineMb} MB). ` +
        `Increase mediaInput.maxInlineMb or configure mediaInput.mode="dashscope-upload"/"public-url".`
    );
  }
  return { fileInfo, bytes: await readFile(localPath) };
}

function publicUrlFor(localUrl: string, publicBaseUrl: string) {
  const base = publicBaseUrl.replace(/\/+$/, "");
  const path = pathnameFromLocalValue(localUrl);
  if (!base) throw new Error("mediaInput.publicBaseUrl is empty");
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

export async function uploadDashScopeMedia(input: {
  apiKey: string;
  model: string;
  localPath: string;
  baseUrl?: string;
  policyUrl?: string;
  signal?: AbortSignal;
}): Promise<{ url: string; expiresAt: number }> {
  const fileInfo = await stat(input.localPath);
  if (!fileInfo.isFile()) throw new Error("Local media path is not a file");
  const cacheKey = `${input.model}|${input.localPath}|${fileInfo.size}|${fileInfo.mtimeMs}`;
  const cached = uploadCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached;

  const policyUrl = input.policyUrl || defaultPolicyUrl("aliyun-dashscope", { apiBaseUrl: input.baseUrl });
  if (!policyUrl) {
    throw new Error(
      "This provider does not expose a DashScope temporary-upload policy endpoint. Use mediaInput.mode=\"base64\" (recommended for wan3.0-video) or configure mediaInput.uploadPolicyUrl."
    );
  }
  const policyEndpoint = new URL(policyUrl);
  policyEndpoint.searchParams.set("action", "getPolicy");
  policyEndpoint.searchParams.set("model", input.model);

  const policyResponse = await providerFetch(
    policyEndpoint.toString(),
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        "Content-Type": "application/json"
      },
      signal: input.signal
    },
    60_000
  );
  const policyBody = (await readProviderJson(policyResponse)) as { data?: UploadPolicy };
  const policy = policyBody?.data;
  if (!policy?.upload_host || !policy.upload_dir || !policy.policy || !policy.signature) {
    throw new Error("DashScope upload policy response is incomplete");
  }
  if (policy.max_file_size_mb && fileInfo.size > policy.max_file_size_mb * 1024 * 1024) {
    throw new Error(`Local media exceeds DashScope upload limit (${policy.max_file_size_mb} MB)`);
  }

  const fileName = `${Date.now()}-${randomUUID().slice(0, 8)}-${basename(input.localPath)}`;
  const key = `${policy.upload_dir}/${fileName}`;
  const bytes = await readFile(input.localPath);
  const form = new FormData();
  form.append("OSSAccessKeyId", policy.oss_access_key_id);
  form.append("Signature", policy.signature);
  form.append("policy", policy.policy);
  form.append("x-oss-object-acl", policy.x_oss_object_acl);
  form.append("x-oss-forbid-overwrite", policy.x_oss_forbid_overwrite);
  form.append("key", key);
  form.append("success_action_status", "200");
  form.append("file", new Blob([bytes], { type: mimeForPath(input.localPath) }), fileName);

  const uploadResponse = await providerFetch(
    policy.upload_host,
    { method: "POST", body: form, signal: input.signal },
    5 * 60_000
  );
  if (!uploadResponse.ok) {
    const textValue = await uploadResponse.text().catch(() => "");
    throw new Error(`DashScope media upload failed: HTTP ${uploadResponse.status} ${textValue.slice(0, 500)}`);
  }

  const value = { url: `oss://${key}`, expiresAt: Date.now() + 47 * 60 * 60 * 1000 };
  uploadCache.set(cacheKey, value);
  return value;
}

export async function resolveMediaInput(input: {
  url?: string;
  localPath?: string;
  protocol: string;
  model: string;
  config: Record<string, unknown>;
  apiKey: string;
  signal?: AbortSignal;
}): Promise<ResolvedMediaInput | undefined> {
  const url = input.url?.trim();
  if (!url) return undefined;
  if (!isLocalMediaUrl(url)) {
    return { url, mode: "passthrough", headers: {} };
  }
  const settings = mediaInputConfig(input.config);
  const rawSettings = object(input.config.mediaInput);
  const localPath = input.localPath?.trim();

  if (settings.mode === "passthrough") {
    return { url, mode: "passthrough", headers: {} };
  }

  if (settings.mode === "public-url" || (settings.mode === "auto" && settings.publicBaseUrl)) {
    return { url: publicUrlFor(url, settings.publicBaseUrl), mode: "public-url", headers: {} };
  }

  if (settings.mode === "dashscope-upload") {
    if (!localPath) {
      throw new Error(
        "Cannot upload local media: the generation node only has a local public URL. Re-select the asset or pass imageLocalPath."
      );
    }
    const uploaded = await uploadDashScopeMedia({
      apiKey: input.apiKey,
      model: input.model,
      localPath,
      baseUrl: text(input.config.apiBaseUrl) || text(input.config.baseUrl),
      policyUrl: settings.uploadPolicyUrl || defaultPolicyUrl(input.protocol, input.config),
      signal: input.signal
    });
    return { url: uploaded.url, mode: "dashscope-upload", headers: { "X-DashScope-OssResourceResolve": "enable" } };
  }

  if (settings.mode === "auto" && input.protocol === "aliyun-dashscope" && rawSettings.autoBase64 !== false) {
    if (!localPath) {
      throw new Error(
        "Cannot inline local media: the generation node only has a local public URL. Re-select the asset so the worker can read the original file."
      );
    }
    const file = await localFile(localPath, settings.maxInlineMb);
    const mime = mimeForPath(localPath);
    return {
      url: `data:${mime};base64,${file.bytes.toString("base64")}`,
      mode: "base64",
      headers: {}
    };
  }

  if (settings.mode === "auto") {
    throw new Error(
      `The selected provider (${input.protocol}) cannot read ${url}. ` +
        `Configure mediaInput.mode="base64" if the provider supports inline data, ` +
        `or set mediaInput.publicBaseUrl / mediaInput.mode="public-url" so the worker exposes a public asset URL.`
    );
  }

  if (!localPath) {
    throw new Error("Cannot inline local media: the generation node only has a local public URL.");
  }
  const file = await localFile(localPath, settings.maxInlineMb);
  return {
    url: `data:${mimeForPath(localPath)};base64,${file.bytes.toString("base64")}`,
    mode: "base64",
    headers: {}
  };
}
