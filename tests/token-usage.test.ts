import { describe, expect, it } from "vitest";
import { estimateGenerationTokens, estimateTextTokens, extractProviderUsage, mergeUsage } from "@/lib/token-usage";

describe("token usage", () => {
  it("estimates CJK and latin prompt tokens", () => {
    expect(estimateTextTokens("你好世界")).toBe(4);
    expect(estimateTextTokens("hello world")).toBeGreaterThan(2);
    expect(estimateGenerationTokens({ prompt: "cinematic shot", count: 2 }).totalTokens).toBeGreaterThan(2);
  });

  it("extracts provider reported usage", () => {
    const usage = extractProviderUsage({
      usage: { input_tokens: 120, output_tokens: 30, total_tokens: 150 }
    });
    expect(usage).toEqual({
      promptTokens: 120,
      completionTokens: 30,
      totalTokens: 150,
      source: "provider"
    });
  });

  it("supports custom usage paths", () => {
    const usage = extractProviderUsage(
      { data: { usage: { prompt: 80, total: 90 } } },
      {
        usagePath: "data.usage",
        promptTokensPath: "prompt",
        totalTokensPath: "total"
      }
    );
    expect(usage?.totalTokens).toBe(90);
    expect(usage?.promptTokens).toBe(80);
  });

  it("merges mixed usage", () => {
    const merged = mergeUsage([
      { promptTokens: 10, completionTokens: 2, totalTokens: 12, source: "provider" },
      { promptTokens: 8, completionTokens: 0, totalTokens: 8, source: "estimated" }
    ]);
    expect(merged.totalTokens).toBe(20);
    expect(merged.source).toBe("provider");
  });
});
