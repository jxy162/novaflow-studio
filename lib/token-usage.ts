import { getPath } from "./providers/http";

export type TokenUsage = {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  source: "provider" | "estimated" | "none";
};

function numberAt(value: unknown, path: string) {
  const found = getPath(value, path);
  const number = Number(found);
  return Number.isFinite(number) && number >= 0 ? Math.round(number) : 0;
}

function firstNumber(value: unknown, paths: string[]) {
  for (const path of paths) {
    const number = numberAt(value, path);
    if (number > 0) return number;
  }
  return 0;
}

export function extractProviderUsage(raw: unknown, config: Record<string, unknown> = {}): TokenUsage | null {
  const explicitUsagePath = typeof config.usagePath === "string" ? config.usagePath : "";
  const usage = explicitUsagePath ? getPath(raw, explicitUsagePath) : raw;
  const promptPaths = [
    typeof config.promptTokensPath === "string" ? config.promptTokensPath : "",
    "usage.prompt_tokens",
    "usage.input_tokens",
    "data.usage.prompt_tokens",
    "data.usage.input_tokens",
    "metrics.prompt_tokens",
    "metrics.input_tokens",
    "token_usage.prompt_tokens",
    "token_usage.input_tokens"
  ].filter(Boolean);
  const completionPaths = [
    typeof config.completionTokensPath === "string" ? config.completionTokensPath : "",
    "usage.completion_tokens",
    "usage.output_tokens",
    "data.usage.completion_tokens",
    "data.usage.output_tokens",
    "metrics.completion_tokens",
    "metrics.output_tokens",
    "token_usage.completion_tokens",
    "token_usage.output_tokens"
  ].filter(Boolean);
  const totalPaths = [
    typeof config.totalTokensPath === "string" ? config.totalTokensPath : "",
    "usage.total_tokens",
    "data.usage.total_tokens",
    "metrics.total_tokens",
    "token_usage.total_tokens",
    "billing.total_tokens",
    "data.billing.total_tokens"
  ].filter(Boolean);

  let promptTokens = firstNumber(usage, promptPaths);
  let completionTokens = firstNumber(usage, completionPaths);
  let totalTokens = firstNumber(usage, totalPaths);
  if (!totalTokens && (promptTokens || completionTokens)) totalTokens = promptTokens + completionTokens;
  if (totalTokens && !promptTokens && !completionTokens) {
    promptTokens = totalTokens;
  }
  if (!totalTokens) return null;
  return { promptTokens, completionTokens, totalTokens, source: "provider" };
}

export function estimateTextTokens(text: string) {
  if (!text.trim()) return 0;
  const cjkMatches = text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu);
  const cjk = cjkMatches?.length || 0;
  const remaining = text.replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu, " ");
  return Math.max(1, cjk + Math.ceil(remaining.replace(/\s/g, "").length / 4));
}

export function estimateGenerationTokens(input: {
  prompt: string;
  negativePrompt?: string;
  count?: number;
}) {
  const base = estimateTextTokens(input.prompt) + estimateTextTokens(input.negativePrompt || "");
  const promptTokens = Math.max(1, Math.round(base * Math.max(1, input.count || 1)));
  return {
    promptTokens,
    completionTokens: 0,
    totalTokens: promptTokens,
    source: "estimated" as const
  };
}

export function mergeUsage(values: TokenUsage[]): TokenUsage {
  const providerOnly = values.filter((value) => value.source === "provider");
  const source = providerOnly.length ? "provider" : values.length ? "estimated" : "none";
  return {
    promptTokens: values.reduce((sum, value) => sum + value.promptTokens, 0),
    completionTokens: values.reduce((sum, value) => sum + value.completionTokens, 0),
    totalTokens: values.reduce((sum, value) => sum + value.totalTokens, 0),
    source
  };
}
