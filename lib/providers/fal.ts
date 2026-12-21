import { abortableSleep, providerFetch, providerFetchWithRetry, readProviderJson, collectMediaUrls, getPath } from "./http";
import { applyFieldMap, type FieldMap, type GenerationRequest, type GenerationResult, type ProviderRow } from "./types";
import { extractProviderUsage } from "../token-usage";

export async function generateFal(
  provider: ProviderRow,
  apiKey: string,
  request: GenerationRequest,
  onProgress?: (message: string) => Promise<void> | void,
  signal?: AbortSignal
): Promise<GenerationResult> {
  const config = provider.config;
  const baseUrl = (provider.base_url || "https://queue.fal.run").replace(/\/$/, "");
  const model = request.model;
  if (!model) throw new Error("A fal.ai model id is required");
  const body = applyFieldMap(
    request,
    (config.fieldMap as FieldMap | undefined) || {},
    { ...(config.params as Record<string, unknown> | undefined), ...(request.extra || {}) }
  );
  if (request.count && request.count > 1) body.num_images = request.count;

  const createResponse = await providerFetch(`${baseUrl}/${model}`, {
    method: "POST",
    headers: {
      Authorization: `Key ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body),
    signal
  });
  const created = await readProviderJson(createResponse);
  const record = created as Record<string, unknown>;
  const requestId = String(record.request_id || record.requestId || "");
  if (!requestId) {
    const urls = collectMediaUrls(created);
    if (urls.length) return { urls, raw: created, usage: extractProviderUsage(created, config) ?? undefined };
    throw new Error("fal.ai did not return a request id");
  }

  const responseUrl = String(record.response_url || `${baseUrl}/${model}/requests/${requestId}`);
  const statusUrl = String(record.status_url || `${baseUrl}/${model}/requests/${requestId}/status`);
  const timeoutMs = Number(config.timeoutSeconds || 1800) * 1000;
  const started = Date.now();
  let lastStatus = "";
  while (Date.now() - started < timeoutMs) {
    await abortableSleep(Math.max(1, Number(config.pollIntervalSeconds || 3)) * 1000, signal);
    signal?.throwIfAborted();
    const statusResponse = await providerFetchWithRetry(statusUrl, {
      headers: { Authorization: `Key ${apiKey}` },
      signal
    });
    const statusBody = (await readProviderJson(statusResponse)) as Record<string, unknown>;
    const status = String(statusBody.status || "").toUpperCase();
    if (status !== lastStatus) {
      lastStatus = status;
      await onProgress?.(`fal.ai 状态：${status || "unknown"}`);
    }
    if (["FAILED", "ERROR", "CANCELLED"].includes(status)) {
      throw new Error(`fal.ai generation failed: ${JSON.stringify(statusBody).slice(0, 1200)}`);
    }
    if (status === "COMPLETED") {
      const resultResponse = await providerFetchWithRetry(responseUrl, {
        headers: { Authorization: `Key ${apiKey}` },
        signal
      });
      const result = await readProviderJson(resultResponse);
      const configuredPath = config.resultUrlPath as string | undefined;
      const configured = configuredPath ? getPath(result, configuredPath) : undefined;
      const urls = typeof configured === "string" ? [configured] : collectMediaUrls(result);
      if (!urls.length) throw new Error("fal.ai completed without a downloadable video URL");
      return { urls, raw: result, requestId, usage: extractProviderUsage(result, config) ?? undefined };
    }
  }
  throw new Error("fal.ai generation timed out");
}
