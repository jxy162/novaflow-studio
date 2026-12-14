import type { ProviderKind, ProviderModel } from "./types";
import { inferProviderModelMode } from "./providers/capabilities";

export const PROVIDER_CATEGORIES = [
  { id: "all", label: "全部" },
  { id: "official", label: "官方服务" },
  { id: "models", label: "模型预设" },
  { id: "custom", label: "自定义" }
] as const;

export type ProviderPreset = {
  id: string;
  name: string;
  shortName: string;
  description: string;
  kind: ProviderKind;
  category: "official" | "models" | "custom";
  baseUrl: string;
  websiteUrl: string;
  color: string;
  models: ProviderModel[];
  config: Record<string, unknown>;
};

const falFields = {
  prompt: "prompt",
  image: "image_url",
  duration: "duration",
  aspectRatio: "aspect_ratio",
  resolution: "resolution",
  negativePrompt: "negative_prompt",
  seed: "seed"
};

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "fal-official",
    name: "fal.ai 官方",
    shortName: "fal",
    description: "Queue API，适合 Kling、Veo、Hailuo 等视频模型",
    kind: "fal",
    category: "official",
    baseUrl: "https://queue.fal.run",
    websiteUrl: "https://fal.ai",
    color: "#f4c95d",
    models: [
      {
        id: "fal-ai/kling-video/v2.5-turbo/pro/text-to-video",
        name: "Kling 2.5 Turbo Pro",
        mode: "text-to-video",
        defaultDuration: 5,
        aspectRatio: "16:9",
        resolution: "1080p",
        recommended: true
      },
      {
        id: "fal-ai/veo3.1/fast",
        name: "Veo 3.1 Fast",
        mode: "text-to-video",
        defaultDuration: 8,
        aspectRatio: "16:9",
        resolution: "720p"
      },
      {
        id: "fal-ai/minimax/hailuo-02/standard/image-to-video",
        name: "Hailuo 02 Standard",
        mode: "image-to-video",
        defaultDuration: 5,
        aspectRatio: "16:9",
        resolution: "720p"
      },
      {
        id: "fal-ai/flux/schnell",
        name: "FLUX.1 Schnell",
        mode: "text-to-image",
        aspectRatio: "1:1",
        resolution: "1024",
        width: 1024,
        height: 1024
      }
    ],
    config: {
      defaultModel: "fal-ai/kling-video/v2.5-turbo/pro/text-to-video",
      pollIntervalSeconds: 3,
      timeoutSeconds: 1800,
      fieldMap: falFields
    }
  },
  {
    id: "replicate-official",
    name: "Replicate 官方",
    shortName: "Replicate",
    description: "官方模型、社区模型与 Deployment 预测 API",
    kind: "replicate",
    category: "official",
    baseUrl: "https://api.replicate.com/v1",
    websiteUrl: "https://replicate.com",
    color: "#56cfe1",
    models: [
      {
        id: "kwaivgi/kling-v2.5-turbo-pro",
        name: "Kling 2.5 Turbo Pro",
        mode: "both",
        defaultDuration: 5,
        aspectRatio: "16:9",
        resolution: "1080p",
        recommended: true
      },
      {
        id: "google/veo-3-fast",
        name: "Veo 3 Fast",
        mode: "text-to-video",
        defaultDuration: 8,
        aspectRatio: "16:9",
        resolution: "720p"
      },
      {
        id: "minimax/hailuo-02",
        name: "Hailuo 02",
        mode: "both",
        defaultDuration: 5,
        aspectRatio: "16:9",
        resolution: "720p"
      },
      {
        id: "black-forest-labs/flux-schnell",
        name: "FLUX.1 Schnell",
        mode: "text-to-image",
        aspectRatio: "1:1",
        resolution: "1024",
        width: 1024,
        height: 1024
      }
    ],
    config: {
      defaultModel: "kwaivgi/kling-v2.5-turbo-pro",
      pollIntervalSeconds: 3,
      timeoutSeconds: 1800,
      fieldMap: {
        prompt: "prompt",
        image: "start_image",
        duration: "duration",
        aspectRatio: "aspect_ratio",
        negativePrompt: "negative_prompt",
        seed: "seed"
      }
    }
  },
  {
    id: "runway-official",
    name: "Runway 官方",
    shortName: "Runway",
    description: "Gen 系列文生视频与图生视频 API",
    kind: "runway",
    category: "official",
    baseUrl: "https://api.dev.runwayml.com",
    websiteUrl: "https://dev.runwayml.com",
    color: "#b692ff",
    models: [
      {
        id: "gen4.5",
        name: "Gen-4.5",
        mode: "both",
        defaultDuration: 5,
        aspectRatio: "16:9",
        resolution: "1080p",
        recommended: true
      },
      {
        id: "gen4_turbo",
        name: "Gen-4 Turbo",
        mode: "both",
        defaultDuration: 5,
        aspectRatio: "16:9",
        resolution: "720p"
      }
    ],
    config: {
      defaultModel: "gen4.5",
      apiVersion: "2024-11-06",
      pollIntervalSeconds: 4,
      timeoutSeconds: 1800
    }
  },
  {
    id: "fal-kling",
    name: "fal · Kling 专用",
    shortName: "Kling",
    description: "只保留 Kling 文生视频与图生视频模型",
    kind: "fal",
    category: "models",
    baseUrl: "https://queue.fal.run",
    websiteUrl: "https://fal.ai/models?q=kling",
    color: "#f4c95d",
    models: [
      {
        id: "fal-ai/kling-video/v2.5-turbo/pro/text-to-video",
        name: "Kling 2.5 Turbo Pro · 文生视频",
        mode: "text-to-video",
        defaultDuration: 5,
        aspectRatio: "16:9",
        resolution: "1080p",
        recommended: true
      },
      {
        id: "fal-ai/kling-video/v2.5-turbo/pro/image-to-video",
        name: "Kling 2.5 Turbo Pro · 图生视频",
        mode: "image-to-video",
        defaultDuration: 5,
        aspectRatio: "16:9",
        resolution: "1080p"
      }
    ],
    config: {
      defaultModel: "fal-ai/kling-video/v2.5-turbo/pro/text-to-video",
      pollIntervalSeconds: 3,
      timeoutSeconds: 1800,
      fieldMap: falFields
    }
  },
  {
    id: "fal-veo",
    name: "fal · Veo 专用",
    shortName: "Veo",
    description: "Google Veo 视频模型预设",
    kind: "fal",
    category: "models",
    baseUrl: "https://queue.fal.run",
    websiteUrl: "https://fal.ai/models?q=veo",
    color: "#75e6a4",
    models: [
      {
        id: "fal-ai/veo3.1/fast",
        name: "Veo 3.1 Fast",
        mode: "text-to-video",
        defaultDuration: 8,
        aspectRatio: "16:9",
        resolution: "720p",
        recommended: true
      }
    ],
    config: {
      defaultModel: "fal-ai/veo3.1/fast",
      pollIntervalSeconds: 3,
      timeoutSeconds: 1800,
      fieldMap: falFields
    }
  },
  {
    id: "replicate-kling",
    name: "Replicate · Kling",
    shortName: "Kling",
    description: "Replicate 上的 Kling 模型预设",
    kind: "replicate",
    category: "models",
    baseUrl: "https://api.replicate.com/v1",
    websiteUrl: "https://replicate.com/kwaivgi",
    color: "#56cfe1",
    models: [
      {
        id: "kwaivgi/kling-v2.5-turbo-pro",
        name: "Kling 2.5 Turbo Pro",
        mode: "both",
        defaultDuration: 5,
        aspectRatio: "16:9",
        resolution: "1080p",
        recommended: true
      }
    ],
    config: {
      defaultModel: "kwaivgi/kling-v2.5-turbo-pro",
      pollIntervalSeconds: 3,
      timeoutSeconds: 1800,
      fieldMap: {
        prompt: "prompt",
        image: "start_image",
        duration: "duration",
        aspectRatio: "aspect_ratio",
        seed: "seed"
      }
    }
  },
  {
    id: "replicate-veo",
    name: "Replicate · Veo",
    shortName: "Veo",
    description: "Replicate 上的 Google Veo 模型预设",
    kind: "replicate",
    category: "models",
    baseUrl: "https://api.replicate.com/v1",
    websiteUrl: "https://replicate.com/google",
    color: "#c6ff4a",
    models: [
      {
        id: "google/veo-3-fast",
        name: "Veo 3 Fast",
        mode: "text-to-video",
        defaultDuration: 8,
        aspectRatio: "16:9",
        resolution: "720p",
        recommended: true
      }
    ],
    config: {
      defaultModel: "google/veo-3-fast",
      pollIntervalSeconds: 3,
      timeoutSeconds: 1800,
      fieldMap: {
        prompt: "prompt",
        duration: "duration",
        aspectRatio: "aspect_ratio",
        seed: "seed"
      }
    }
  },
  {
    id: "custom-http",
    name: "自定义 HTTP API",
    shortName: "Custom",
    description: "通过 JSON 模板接入任意创建任务 + 轮询协议",
    kind: "custom",
    category: "custom",
    baseUrl: "",
    websiteUrl: "",
    color: "#ff8a65",
    models: [],
    config: {
      protocol: "auto",
      autoFill: true,
      apiBaseUrl: "",
      modelsUrl: "",
      auth: {
        type: "bearer",
        header: "Authorization",
        prefix: "Bearer ",
        queryParam: "api_key"
      },
      mediaInput: {
        mode: "auto",
        maxInlineMb: 20,
        publicBaseUrl: "",
        uploadPolicyUrl: ""
      },
      image: {
        enabled: true,
        requestMode: "auto",
        createUrl: "",
        createMethod: "POST",
        statusUrl: "",
        statusMethod: "GET",
        idPath: "",
        statusPath: "",
        successValues: ["succeeded", "completed", "SUCCEEDED"],
        failureValues: ["failed", "error", "cancelled", "canceled", "FAILED"],
        resultUrlPaths: []
      },
      video: {
        enabled: true,
        requestMode: "auto",
        createUrl: "",
        createMethod: "POST",
        statusUrl: "",
        statusMethod: "GET",
        idPath: "",
        statusPath: "",
        successValues: ["succeeded", "completed", "SUCCEEDED"],
        failureValues: ["failed", "error", "cancelled", "canceled", "FAILED"],
        resultUrlPaths: []
      },
      modelOverrides: {},
      usagePath: "data.usage",
      promptTokensPath: "prompt_tokens",
      completionTokensPath: "completion_tokens",
      totalTokensPath: "total_tokens",
      pollIntervalSeconds: 3,
      timeoutSeconds: 1800
    }
  }
];

export function getProviderPreset(id: string) {
  return PROVIDER_PRESETS.find((preset) => preset.id === id) || null;
}

export function getProviderModels(config: Record<string, unknown> | undefined | null): ProviderModel[] {
  const value = config?.models;
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item))
    .map((item) => {
      const id = String(item.id || "");
      const inferred = inferProviderModelMode(id, String(item.name || ""), String(item.description || ""));
      const stored =
        item.mode === "image-to-video" ||
        item.mode === "both" ||
        item.mode === "text-to-video" ||
        item.mode === "text-to-image" ||
        item.mode === "image-to-image" ||
        item.mode === "image-both" ||
        item.mode === "text" ||
        item.mode === "audio" ||
        item.mode === "unknown"
          ? (item.mode as ProviderModel["mode"])
          : inferred;
      return {
      id,
      name: String(item.name || item.id || "未命名模型"),
      mode: stored === "both" && ["image-both", "text", "audio"].includes(inferred) ? inferred : stored,
      description: item.description ? String(item.description) : undefined,
      defaultDuration: Number(item.defaultDuration) || undefined,
      aspectRatio: item.aspectRatio ? String(item.aspectRatio) : undefined,
      resolution: item.resolution ? String(item.resolution) : undefined,
      width: Number(item.width) || undefined,
      height: Number(item.height) || undefined,
      recommended: Boolean(item.recommended)
      };
    })
    .filter((item) => item.id);
}
