import { describe, expect, it } from "vitest";
import { prepareProviderConfig, resolveGenerationEndpoint } from "@/lib/providers/config";

describe("provider config normalization", () => {
  it("migrates legacy Aliyun token-plan config to native image and video endpoints", () => {
    const result = prepareProviderConfig(
      "custom",
      "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
      {
        createUrl: "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/v1/video/generations",
        statusUrl: "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/v1/video/generations/{{id}}",
        idPath: "data.task_id",
        statusPath: "data.status",
        authType: "header",
        authHeader: "X-API-Key",
        resultUrlPath: "data.output.video_url"
      }
    );
    expect(result.error).toBeUndefined();
    expect(result.protocol).toBe("aliyun-dashscope");
    expect(result.config.createUrl).toBeUndefined();
    expect(result.config.idPath).toBeUndefined();
    expect(result.config.statusPath).toBeUndefined();
    expect(result.config.authType).toBe("bearer");

    const image = resolveGenerationEndpoint(result.config, "image", "wan2.7-image");
    expect(image.createUrl).toBe(
      "https://token-plan.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/image-generation/generation"
    );
    expect(image.statusUrl).toBe("https://token-plan.cn-beijing.maas.aliyuncs.com/api/v1/tasks/{{id}}");
    expect(image.idPath).toBe("output.task_id");
    expect(image.statusPath).toBe("output.task_status");
    expect(image.headers["X-DashScope-Async"]).toBe("enable");

    const video = resolveGenerationEndpoint(result.config, "video", "wan3.0-video");
    expect(video.createUrl).toBe(
      "https://token-plan.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis"
    );
    expect(video.resultUrlPaths).toContain("output.video_url");
  });

  it("does not guess a video endpoint for an unknown generic base URL", () => {
    const result = prepareProviderConfig("custom", "https://api.vendor.test", {});
    expect(result.error).toBeUndefined();
    expect(result.endpointErrors?.image).toBeTruthy();
    expect(result.endpointErrors?.video).toBeTruthy();
  });

  it("accepts an explicit generic endpoint", () => {
    const result = prepareProviderConfig("custom", "https://api.vendor.test", {
      protocol: "generic-http",
      image: {
        createUrl: "https://api.vendor.test/generate/image",
        resultUrlPaths: ["data.0.url"]
      }
    });
    expect(result.error).toBeUndefined();
    const image = resolveGenerationEndpoint(result.config, "image", "my-image-model");
    expect(image.createUrl).toBe("https://api.vendor.test/generate/image");
  });

  it("derives OpenAI-compatible image endpoints", () => {
    const result = prepareProviderConfig("custom", "https://api.openai.com/v1", {});
    expect(result.protocol).toBe("openai-compatible");
    const image = resolveGenerationEndpoint(result.config, "image", "gpt-image-1");
    expect(image.createUrl).toBe("https://api.openai.com/v1/images/generations");
    expect(image.authType).toBe("bearer");
  });

  it("derives Volcengine Ark image and video task endpoints", () => {
    const result = prepareProviderConfig("custom", "https://ark.cn-beijing.volces.com/api/v3", {});
    expect(result.protocol).toBe("volcengine-ark");
    const video = resolveGenerationEndpoint(result.config, "video", "seedance-1-0-pro-250528");
    expect(video.createUrl).toBe("https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks");
    expect(video.statusUrl).toBe("https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/{{id}}");
    expect(video.resultUrlPaths).toContain("content.video_url");
  });

  it("keeps official provider config unchanged apart from the protocol marker", () => {
    const config = { defaultModel: "kling", fieldMap: { prompt: "prompt" } };
    const result = prepareProviderConfig("fal", "https://queue.fal.run", config);
    expect(result.error).toBeUndefined();
    expect(result.config).toEqual({ ...config, protocol: "fal" });
  });

  it("lets model overrides win over provider defaults", () => {
    const result = prepareProviderConfig("custom", "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1", {
      modelOverrides: {
        "special-image": {
          createUrl: "https://special.example.com/image",
          statusUrl: ""
        }
      }
    });
    const image = resolveGenerationEndpoint(result.config, "image", "special-image");
    expect(image.createUrl).toBe("https://special.example.com/image");
    expect(image.statusUrl).toBeUndefined();
  });

  it("normalizes stored model modes from model capabilities", () => {
    const result = prepareProviderConfig("custom", "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1", {
      models: [
        { id: "wan2.7-image", mode: "both" },
        { id: "wan3.0-video", mode: "both" },
        { id: "deepseek-v4.1-flash", mode: "both" },
        { id: "qwen-audio-3.0-tts-plus", mode: "both" }
      ]
    });
    const models = result.config.models as Array<{ id: string; mode: string }>;
    expect(models.find((model) => model.id === "wan2.7-image")?.mode).toBe("image-both");
    expect(models.find((model) => model.id === "wan3.0-video")?.mode).toBe("both");
    expect(models.find((model) => model.id === "deepseek-v4.1-flash")?.mode).toBe("text");
    expect(models.find((model) => model.id === "qwen-audio-3.0-tts-plus")?.mode).toBe("audio");
  });

  it("rejects a custom provider with no base URL and no endpoint", () => {
    const result = prepareProviderConfig("custom", "", {});
    expect(result.error).toBeTruthy();
  });
});
