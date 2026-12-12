import { z } from "zod";
import { NODE_TYPES, type WorkflowEdge, type WorkflowGraph, type WorkflowNode, type WorkflowNodeType } from "./types";

const PositionSchema = z.object({ x: z.number(), y: z.number() });
const NodeSchema = z.object({
  id: z.string().min(1).max(120),
  type: z.enum(NODE_TYPES),
  position: PositionSchema,
  data: z.object({
    label: z.string().max(120).default("Node"),
    config: z.record(z.string(), z.unknown()).default({})
  })
});

const EdgeSchema = z.object({
  id: z.string().min(1).max(160),
  source: z.string().min(1),
  sourceHandle: z.string().nullish(),
  target: z.string().min(1),
  targetHandle: z.string().nullish(),
  animated: z.boolean().optional()
});

export const GraphSchema = z
  .object({
    nodes: z.array(NodeSchema).max(300),
    edges: z.array(EdgeSchema).max(1000)
  })
  .superRefine((graph, ctx) => {
    const ids = new Set<string>();
    for (const node of graph.nodes) {
      if (ids.has(node.id)) {
        ctx.addIssue({ code: "custom", message: `Duplicate node id: ${node.id}`, path: ["nodes"] });
      }
      ids.add(node.id);
    }
    for (const edge of graph.edges) {
      if (!ids.has(edge.source) || !ids.has(edge.target)) {
        ctx.addIssue({ code: "custom", message: `Edge references a missing node: ${edge.id}`, path: ["edges"] });
      }
      if (edge.source === edge.target) {
        ctx.addIssue({ code: "custom", message: `Self-loop edges are not allowed: ${edge.id}`, path: ["edges"] });
      }
      const targetNode = graph.nodes.find((node) => node.id === edge.target);
      if (targetNode) {
        const handles = NODE_DEFINITIONS[targetNode.type].inputs.map((port) => port.id);
        if (edge.targetHandle && !handles.includes(edge.targetHandle)) {
          ctx.addIssue({
            code: "custom",
            message: `Unknown input "${edge.targetHandle}" for ${targetNode.type}`,
            path: ["edges"]
          });
        }
      }
    }
    if (hasCycle(graph)) {
      ctx.addIssue({ code: "custom", message: "Workflow graph contains a cycle", path: ["edges"] });
    }
  });

export type NodePort = {
  id: string;
  label: string;
  dataType: "text" | "image" | "video";
  multiple?: boolean;
};

export const NODE_DEFINITIONS: Record<
  WorkflowNodeType,
  {
    label: string;
    description: string;
    color: string;
    inputs: NodePort[];
    outputs: NodePort[];
  }
> = {
  prompt: {
    label: "文本提示",
    description: "定义或组合视频生成提示词",
    color: "#f4c95d",
    inputs: [],
    outputs: [{ id: "text", label: "Prompt", dataType: "text" }]
  },
  imageInput: {
    label: "图片输入",
    description: "上传素材或以 URL 提供参考图",
    color: "#56cfe1",
    inputs: [],
    outputs: [{ id: "image", label: "Image", dataType: "image" }]
  },
  video: {
    label: "视频生成",
    description: "调用已连接的视频模型 API",
    color: "#c6ff4a",
    inputs: [
      { id: "prompt", label: "Prompt", dataType: "text" },
      { id: "image", label: "Image", dataType: "image" }
    ],
    outputs: [{ id: "video", label: "Video", dataType: "video" }]
  },
  stitch: {
    label: "视频拼接",
    description: "用 ffmpeg 顺序合成多段视频",
    color: "#b692ff",
    inputs: [{ id: "video", label: "Clips", dataType: "video", multiple: true }],
    outputs: [{ id: "video", label: "Video", dataType: "video" }]
  },
  extractFrame: {
    label: "视频抽帧",
    description: "从指定时间点提取一帧图片",
    color: "#ff8a65",
    inputs: [{ id: "video", label: "Video", dataType: "video" }],
    outputs: [{ id: "image", label: "Frame", dataType: "image" }]
  },
  output: {
    label: "输出",
    description: "把生成结果登记到资产库",
    color: "#75e6a4",
    inputs: [
      { id: "video", label: "Video", dataType: "video" },
      { id: "image", label: "Image", dataType: "image" }
    ],
    outputs: []
  }
};

export type WorkflowTemplate = "blank" | "text-to-video" | "image-to-video" | "multi-shot";

export const WORKFLOW_TEMPLATES: { id: WorkflowTemplate; name: string; description: string }[] = [
  { id: "blank", name: "空白画布", description: "从零搭建节点工作流" },
  { id: "text-to-video", name: "文生视频", description: "提示词 → 视频模型 → 输出" },
  { id: "image-to-video", name: "图生视频", description: "参考图 + 提示词 → 视频模型" },
  { id: "multi-shot", name: "多镜头拼接", description: "两段生成结果自动拼接为成片" }
];

function node(
  id: string,
  type: WorkflowNodeType,
  x: number,
  y: number,
  label: string,
  config: Record<string, unknown> = {}
): WorkflowNode {
  return { id, type, position: { x, y }, data: { label, config } };
}

function edge(source: string, target: string, targetHandle: string, sourceHandle = "out"): WorkflowEdge {
  const normalizedSourceHandle =
    sourceHandle === "out" ? (source.startsWith("prompt") ? "text" : source.startsWith("image") ? "image" : "video") : sourceHandle;
  return {
    id: `${source}-${target}-${targetHandle}`,
    source,
    sourceHandle: normalizedSourceHandle,
    target,
    targetHandle
  };
}

export function createWorkflowGraph(template: WorkflowTemplate = "blank"): WorkflowGraph {
  if (template === "blank") return { nodes: [], edges: [] };

  if (template === "text-to-video") {
    return {
      nodes: [
        node("prompt-1", "prompt", 40, 180, "视频提示词", {
          text: "A cinematic macro shot of rain falling on neon-lit city streets, slow camera push-in, shallow depth of field"
        }),
        node("video-1", "video", 390, 140, "视频生成", {
          providerId: "",
          model: "",
          duration: 5,
          aspectRatio: "16:9",
          resolution: "720p",
          negativePrompt: "",
          seed: "",
          extra: {}
        }),
        node("output-1", "output", 750, 190, "最终输出", { filename: "shot-01" })
      ],
      edges: [
        edge("prompt-1", "video-1", "prompt"),
        edge("video-1", "output-1", "video")
      ]
    };
  }

  if (template === "image-to-video") {
    return {
      nodes: [
        node("image-1", "imageInput", 40, 40, "参考图", { assetId: "", url: "" }),
        node("prompt-1", "prompt", 40, 330, "运动提示词", {
          text: "The subject turns toward camera as soft window light moves across the frame, subtle handheld camera motion"
        }),
        node("video-1", "video", 390, 140, "视频生成", {
          providerId: "",
          model: "",
          duration: 5,
          aspectRatio: "16:9",
          resolution: "720p",
          negativePrompt: "",
          seed: "",
          extra: {}
        }),
        node("output-1", "output", 750, 190, "最终输出", { filename: "image-to-video" })
      ],
      edges: [
        edge("prompt-1", "video-1", "prompt"),
        edge("image-1", "video-1", "image"),
        edge("video-1", "output-1", "video")
      ]
    };
  }

  return {
    nodes: [
      node("prompt-1", "prompt", 20, 40, "镜头 A", {
        text: "Wide establishing shot of a futuristic train crossing a desert at sunrise, anamorphic lens"
      }),
      node("prompt-2", "prompt", 20, 340, "镜头 B", {
        text: "Close-up of the train rushing past, dust and lens flares, cinematic motion blur"
      }),
      node("video-1", "video", 350, 20, "生成镜头 A", {
        providerId: "", model: "", duration: 5, aspectRatio: "16:9", resolution: "720p", extra: {}
      }),
      node("video-2", "video", 350, 320, "生成镜头 B", {
        providerId: "", model: "", duration: 5, aspectRatio: "16:9", resolution: "720p", extra: {}
      }),
      node("stitch-1", "stitch", 690, 170, "拼接成片", { width: 1280, height: 720, fps: 24 }),
      node("output-1", "output", 980, 180, "最终输出", { filename: "multi-shot" })
    ],
    edges: [
      edge("prompt-1", "video-1", "prompt"),
      edge("prompt-2", "video-2", "prompt"),
      edge("video-1", "stitch-1", "video"),
      edge("video-2", "stitch-1", "video"),
      edge("stitch-1", "output-1", "video")
    ]
  };
}

function hasCycle(graph: WorkflowGraph) {
  const adjacency = new Map<string, string[]>();
  for (const node of graph.nodes) adjacency.set(node.id, []);
  for (const edge of graph.edges) adjacency.get(edge.source)?.push(edge.target);
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string): boolean => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    for (const next of adjacency.get(id) ?? []) {
      if (visit(next)) return true;
    }
    visiting.delete(id);
    visited.add(id);
    return false;
  };
  return graph.nodes.some((item) => visit(item.id));
}

export function executionPlan(graph: WorkflowGraph): WorkflowNode[] {
  const byId = new Map(graph.nodes.map((item) => [item.id, item]));
  const outgoing = new Set(graph.edges.map((edge) => edge.source));
  const roots = graph.nodes.filter((item) => item.type === "output");
  const terminals = roots.length ? roots : graph.nodes.filter((item) => !outgoing.has(item.id));
  const ordered: WorkflowNode[] = [];
  const visited = new Set<string>();
  const visit = (id: string) => {
    if (visited.has(id)) return;
    for (const edge of graph.edges.filter((item) => item.target === id)) {
      visit(edge.source);
    }
    visited.add(id);
    const item = byId.get(id);
    if (item) ordered.push(item);
  };
  terminals.forEach((item) => visit(item.id));
  return ordered;
}

export function incomingFor(graph: WorkflowGraph, nodeId: string, handle: string) {
  const ids = graph.edges
    .filter((edge) => edge.target === nodeId && edge.targetHandle === handle)
    .map((edge) => edge.source);
  return ids;
}


