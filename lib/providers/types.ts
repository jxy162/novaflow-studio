export type GenerationKind = "video" | "image";

export type GenerationRequest = {
  kind?: GenerationKind;
  model: string;
  prompt: string;
  negativePrompt?: string;
  imageUrl?: string;
  imageLocalPath?: string;
  lastFrameUrl?: string;
  lastFrameLocalPath?: string;
  referenceImages?: Array<{ url: string; localPath?: string }>;
  duration?: number;
  aspectRatio?: string;
  resolution?: string;
  width?: number;
  height?: number;
  seed?: number;
  count?: number;
  extra?: Record<string, unknown>;
  endpointOverride?: Record<string, unknown>;
  requestBodyOverride?: Record<string, unknown> | string;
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
  width?: string;
  height?: string;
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
    width: "width",
    height: "height",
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
  if (request.width) body[map.width] = request.width;
  if (request.height) body[map.height] = request.height;
  if (typeof request.seed === "number") body[map.seed] = request.seed;
  return body;
}
