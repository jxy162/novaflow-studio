export type GenerationRequest = {
  model: string;
  prompt: string;
  negativePrompt?: string;
  imageUrl?: string;
  duration?: number;
  aspectRatio?: string;
  resolution?: string;
  seed?: number;
  count?: number;
  extra?: Record<string, unknown>;
};

export type GenerationResult = {
  urls: string[];
  raw: unknown;
  requestId?: string;
  usage?: import("../token-usage").TokenUsage;
};

export type ProviderRow = {
  id: string;
  name: string;
  kind: "fal" | "replicate" | "runway" | "custom";
  base_url: string | null;
  config: Record<string, unknown>;
  secret_ciphertext: string;
};

export type FieldMap = {
  prompt?: string;
  negativePrompt?: string;
  image?: string;
  duration?: string;
  aspectRatio?: string;
  resolution?: string;
  seed?: string;
};

export function applyFieldMap(
  request: GenerationRequest,
  fieldMap: FieldMap = {},
  extra: Record<string, unknown> = {}
) {
  const map: Required<FieldMap> = {
    prompt: "prompt",
    negativePrompt: "negative_prompt",
    image: "image_url",
    duration: "duration",
    aspectRatio: "aspect_ratio",
    resolution: "resolution",
    seed: "seed",
    ...fieldMap
  };
  const body: Record<string, unknown> = { ...extra };
  body[map.prompt] = request.prompt;
  if (request.negativePrompt) body[map.negativePrompt] = request.negativePrompt;
  if (request.imageUrl) body[map.image] = request.imageUrl;
  if (request.duration) body[map.duration] = request.duration;
  if (request.aspectRatio) body[map.aspectRatio] = request.aspectRatio;
  if (request.resolution) body[map.resolution] = request.resolution;
  if (typeof request.seed === "number") body[map.seed] = request.seed;
  return body;
}
