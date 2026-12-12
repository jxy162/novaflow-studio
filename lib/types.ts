export const PROVIDER_KINDS = ["fal", "replicate", "runway", "custom"] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];

export const NODE_TYPES = [
  "prompt",
  "imageInput",
  "video",
  "stitch",
  "extractFrame",
  "output"
] as const;
export type WorkflowNodeType = (typeof NODE_TYPES)[number];

export type WorkflowNode = {
  id: string;
  type: WorkflowNodeType;
  position: { x: number; y: number };
  data: {
    label: string;
    config: Record<string, unknown>;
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
  hasSecret: boolean;
  createdAt: string;
  updatedAt: string;
};

export type AssetRecord = {
  id: string;
  kind: "image" | "video" | "audio" | "other";
  name: string;
  storage_path: string;
  mime_type: string;
  size_bytes: string | number;
  width: number | null;
  height: number | null;
  duration_seconds: string | number | null;
  source: string;
  thumbnail_path: string | null;
  run_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
};

