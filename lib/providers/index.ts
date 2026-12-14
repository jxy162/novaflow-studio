import { decryptSecret } from "../crypto";
import { query } from "../db";
import { generateCustom } from "./custom";
import { generateFal } from "./fal";
import { generateReplicate } from "./replicate";
import { generateRunway } from "./runway";
import type { GenerationKind, GenerationRequest, GenerationResult, ProviderRow } from "./types";
import { prepareProviderConfig } from "./config";

export async function getProvider(id: string) {
  if (!id) throw new Error("Please select a provider on the generation node");
  const result = await query<ProviderRow & { secret_ciphertext: string }>(
    "SELECT id, name, kind, base_url, config, secret_ciphertext FROM providers WHERE id = $1",
    [id]
  );
  const provider = result.rows[0];
  if (!provider) throw new Error("The selected provider no longer exists");
  const prepared = prepareProviderConfig(provider.kind, provider.base_url, provider.config || {});
  if (prepared.error) throw new Error(`Provider "${provider.name}" 配置错误：${prepared.error}`);
  return { ...provider, config: prepared.config };
}

export async function generateMedia(
  provider: ProviderRow,
  request: GenerationRequest,
  kind: GenerationKind,
  onProgress?: (message: string) => Promise<void> | void,
  signal?: AbortSignal
): Promise<GenerationResult> {
  const secret = decryptSecret<{ apiKey?: string }>(provider.secret_ciphertext);
  const apiKey = secret.apiKey || "";
  if (!apiKey) throw new Error(`Provider "${provider.name}" has no API key`);
  const payload = { ...request, kind };
  switch (provider.kind) {
    case "fal":
      return generateFal(provider, apiKey, payload, onProgress, signal);
    case "replicate":
      return generateReplicate(provider, apiKey, payload, onProgress, signal);
    case "runway":
      if (kind === "image") throw new Error("Runway adapter currently supports video generation only");
      return generateRunway(provider, apiKey, payload, onProgress, signal);
    case "custom":
      return generateCustom(provider, apiKey, payload, onProgress, signal);
  }
}

export async function generateVideo(
  provider: ProviderRow,
  request: GenerationRequest,
  onProgress?: (message: string) => Promise<void> | void,
  signal?: AbortSignal
) {
  return generateMedia(provider, request, "video", onProgress, signal);
}

export async function generateImage(
  provider: ProviderRow,
  request: GenerationRequest,
  onProgress?: (message: string) => Promise<void> | void,
  signal?: AbortSignal
) {
  return generateMedia(provider, request, "image", onProgress, signal);
}

export type { GenerationKind, GenerationRequest, GenerationResult, ProviderRow };