import { describe, expect, it } from "vitest";
import { prepareProviderConfig } from "@/lib/providers/config";

describe("provider config normalization", () => {
  it("derives custom endpoints from base URL", () => {
    const result = prepareProviderConfig("custom", "https://api.vendor.test/", {
      createUrl: "https://api.example.com/v1/video/generations",
      statusUrl: "https://api.example.com/v1/video/generations/{{id}}"
    });
    expect(result.error).toBeUndefined();
    expect(result.config.createUrl).toBe("https://api.vendor.test/v1/video/generations");
    expect(result.config.statusUrl).toBe("https://api.vendor.test/v1/video/generations/{{id}}");
  });

  it("rejects missing custom create URL", () => {
    const result = prepareProviderConfig("custom", "", {});
    expect(result.error).toMatch(/创建任务 URL/);
  });

  it("keeps official provider config unchanged", () => {
    const config = { defaultModel: "kling", fieldMap: { prompt: "prompt" } };
    const result = prepareProviderConfig("fal", "https://queue.fal.run", config);
    expect(result.error).toBeUndefined();
    expect(result.config).toEqual(config);
  });
});