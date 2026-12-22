import { providerFetch, readProviderJson, getPath, collectMediaUrls } from "./http";
import { createGenerationPoller } from "./polling";
import { applyFieldMap, type FieldMap, type GenerationRequest, type GenerationResult, type ProviderRow } from "./types";
import { extractProviderUsage } from "../token-usage";

export async function generateReplicate(
  provider: ProviderRow,
  apiKey: string,
  request: GenerationRequest,
  onProgress?: (message: string) => Promise<void> | void,
  signal?: AbortSignal
): Promise<GenerationResult> {
  const config = provider.config;
  const baseUrl = (provider.base_url || "https://api.replicate.com/v1").replace(/\/$/, "");
  const input = applyFieldMap(
    request,
    (config.fieldMap as FieldMap | undefined) || {},
    { ...(config.params as Record<string, unknown> | undefined), ...(request.extra || {}) }
  );
  if (request.count && request.count > 1) input.num_outputs = request.count;

  let createUrl: string;
  let payload: Record<string, unknown>;
  if (config.deployment) {
    createUrl = `${baseUrl}/deployments/${String(config.deployment)}/predictions`;
    payload = { input };
  } else if (config.version) {
    createUrl = `${baseUrl}/predictions`;
    payload = { version: String(config.version), input };
  } else {
    if (!request.model) throw new Error("A Replicate model id is required");
    createUrl = `${baseUrl}/models/${request.model}/predictions`;
    payload = { input };
  }

  const createResponse = await providerFetch(createUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(request.kind === "image" ? { Prefer: "wait=10" } : {})
    },
    body: JSON.stringify(payload),
    signal
  });
  let prediction = (await readProviderJson(createResponse)) as Record<string, unknown>;
  const requestId = String(prediction.id || "");
  const pollUrl = String(prediction.urls && (prediction.urls as Record<string, unknown>).get || "");
  const poller = createGenerationPoller({
    kind: request.kind, signal, onProgress, createResponse,
    timeoutSeconds: config.timeoutSeconds,
    pollIntervalSeconds: config.pollIntervalSeconds
  });
  let lastStatus = "";

  while (!["succeeded", "failed", "canceled"].includes(String(prediction.status || ""))) {
    if (!pollUrl) throw new Error("Replicate did not return a polling URL");
    await poller.wait(lastStatus);
    prediction = (await poller.read(pollUrl, {
      headers: { Authorization: `Bearer ${apiKey}` }
    })) as Record<string, unknown>;
    const status = String(prediction.status || "");
    if (status !== lastStatus) {
      lastStatus = status;
      await onProgress?.(`Replicate 状态：${status || "unknown"}`);
    }
  }

  if (String(prediction.status) !== "succeeded") {
    throw new Error(`Replicate generation failed: ${String(prediction.error || "unknown error")}`);
  }

  const configuredPath = config.resultUrlPath as string | undefined;
  const configured = configuredPath ? getPath(prediction, configuredPath) : undefined;
  const urls =
    typeof configured === "string"
      ? [configured]
      : Array.isArray(prediction.output)
        ? prediction.output.filter((item): item is string => typeof item === "string")
        : typeof prediction.output === "string"
          ? [prediction.output]
          : collectMediaUrls(prediction.output);
  if (!urls.length) throw new Error("Replicate completed without a downloadable video URL");
  return { urls, raw: prediction, requestId, usage: extractProviderUsage(prediction, config) ?? undefined };
}
