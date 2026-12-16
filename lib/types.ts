export const PROVIDER_KINDS = ["fal", "replicate", "runway", "custom"] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];

export const NODE_TYPES = [
  "prompt",
  "imageInput",
  "imageGen",
  "videoInput",
  "audioInput",
  "video",
  "edit",
  "camera",
  "stitch",
  "extractFrame",
  "output"
] as const;
export type WorkflowNodeType = (typeof NODE_TYPES)[number];

export const NODE_DATA_TYPES = ["text", "image", "video", "audio"] as const;
export type NodeDataType = (typeof NODE_DATA_TYPES)[number];

export type NodePort = {
  id: string;
  label: string;
  dataType: NodeDataType;
  multiple?: boolean;
};

export type NodeExtraPorts = {
  inputs?: NodePort[];
  outputs?: NodePort[];
};

export type WorkflowNode = {
  id: string;
  type: WorkflowNodeType;
  position: { x: number; y: number };
  data: {
    label: string;
    config: Record<string, unknown>;
    extraPorts?: NodeExtraPorts;
  };
};

export type WorkflowEdge = {
  id: string;
  source: string;
  sourceHandle?: string | null;
  target: string;
  targetHandle?: string | null;
  animated?: boolean;
};

export type WorkflowGraph = {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
};

export type RunStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export type ProviderPublic = {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string | null;
  config: Record<string, unknown>;
  configError?: string;
  configWarnings?: string[];
  protocol?: string;
  endpointErrors?: Partial<Record<"image" | "video", string>>;
  resolvedEndpoints?: Record<string, unknown>;
  hasSecret: boolean;
  isDefault: boolean;
  notes: string;
  category: string;
  sortIndex: number;
  createdAt: string;
  updatedAt: string;
};

export type ProviderModelMode =
  | "text-to-video"
  | "image-to-video"
  | "both"
  | "text-to-image"
  | "image-to-image"
  | "image-both"
  | "text"
  | "audio"
  | "unknown";

export type ProviderModel = {
  id: string;
  name: string;
  mode?: ProviderModelMode;
  description?: string;
  defaultDuration?: number;
  aspectRatio?: string;
  resolution?: string;
  width?: number;
  height?: number;
  recommended?: boolean;
};

export function modelSupportsVideo(mode: ProviderModelMode | undefined) {
  return mode === "both" || mode === "text-to-video" || mode === "image-to-video";
}

export function modelSupportsImage(mode: ProviderModelMode | undefined) {
  return mode === "image-both" || mode === "text-to-image" || mode === "image-to-image";
}

export function modelModeLabel(mode: ProviderModelMode | undefined) {
  return (
    {
      "text-to-video": "文生视频",
      "image-to-video": "图生视频",
      both: "文生 / 图生视频",
      "text-to-image": "文生图片",
      "image-to-image": "图生图片",
      "image-both": "文生 / 图生图片",
      text: "文本 / Agent",
      audio: "音频",
      unknown: "未识别能力"
    } as Record<string, string>
  )[mode || ""] || "未识别能力";
}

export type AssetRecord = {
  id: string;
  kind: "image" | "video" | "audio" | "other";
  name: string;
  storage_path: string;
  storage_root?: string | null;
  mime_type: string;
  size_bytes: string | number;
  width: number | null;
  height: number | null;
  duration_seconds: string | number | null;
  source: string;
  thumbnail_path: string | null;
  owner_id?: string | null;
  run_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
};
