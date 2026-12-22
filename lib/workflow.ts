import { z } from "zod";
import {
  NODE_DATA_TYPES,
  NODE_TYPES,
  type NodeDataType,
  type NodeExtraPorts,
  type NodePort,
  type WorkflowEdge,
  type WorkflowGraph,
  type WorkflowNode,
  type WorkflowNodeType
} from "./types";

export type { NodePort } from "./types";

export const MAX_EXTRA_INPUT_PORTS = 6;
export const MAX_EXTRA_OUTPUT_PORTS = 6;

const PositionSchema = z.object({ x: z.number(), y: z.number() });
const NodePortSchema = z.object({
  id: z.string().min(1).max(80),
  label: z.string().min(1).max(80),
  dataType: z.enum(NODE_DATA_TYPES),
  multiple: z.boolean().optional()
});
const ExtraPortsSchema = z
  .object({
    inputs: z.array(NodePortSchema).max(MAX_EXTRA_INPUT_PORTS).optional(),
    outputs: z.array(NodePortSchema).max(MAX_EXTRA_OUTPUT_PORTS).optional()
  })
  .optional();
const NodeSchema = z.object({
  id: z.string().min(1).max(120),
  type: z.enum(NODE_TYPES),
  position: PositionSchema,
  data: z.object({
    label: z.string().max(120).default("Node"),
    config: z.record(z.string(), z.unknown()).default({}),
    extraPorts: ExtraPortsSchema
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

const GraphBaseSchema = z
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
      const basePorts = NODE_DEFINITIONS[node.type];
      for (const side of ["inputs", "outputs"] as const) {
        const baseIds = new Set(basePorts[side].map((port) => port.id));
        const seenExtra = new Set<string>();
        for (const port of node.data.extraPorts?.[side] ?? []) {
          if (baseIds.has(port.id) || seenExtra.has(port.id)) {
            ctx.addIssue({
              code: "custom",
              message: `Duplicate ${side === "inputs" ? "input" : "output"} port id "${port.id}" for ${node.type}`,
              path: ["nodes"]
            });
          }
          seenExtra.add(port.id);
        }
      }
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
        const handles = getNodePorts(targetNode.type, targetNode.data.extraPorts).inputs.map((port) => port.id);
        if (edge.targetHandle && !handles.includes(edge.targetHandle)) {
          ctx.addIssue({
            code: "custom",
            message: `Unknown input "${edge.targetHandle}" for ${targetNode.type}`,
            path: ["edges"]
          });
        }
      }
      const sourceNode = graph.nodes.find((node) => node.id === edge.source);
      if (sourceNode && edge.sourceHandle) {
        const handles = getNodePorts(sourceNode.type, sourceNode.data.extraPorts).outputs.map((port) => port.id);
        if (!handles.includes(edge.sourceHandle)) {
          ctx.addIssue({
            code: "custom",
            message: `Unknown output "${edge.sourceHandle}" for ${sourceNode.type}`,
            path: ["edges"]
          });
        }
      }
    }
    if (hasCycle(graph)) {
      ctx.addIssue({ code: "custom", message: "Workflow graph contains a cycle", path: ["edges"] });
    }
  });

function normalizeLegacyGraphInput(input: unknown): unknown {
  try {
    if (!input || typeof input !== "object" || Array.isArray(input)) return input;
    const graph = input as { nodes?: unknown; edges?: unknown };
    if (!Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) return input;
    const nodes = graph.nodes.filter(
      (node): node is { id?: unknown; type?: unknown; data?: { extraPorts?: NodeExtraPorts } } =>
        Boolean(node) && typeof node === "object" && !Array.isArray(node)
    );
    const byId = new Map<string, (typeof nodes)[number]>();
    for (const node of nodes) {
      if (typeof node.id === "string") byId.set(node.id, node);
    }
    const edges = graph.edges.map((rawEdge) => {
      if (!rawEdge || typeof rawEdge !== "object" || Array.isArray(rawEdge)) return rawEdge;
      const edge = rawEdge as { source?: unknown; target?: unknown; sourceHandle?: unknown; targetHandle?: unknown; [key: string]: unknown };
      const source = typeof edge.source === "string" ? byId.get(edge.source) : undefined;
      if (!source || typeof source.type !== "string" || !(source.type in NODE_DEFINITIONS)) return rawEdge;
      const sourceType = source.type as WorkflowNodeType;
      const outputs = getNodePorts(sourceType, source.data?.extraPorts).outputs;
      if (!edge.sourceHandle || outputs.some((port) => port.id === edge.sourceHandle)) return rawEdge;
      const target = typeof edge.target === "string" ? byId.get(edge.target) : undefined;
      const targetInputs =
        target && typeof target.type === "string" && target.type in NODE_DEFINITIONS
          ? getNodePorts(target.type as WorkflowNodeType, target.data?.extraPorts).inputs
          : [];
      const targetPort = targetInputs.find((port) => port.id === edge.targetHandle);
      const replacement = (targetPort && outputs.find((port) => port.dataType === targetPort.dataType)) || outputs[0];
      if (!replacement) return rawEdge;
      return { ...edge, sourceHandle: replacement.id };
    });
    return { ...graph, edges };
  } catch {
    // Let the schema report malformed values instead of throwing from preprocessing.
    return input;
  }
}

// Older built-in templates serialized a few source handles by the wrong type
// (for example image-1 referenced "video"). The worker routes by target handle
// and ignores sourceHandle, so normalize those legacy edges before validating.
export const GraphSchema = z.preprocess(normalizeLegacyGraphInput, GraphBaseSchema);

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
    description: "定义或组合生成提示词",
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
  imageGen: {
    label: "图片生成",
    description: "调用文生图 / 图生图模型",
    color: "#38bdf8",
    inputs: [
      { id: "prompt", label: "Prompt", dataType: "text", multiple: true },
      { id: "image", label: "Reference", dataType: "image" }
    ],
    outputs: [{ id: "image", label: "Image", dataType: "image" }]
  },
  videoInput: {
    label: "视频输入",
    description: "从资产库或公网 URL 引入已有视频",
    color: "#22d3ee",
    inputs: [],
    outputs: [{ id: "video", label: "Video", dataType: "video" }]
  },
  audioInput: {
    label: "音频输入",
    description: "背景音乐、旁白或环境音",
    color: "#7dd3fc",
    inputs: [],
    outputs: [{ id: "audio", label: "Audio", dataType: "audio" }]
  },
  video: {
    label: "视频生成",
    description: "调用已连接的视频模型 API",
    color: "#c6ff4a",
    inputs: [
      { id: "prompt", label: "Prompt", dataType: "text", multiple: true },
      { id: "image", label: "Image", dataType: "image" }
    ],
    outputs: [{ id: "video", label: "Video", dataType: "video" }]
  },
  edit: {
    label: "视频剪辑",
    description: "裁剪、变速、调音与转场时间线",
    color: "#ffb86b",
    inputs: [
      { id: "video", label: "Clips", dataType: "video", multiple: true },
      { id: "audio", label: "Audio", dataType: "audio" }
    ],
    outputs: [{ id: "video", label: "Video", dataType: "video" }]
  },
  camera: {
    label: "运镜设计",
    description: "3D 预演台设计机位、轨迹与镜头运动",
    color: "#ff7ab6",
    inputs: [{ id: "video", label: "Video", dataType: "video" }],
    outputs: [{ id: "video", label: "Video", dataType: "video" }]
  },
  stitch: {
    label: "视频拼接",
    description: "手动控制画布、编码、转场与音轨",
    color: "#b692ff",
    inputs: [
      { id: "video", label: "Clips", dataType: "video", multiple: true },
      { id: "audio", label: "Music", dataType: "audio" }
    ],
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
      { id: "video", label: "Video", dataType: "video", multiple: true },
      { id: "image", label: "Image", dataType: "image", multiple: true },
      { id: "audio", label: "Audio", dataType: "audio", multiple: true }
    ],
    outputs: []
  }
};

export type PortSide = "inputs" | "outputs";

export const NODE_DATA_TYPE_LABELS: Record<NodeDataType, string> = {
  text: "文本",
  image: "图片",
  video: "视频",
  audio: "音频"
};

const NODE_PORT_LABELS: Record<NodeDataType, string> = {
  text: "Text",
  image: "Image",
  video: "Video",
  audio: "Audio"
};

export function getNodePorts(nodeType: WorkflowNodeType, extraPorts?: NodeExtraPorts | null) {
  const definition = NODE_DEFINITIONS[nodeType];
  return {
    inputs: [...definition.inputs, ...(extraPorts?.inputs ?? [])],
    outputs: [...definition.outputs, ...(extraPorts?.outputs ?? [])]
  };
}

const EXTRA_INPUT_DATA_TYPES: Partial<Record<WorkflowNodeType, NodeDataType[]>> = {
  imageGen: ["text"],
  video: ["text"],
  edit: ["video"],
  stitch: ["video"],
  output: ["video", "image", "audio"]
};

export function allowedExtraInputDataTypes(nodeType: WorkflowNodeType): NodeDataType[] {
  return EXTRA_INPUT_DATA_TYPES[nodeType] ?? [];
}

export function canCustomizeNodeInputs(nodeType: WorkflowNodeType) {
  return allowedExtraInputDataTypes(nodeType).length > 0;
}

export function canCustomizeNodeOutputs(nodeType: WorkflowNodeType) {
  return NODE_DEFINITIONS[nodeType].outputs.length > 0;
}

export function defaultExtraInputDataType(nodeType: WorkflowNodeType): NodeDataType {
  return allowedExtraInputDataTypes(nodeType)[0] ?? NODE_DEFINITIONS[nodeType].inputs[0]?.dataType ?? "text";
}

function nextExtraPortLabel(
  nodeType: WorkflowNodeType,
  side: PortSide,
  dataType: NodeDataType,
  extraPorts: NodeExtraPorts | null | undefined,
  ignoreId?: string
) {
  const base = NODE_DEFINITIONS[nodeType][side];
  const current = (extraPorts?.[side] ?? []).filter((port) => port.id !== ignoreId);
  const used = new Set([...base, ...current].map((port) => port.label));
  const root = base.find((port) => port.dataType === dataType)?.label ?? NODE_PORT_LABELS[dataType];
  let index = 2;
  while (used.has(`${root} ${index}`)) index += 1;
  return `${root} ${index}`;
}

export function createExtraPort(
  nodeType: WorkflowNodeType,
  side: PortSide,
  dataType: NodeDataType,
  extraPorts?: NodeExtraPorts | null
): NodePort {
  const prefix = side === "inputs" ? "in-extra-" : "out-extra-";
  const existingIds = new Set(getNodePorts(nodeType, extraPorts)[side].map((port) => port.id));
  let index = 1;
  while (existingIds.has(`${prefix}${index}`)) index += 1;
  return {
    id: `${prefix}${index}`,
    label: nextExtraPortLabel(nodeType, side, dataType, extraPorts),
    dataType
  };
}

export function changeExtraPortDataType(
  nodeType: WorkflowNodeType,
  side: PortSide,
  extraPorts: NodeExtraPorts | null | undefined,
  portId: string,
  dataType: NodeDataType
): NodePort[] {
  return (extraPorts?.[side] ?? []).map((port) =>
    port.id === portId
      ? { ...port, dataType, label: nextExtraPortLabel(nodeType, side, dataType, extraPorts, portId) }
      : port
  );
}

export type WorkflowTemplate =
  | "blank"
  | "text-to-video"
  | "image-to-video"
  | "image-generation"
  | "multi-shot"
  | "camera-move";

export const WORKFLOW_TEMPLATES: { id: WorkflowTemplate; name: string; description: string }[] = [
  { id: "blank", name: "空白画布", description: "从零搭建节点工作流" },
  { id: "text-to-video", name: "文生视频", description: "提示词 → 视频模型 → 输出" },
  { id: "image-to-video", name: "图生视频", description: "参考图 + 提示词 → 视频模型" },
  { id: "image-generation", name: "图片生成", description: "提示词 → 图片模型 → 输出" },
  { id: "multi-shot", name: "多镜头剪辑", description: "多段视频生成后剪辑、转场与音轨合成" },
  { id: "camera-move", name: "3D 运镜", description: "生成视频后进入 3D 预演台设计镜头运动" }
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

function sourceHandleFor(source: string, sourceHandle?: string) {
  if (sourceHandle && sourceHandle !== "auto") return sourceHandle;
  if (source.startsWith("prompt")) return "text";
  if (source.startsWith("imageInput") || source.startsWith("imageGen") || source.startsWith("extractFrame") || source.startsWith("image-")) return "image";
  if (source.startsWith("audioInput") || source.startsWith("audio-")) return "audio";
  if (source.startsWith("videoInput") || source.startsWith("video-")) return "video";
  return "video";
}

function edge(source: string, target: string, targetHandle: string, sourceHandle = "auto"): WorkflowEdge {
  return {
    id: `${source}-${target}-${targetHandle}`,
    source,
    sourceHandle: sourceHandleFor(source, sourceHandle),
    target,
    targetHandle
  };
}

function videoConfig(overrides: Record<string, unknown> = {}) {
  return {
    providerId: "",
    model: "",
    prompt: "",
    negativePrompt: "",
    duration: 5,
    aspectRatio: "16:9",
    resolution: "720p",
    seed: "",
    count: 1,
    cameraPreset: "none",
    cameraIntensity: 5,
    cameraDescription: "",
    characterIds: [],
    whiteModelId: "",
    referenceSource: "auto",
    extra: {},
    endpointOverride: {},
    requestBodyOverride: "",
    ...overrides
  };
}

function imageConfig(overrides: Record<string, unknown> = {}) {
  return {
    providerId: "",
    model: "",
    prompt: "",
    negativePrompt: "",
    aspectRatio: "1:1",
    resolution: "1024",
    width: 1024,
    height: 1024,
    seed: "",
    count: 1,
    extra: {},
    endpointOverride: {},
    requestBodyOverride: "",
    ...overrides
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
        node("video-1", "video", 390, 140, "视频生成", videoConfig()),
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
        node("video-1", "video", 390, 140, "视频生成", videoConfig()),
        node("output-1", "output", 750, 190, "最终输出", { filename: "image-to-video" })
      ],
      edges: [
        edge("prompt-1", "video-1", "prompt"),
        edge("image-1", "video-1", "image"),
        edge("video-1", "output-1", "video")
      ]
    };
  }

  if (template === "image-generation") {
    return {
      nodes: [
        node("prompt-1", "prompt", 40, 180, "图片提示词", {
          text: "Editorial product photograph, soft studio light, premium materials, restrained color palette"
        }),
        node("imageGen-1", "imageGen", 390, 140, "图片生成", imageConfig()),
        node("output-1", "output", 750, 190, "图片输出", { filename: "key-visual" })
      ],
      edges: [
        edge("prompt-1", "imageGen-1", "prompt"),
        edge("imageGen-1", "output-1", "image")
      ]
    };
  }

  if (template === "camera-move") {
    return {
      nodes: [
        node("prompt-1", "prompt", 30, 160, "镜头提示词", {
          text: "A lone figure standing in a vast concrete hall, cinematic volumetric light, slow dolly-in"
        }),
        node("video-1", "video", 340, 120, "生成镜头", videoConfig({ cameraPreset: "dolly-in", cameraIntensity: 6 })),
        node("camera-1", "camera", 650, 160, "3D 运镜", {
          preset: "dolly-in",
          duration: 5,
          easing: "easeInOut",
          intensity: 6,
          keyframes: []
        }),
        node("output-1", "output", 960, 180, "最终输出", { filename: "camera-move" })
      ],
      edges: [
        edge("prompt-1", "video-1", "prompt"),
        edge("video-1", "camera-1", "video"),
        edge("camera-1", "output-1", "video")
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
      node("video-1", "video", 350, 20, "生成镜头 A", videoConfig()),
      node("video-2", "video", 350, 320, "生成镜头 B", videoConfig()),
      node("audio-1", "audioInput", 350, 600, "背景音乐", { assetId: "", url: "", volume: 0.8, loop: true }),
      node("stitch-1", "stitch", 690, 180, "剪辑成片", {
        width: 1280,
        height: 720,
        fps: 24,
        fit: "contain",
        background: "#000000",
        transition: "fade",
        transitionDuration: 0.5,
        audioMode: "concat",
        audioVolume: 1,
        musicVolume: 0.35,
        normalizeAudio: true,
        fadeIn: 0,
        fadeOut: 0,
        videoCodec: "libx264",
        preset: "medium",
        crf: 18,
        pixelFormat: "yuv420p",
        audioCodec: "aac",
        audioBitrate: "192k",
        sampleRate: 48000,
        channels: 2,
        faststart: true
      }),
      node("output-1", "output", 980, 190, "最终输出", { filename: "multi-shot" })
    ],
    edges: [
      edge("prompt-1", "video-1", "prompt"),
      edge("prompt-2", "video-2", "prompt"),
      edge("video-1", "stitch-1", "video"),
      edge("video-2", "stitch-1", "video"),
      edge("audio-1", "stitch-1", "audio"),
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

/** Counts reachable generation nodes, not the provider's billable units. */
export function generationSummary(graph: WorkflowGraph) {
  const plan = executionPlan(graph);
  const videos = plan.filter(n => n.type === "video");
  const imageNodes = plan.filter(n => n.type === "imageGen").length;
  const videoSeconds = videos.reduce((sum, n) => sum + Math.max(0, Number(n.data.config.duration) || 0), 0);
  return { videoNodes: videos.length, imageNodes, videoSeconds, generationNodes: videos.length + imageNodes };
}

export function incomingFor(graph: WorkflowGraph, nodeId: string, handle: string) {
  const ids = graph.edges
    .filter((edge) => edge.target === nodeId && edge.targetHandle === handle)
    .map((edge) => edge.source);
  return ids;
}
