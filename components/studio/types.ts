import type { Node } from "@xyflow/react";
import type { NodeExtraPorts, WorkflowNodeType } from "@/lib/types";

export type NodeRunStatus = "idle" | "running" | "success" | "error";

export type StudioNodeData = {
  label: string;
  config: Record<string, unknown>;
  nodeType: WorkflowNodeType;
  extraPorts?: NodeExtraPorts;
  runStatus?: NodeRunStatus;
};

export type StudioNode = Node<StudioNodeData, WorkflowNodeType>;

export type StudioAsset = {
  id: string;
  kind: string;
  name: string;
  url: string;
  thumbnailUrl: string | null;
  mimeType: string;
  width: number | null;
  height: number | null;
  durationSeconds?: number | string | null;
};
