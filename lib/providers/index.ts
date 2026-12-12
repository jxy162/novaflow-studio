import { decryptSecret } from "../crypto";
import { query } from "../db";
import { generateCustom } from "./custom";
import { generateFal } from "./fal";
import { generateReplicate } from "./replicate";
import { generateRunway } from "./runway";
import type { GenerationRequest, GenerationResult, ProviderRow } from "./types";

export async function getProvider(id: string) {
  if (!id) throw new Error("Please select a provider on the video node");
  const result = await query<ProviderRow & { secret_ciphertext: string }>(
    "SELECT id, name, kind, base_url, config, secret_ciphertext FROM providers WHERE id = $1",
    [id]
  );
  const provider = result.rows[0];
  if (!provider) throw new Error("The selected provider no longer exists");
  return provider;
}

export async function generateVideo(
  provider: ProviderRow,
  request: GenerationRequest,
  onProgress?: (message: string) => Promise<void> | void,
  signal?: AbortSignal
): Promise<GenerationResult> {
  const secret = decryptSecret<{ apiKey?: string }>(provider.secret_ciphertext);
  const apiKey = secret.apiKey || "";
  if (!apiKey) throw new Error(`Provider "${provider.name}" has no API key`);
  switch (provider.kind) {
    case "fal":
      return generateFal(provider, apiKey, request, onProgress, signal);
    case "replicate":
      return generateReplicate(provider, apiKey, request, onProgress, signal);
    case "runway":
      return generateRunway(provider, apiKey, request, onProgress, signal);
    case "custom":
      return generateCustom(provider, apiKey, request, onProgress, signal);
  }
}

export type { GenerationRequest, GenerationResult, ProviderRow };
