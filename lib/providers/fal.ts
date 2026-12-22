import { providerFetch, readProviderJson, collectMediaUrls, getPath } from "./http";
import { createGenerationPoller } from "./polling";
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
  const poller = createGenerationPoller({
    kind: request.kind, signal, onProgress, createResponse,
    timeoutSeconds: config.timeoutSeconds,
    pollIntervalSeconds: config.pollIntervalSeconds
  });
  let lastStatus = "";
  const headers = { Authorization: `Key ${apiKey}` };
  while (true) {
    await poller.wait(lastStatus);
    const statusBody = (await poller.read(statusUrl, { headers })) as Record<string, unknown>;
    const status = String(statusBody.status || "").toUpperCase();
    if (status !== lastStatus) {
      lastStatus = status;
      await onProgress?.(`fal.ai 状态：${status || "unknown"}`);
    }
    if (["FAILED", "ERROR", "CANCELLED"].includes(status)) {
      throw new Error(`fal.ai generation failed: ${JSON.stringify(statusBody).slice(0, 1200)}`);
    }
    if (status === "COMPLETED") {
      const result = await poller.read(responseUrl, { headers }, "result");
      const configuredPath = config.resultUrlPath as string | undefined;
      const configured = configuredPath ? getPath(result, configuredPath) : undefined;
      const urls = typeof configured === "string" ? [configured] : collectMediaUrls(result);
      if (!urls.length) throw new Error("fal.ai completed without a downloadable video URL");
      return { urls, raw: result, requestId, usage: extractProviderUsage(result, config) ?? undefined };
    }
  }
}
