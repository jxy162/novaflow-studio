import type { ProviderKind, ProviderModelMode } from "../types";

export type ModelMediaKind = "image" | "video" | "audio" | "text" | "unknown";

const AUDIO_PATTERNS = [
  /\b(asr|tts|speech|audio|voice|realtime|whisper|transcri(be|ption)|sound)\b/i
];

const IMAGE_PATTERNS = [
  /\b(image|images|t2i|i2i|img2img|txt2img|image-edit|image-generation|image-generation-edit)\b/i,
  /\b(qwen-image|flux|sdxl|stable-diffusion|seedream|kolors|gpt-image|imagen|dall-e|midjourney|wanx|wan2\.\d+-image)\b/i
];

const VIDEO_PATTERNS = [
  /\b(video|videos|t2v|i2v|s2v|v2v|txt2video|img2video|video-generation|video-synthesis)\b/i,
  /\b(wan3\.\d+-video|happywan|kling|veo|hailuo|seedance|runway|gen-?[34]|sora|pika|luma|minimax-video|vidu|cogvideo)\b/i
];

const TEXT_PATTERNS = [
  /\b(deepseek|glm|qwen\d|qwen-|gpt-|claude|llama|mistral|kimi|moonshot|gemini|command|ernie|hunyuan|doubao|auto|decision-model|embedding|rerank)\b/i
];

function joinText(id: string, name?: string, description?: string) {
  return `${id} ${name || ""} ${description || ""}`.trim();
}

export function inferModelMediaKind(
  id: string,
  name?: string,
  description?: string,
  fallback: ModelMediaKind = "unknown"
): ModelMediaKind {
  const text = joinText(id, name, description);
  if (!text) return fallback;
  if (AUDIO_PATTERNS.some((pattern) => pattern.test(text))) return "audio";
  if (IMAGE_PATTERNS.some((pattern) => pattern.test(text))) return "image";
  if (VIDEO_PATTERNS.some((pattern) => pattern.test(text))) return "video";
  if (TEXT_PATTERNS.some((pattern) => pattern.test(text))) return "text";
  return fallback;
}

export function inferProviderModelMode(
  id: string,
  name?: string,
  description?: string,
  providerKind: ProviderKind = "custom",
  fallback: ModelMediaKind = "unknown"
): ProviderModelMode {
  const hinted = inferModelMediaKind(id, name, description, fallback);
  const effectiveFallback =
    hinted === "unknown" && (providerKind === "fal" || providerKind === "replicate" || providerKind === "runway")
      ? "video"
      : hinted;
  if (effectiveFallback === "image") return "image-both";
  if (effectiveFallback === "video") return "both";
  if (effectiveFallback === "audio") return "audio";
  if (effectiveFallback === "text") return "text";
  return "unknown";
}

export function modeToMediaKind(mode: ProviderModelMode | undefined): ModelMediaKind {
  if (mode === "text") return "text";
  if (mode === "audio") return "audio";
  if (mode === "unknown") return "unknown";
  if (mode === "image-both" || mode === "text-to-image" || mode === "image-to-image") return "image";
  if (mode === "both" || mode === "text-to-video" || mode === "image-to-video") return "video";
  return "unknown";
}
