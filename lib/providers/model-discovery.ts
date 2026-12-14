import { decryptSecret } from "../crypto";
import { query } from "../db";
import { providerFetch, readProviderJson, getPath } from "./http";
import { HttpError } from "../http";
import type { ProviderKind, ProviderModel } from "../types";
import { inferProviderModelMode } from "./capabilities";
import { prepareProviderConfig } from "./config";

type DiscoveryConfig = Record<string, unknown>;

function interpolate(value: string, apiKey: string) {
  return value.replace(/\{\{\s*apiKey\s*\}\}/g, apiKey);
}

function buildHeaders(kind: ProviderKind, apiKey: string, config: DiscoveryConfig) {
  const headers: Record<string, string> = { Accept: "application/json" };
  const extra = (config.modelsHeaders || config.headers) as Record<string, string> | undefined;
  if (extra && typeof extra === "object") {
    for (const [key, value] of Object.entries(extra)) {
      if (typeof value === "string" && !["content-type"].includes(key.toLowerCase())) {
        headers[key] = interpolate(value, apiKey);
      }
    }
  }
  if (kind === "fal") headers.Authorization = `Key ${apiKey}`;
  if (kind === "replicate") headers.Authorization = `Bearer ${apiKey}`;
  if (kind === "runway") {
    headers.Authorization = `Bearer ${apiKey}`;
    headers["X-Runway-Version"] = String(config.apiVersion || "2024-11-06");
  }
  if (kind === "custom") {
    const authType = String(config.modelsAuthType || config.authType || "bearer");
    if (authType === "bearer") headers.Authorization = `Bearer ${apiKey}`;
    if (authType === "header") {
      headers[String(config.modelsAuthHeader || config.authHeader || "X-API-Key")] =
        `${String(config.modelsAuthPrefix || config.authPrefix || "")}${apiKey}`;
    }
  }
  return headers;
}

function modelsUrl(kind: ProviderKind, baseUrl: string, config: DiscoveryConfig, apiKey: string) {
  const rawOverride = typeof config.modelsUrl === "string" ? config.modelsUrl.trim() : "";
  const normalizedBase = baseUrl.replace(/\/$/, "").toLowerCase();
  const normalizedOverride = rawOverride.replace(/\/$/, "").toLowerCase();
  const override = rawOverride && normalizedOverride !== normalizedBase ? rawOverride : "";
  let url = "";
  if (override) {
    url = interpolate(override, apiKey);
  } else if (kind === "replicate") {
    url = `${(baseUrl || "https://api.replicate.com/v1").replace(/\/$/, "")}/models?limit=100`;
  } else if (kind === "fal") {
    url = "https://api.fal.ai/v1/models?limit=100";
  } else if (kind === "runway") {
    url = `${(baseUrl || "https://api.dev.runwayml.com").replace(/\/$/, "")}/v1/models`;
  } else if (baseUrl) {
    const base = baseUrl.replace(/\/$/, "");
    try {
      const parsed = new URL(base);
      if (parsed.hostname.includes("maas.aliyuncs.com") && !parsed.pathname.includes("/compatible-mode/")) {
        url = `${parsed.origin}/compatible-mode/v1/models`;
      }
    } catch {}
    if (!url) url = /\/v\d+$/i.test(base) ? `${base}/models` : `${base}/v1/models`;
  } else {
    throw new HttpError(400, "自定义 HTTP 服务需要填写 Base URL 或模型列表地址");
  }
  if (kind === "custom" && String(config.modelsAuthType || config.authType) === "query") {
    const parsed = new URL(url);
    parsed.searchParams.set(String(config.modelsAuthQueryParam || "api_key"), apiKey);
    url = parsed.toString();
  }
  return url;
}

export function parseModelList(raw: unknown, config: DiscoveryConfig = {}): ProviderModel[] {
  const inputKind = String(config.providerKind || config.kind || "custom") as ProviderKind;
  const configuredPath = typeof config.modelsPath === "string" ? config.modelsPath : "";
  const candidates = [
    configuredPath ? getPath(raw, configuredPath) : undefined,
    getPath(raw, "data"),
    getPath(raw, "models"),
    getPath(raw, "results"),
    getPath(raw, "items"),
    getPath(raw, "data.models"),
    getPath(raw, "data.items"),
    getPath(raw, "data.results"),
    raw
  ];
  const list = candidates.find((value): value is unknown[] => Array.isArray(value));
  if (!list) return [];
  const filter = typeof config.modelFilter === "string" && config.modelFilter.trim() ? config.modelFilter.trim() : "";
  let regex: RegExp | null = null;
  if (filter) {
    try {
      regex = new RegExp(filter, "i");
    } catch {
      regex = null;
    }
  }
  const idField = typeof config.modelIdField === "string" ? config.modelIdField : "";
  const nameField = typeof config.modelNameField === "string" ? config.modelNameField : "";
  const seen = new Set<string>();
  const models: ProviderModel[] = [];
  for (const item of list) {
    if (models.length >= 500) break;
    if (typeof item === "string") {
      const id = item.trim();
      if (!id || seen.has(id) || (regex && !regex.test(id))) continue;
      seen.add(id);
      models.push({
        id,
        name: id,
        mode: inferProviderModelMode(id, id, "", inputKind, inputKind === "custom" ? "unknown" : "video")
      });
      continue;
    }
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const fallbackId =
      record.owner && record.name
        ? `${String(record.owner)}/${String(record.name)}`
        : String(record.endpoint_id || record.model_id || record.id || record.slug || record.name || "");
    const rawId = idField ? String(getPath(record, idField) || "") : fallbackId;
    const id = rawId.replace(/^models\//, "").trim();
    if (!id || seen.has(id)) continue;
    const name = String(
      (nameField ? getPath(record, nameField) : undefined) ||
        record.display_name ||
        record.title ||
        record.description ||
        record.name ||
        id
    ).trim();
    const description = String(record.description || "").trim();
    const haystack = `${id} ${name} ${description}`;
    if (regex && !regex.test(haystack)) continue;
    seen.add(id);
    const typeText = JSON.stringify(record).toLowerCase();
    const explicitMode =
      typeof config.modelModeMap === "object" &&
      config.modelModeMap &&
      typeof (config.modelModeMap as Record<string, unknown>)[id] === "string"
        ? String((config.modelModeMap as Record<string, unknown>)[id])
        : "";
    const mode: ProviderModel["mode"] =
      explicitMode === "image-both" ||
      explicitMode === "text-to-image" ||
      explicitMode === "image-to-image" ||
      explicitMode === "both" ||
      explicitMode === "text-to-video" ||
      explicitMode === "image-to-video" ||
      explicitMode === "text" ||
      explicitMode === "audio" ||
      explicitMode === "unknown"
        ? (explicitMode as ProviderModel["mode"])
        : typeText.includes("image-to-video") && typeText.includes("text-to-video")
          ? "both"
          : typeText.includes("image-to-video")
            ? "image-to-video"
            : typeText.includes("text-to-video")
              ? "text-to-video"
              : typeText.includes("text-to-image") || typeText.includes("image-to-image")
                ? "image-both"
                : inferProviderModelMode(
                    id,
                    name,
                    description,
                    inputKind,
                    inputKind === "custom" ? "unknown" : "video"
                  );
    models.push({
      id,
      name: name || id,
      description: description || undefined,
      mode
    });
  }
  return models.sort((a, b) => a.name.localeCompare(b.name));
}

export async function discoverProviderModels(input: {
  providerId?: string;
  kind: ProviderKind;
  baseUrl?: string | null;
  apiKey?: string;
  config?: DiscoveryConfig;
}) {
  type StoredProvider = {
    kind: ProviderKind;
    base_url: string | null;
    config: DiscoveryConfig;
    secret_ciphertext: string;
  };
  let stored: StoredProvider | null = null;
  if (input.providerId) {
    const result = await query<StoredProvider>(
      "SELECT kind, base_url, config, secret_ciphertext FROM providers WHERE id = $1",
      [input.providerId]
    );
    stored = result.rows[0] || null;
    if (!stored) throw new HttpError(404, "模型配置不存在");
  }
  const kind = stored?.kind || input.kind;
  const baseUrl = input.baseUrl !== undefined ? input.baseUrl : stored?.base_url;
  const mergedConfig = { ...(stored?.config || {}), ...(input.config || {}) };
  const config = prepareProviderConfig(kind, baseUrl || null, mergedConfig).config;
  const apiKey = input.apiKey?.trim() || (stored ? decryptSecret<{ apiKey?: string }>(stored.secret_ciphertext).apiKey || "" : "");
  if (!apiKey) throw new HttpError(400, "请先填写或保存 API Key");
  const url = modelsUrl(kind, baseUrl || "", config, apiKey);
  const response = await providerFetch(
    url,
    {
      method: "GET",
      headers: buildHeaders(kind, apiKey, config)
    },
    30_000
  );
  const raw = await readProviderJson(response);
  const models = parseModelList(raw, { ...config, providerKind: kind });
  if (!models.length) {
    throw new Error("服务商返回成功，但没有解析到模型。可在高级配置中设置 modelsPath 或模型列表地址。");
  }
  return { models, sourceUrl: url, count: models.length };
}
