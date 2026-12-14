import type { ProviderKind } from "../types";

const PLACEHOLDER_HOST = "api.example.com";

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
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

export function prepareProviderConfig(
  kind: ProviderKind,
  baseUrl: string | null | undefined,
  input: Record<string, unknown>
): { config: Record<string, unknown>; error?: string } {
  const config = { ...input };
  if (kind !== "custom") return { config };

  const base = text(baseUrl).replace(/\/+$/, "");
  let createUrl = text(config.createUrl);
  let statusUrl = text(config.statusUrl);
  let resultUrl = text(config.resultUrl);

  if ((!createUrl || isPlaceholder(createUrl)) && base) {
    createUrl = `${base}/v1/video/generations`;
  }
  if ((!statusUrl || isPlaceholder(statusUrl)) && base) {
    statusUrl = `${base}/v1/video/generations/{{id}}`;
  }
  if (isPlaceholder(resultUrl) && base) {
    resultUrl = `${base}/v1/video/generations/{{id}}/result`;
  }

  if (!createUrl) {
    return { config, error: "自定义 HTTP 服务需要填写创建任务 URL，或先填写 Base URL 后自动生成" };
  }
  if (isPlaceholder(createUrl) || isPlaceholder(statusUrl) || isPlaceholder(resultUrl)) {
    return { config, error: "自定义 HTTP 配置仍包含 api.example.com 占位地址，请填写真实接口地址" };
  }
  if (!httpUrl(createUrl)) {
    return { config, error: "创建任务 URL 必须是完整的 http(s) 地址" };
  }
  if (statusUrl && !httpUrl(statusUrl.replace(/\{\{\s*id\s*\}\}/g, "task-id"))) {
    return { config, error: "状态查询 URL 必须是完整的 http(s) 地址" };
  }
  if (resultUrl && !httpUrl(resultUrl.replace(/\{\{\s*id\s*\}\}/g, "task-id"))) {
    return { config, error: "结果 URL 必须是完整的 http(s) 地址" };
  }

  config.createUrl = createUrl;
  config.statusUrl = statusUrl || undefined;
  config.resultUrl = resultUrl || undefined;
  return { config };
}