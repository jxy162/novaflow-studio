import { randomUUID } from "node:crypto";
import dagre from "@dagrejs/dagre";
import { z } from "zod";
import { NODE_DEFAULT_CONFIG } from "@/lib/node-defaults";
import {
  GraphSchema,
  NODE_DEFINITIONS,
  getNodePorts
} from "@/lib/workflow";
import { NODE_TYPES, type WorkflowEdge, type WorkflowGraph, type WorkflowNode, type WorkflowNodeType } from "@/lib/types";

export class AgentOperationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AgentOperationError";
  }
}

const NodePositionSchema = z.object({ x: z.number(), y: z.number() });

export const AgentWorkflowOperationSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("add_node"),
    nodeType: z.enum(NODE_TYPES),
    nodeId: z.string().min(1).max(100).optional(),
    label: z.string().max(120).optional(),
    position: NodePositionSchema.optional(),
    config: z.record(z.string(), z.unknown()).optional()
  }),
  z.object({
    type: z.literal("update_node"),
    nodeId: z.string().min(1),
    label: z.string().max(120).optional(),
    position: NodePositionSchema.optional(),
    config: z.record(z.string(), z.unknown()).optional(),
    replaceConfig: z.boolean().optional()
  }),
  z.object({
    type: z.literal("remove_node"),
    nodeId: z.string().min(1)
  }),
  z.object({
    type: z.literal("connect"),
    source: z.string().min(1),
    target: z.string().min(1),
    sourceHandle: z.string().optional(),
    targetHandle: z.string().optional(),
    edgeId: z.string().min(1).max(160).optional()
  }),
  z.object({
    type: z.literal("disconnect"),
    edgeId: z.string().optional(),
    source: z.string().optional(),
    target: z.string().optional(),
    sourceHandle: z.string().optional(),
    targetHandle: z.string().optional()
  }),
  z.object({ type: z.literal("auto_layout") })
]);

export type AgentWorkflowOperation = z.infer<typeof AgentWorkflowOperationSchema>;
export const AgentWorkflowOperationsSchema = z.array(AgentWorkflowOperationSchema).min(1).max(60);

function nodeWidth(node: WorkflowNode) {
  return 248;
}

function nodeHeight(node: WorkflowNode) {
  if (node.type === "camera") return 370;
  if (node.type === "edit" || node.type === "stitch") return 320;
  return 190;
}

export function layoutWorkflowGraph(graph: WorkflowGraph): WorkflowGraph {
  const layout = new dagre.graphlib.Graph();
  layout.setDefaultEdgeLabel(() => ({}));
  layout.setGraph({ rankdir: "LR", nodesep: 55, ranksep: 105, marginx: 60, marginy: 60 });
  for (const node of graph.nodes) {
    layout.setNode(node.id, { width: nodeWidth(node), height: nodeHeight(node) });
  }
  for (const edge of graph.edges) layout.setEdge(edge.source, edge.target);
  dagre.layout(layout);
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      const placed = layout.node(node.id);
      if (!placed) return node;
      return {
        ...node,
        position: {
          x: Math.round(placed.x - nodeWidth(node) / 2),
          y: Math.round(placed.y - nodeHeight(node) / 2)
        }
      };
    })
  };
}

function nextNodePosition(graph: WorkflowGraph): { x: number; y: number } {
  if (!graph.nodes.length) return { x: 80, y: 120 };
  const maxX = Math.max(...graph.nodes.map((node) => node.position.x));
  const minY = Math.min(...graph.nodes.map((node) => node.position.y));
  return { x: maxX + 330, y: minY };
}

export function applyWorkflowOperations(baseGraph: WorkflowGraph, operations: AgentWorkflowOperation[]): {
  graph: WorkflowGraph;
  summary: string[];
} {
  let graph: WorkflowGraph = structuredClone(baseGraph);
  const summary: string[] = [];
  for (const operation of operations) {
    if (operation.type === "add_node") {
      const id = operation.nodeId?.trim() || `${operation.nodeType}-${randomUUID().slice(0, 8)}`;
      if (graph.nodes.some((node) => node.id === id)) throw new AgentOperationError(`节点 ID 已存在：${id}`);
      if (id.length > 120) throw new AgentOperationError("节点 ID 不能超过 120 个字符");
      const node: WorkflowNode = {
        id,
        type: operation.nodeType,
        position: operation.position || nextNodePosition(graph),
        data: {
          label: operation.label?.trim() || NODE_DEFINITIONS[operation.nodeType].label,
          config: {
            ...(structuredClone(NODE_DEFAULT_CONFIG[operation.nodeType]) as Record<string, unknown>),
            ...(operation.config || {})
          }
        }
      };
      graph.nodes.push(node);
      summary.push(`添加节点 ${id}（${NODE_DEFINITIONS[operation.nodeType].label}）`);
    } else if (operation.type === "update_node") {
      const node = graph.nodes.find((item) => item.id === operation.nodeId);
      if (!node) throw new AgentOperationError(`节点不存在：${operation.nodeId}`);
      if (operation.label !== undefined) node.data.label = operation.label.trim() || node.data.label;
      if (operation.position) node.position = operation.position;
      if (operation.config) {
        node.data.config = operation.replaceConfig
          ? (structuredClone(operation.config) as Record<string, unknown>)
          : { ...node.data.config, ...operation.config };
      }
      summary.push(`更新节点 ${operation.nodeId}`);
    } else if (operation.type === "remove_node") {
      if (!graph.nodes.some((node) => node.id === operation.nodeId)) {
        throw new AgentOperationError(`节点不存在：${operation.nodeId}`);
      }
      graph.nodes = graph.nodes.filter((node) => node.id !== operation.nodeId);
      graph.edges = graph.edges.filter((edge) => edge.source !== operation.nodeId && edge.target !== operation.nodeId);
      summary.push(`移除节点 ${operation.nodeId}`);
    } else if (operation.type === "connect") {
      const sourceNode = graph.nodes.find((node) => node.id === operation.source);
      const targetNode = graph.nodes.find((node) => node.id === operation.target);
      if (!sourceNode) throw new AgentOperationError(`源节点不存在：${operation.source}`);
      if (!targetNode) throw new AgentOperationError(`目标节点不存在：${operation.target}`);
      if (sourceNode.id === targetNode.id) throw new AgentOperationError("不能把节点连接到自身");
      const sourcePorts = getNodePorts(sourceNode.type, sourceNode.data.extraPorts).outputs;
      const targetPorts = getNodePorts(targetNode.type, targetNode.data.extraPorts).inputs;
      let sourcePort = operation.sourceHandle ? sourcePorts.find((port) => port.id === operation.sourceHandle) : undefined;
      let targetPort = operation.targetHandle ? targetPorts.find((port) => port.id === operation.targetHandle) : undefined;
      if (operation.sourceHandle && !sourcePort) throw new AgentOperationError(`源节点 ${sourceNode.id} 没有输出端口 ${operation.sourceHandle}`);
      if (operation.targetHandle && !targetPort) throw new AgentOperationError(`目标节点 ${targetNode.id} 没有输入端口 ${operation.targetHandle}`);
      if (!sourcePort && targetPort) sourcePort = sourcePorts.find((port) => port.dataType === targetPort?.dataType);
      if (!targetPort && sourcePort) targetPort = targetPorts.find((port) => port.dataType === sourcePort?.dataType);
      if (!sourcePort || !targetPort) {
        const sourceTypes = sourcePorts.map((port) => `${port.id}:${port.dataType}`).join(", ") || "无";
        const targetTypes = targetPorts.map((port) => `${port.id}:${port.dataType}`).join(", ") || "无";
        throw new AgentOperationError(`无法匹配端口；${sourceNode.id} 输出 [${sourceTypes}]，${targetNode.id} 输入 [${targetTypes}]`);
      }
      if (sourcePort.dataType !== targetPort.dataType) {
        throw new AgentOperationError(`端口数据类型不匹配：${sourcePort.id}(${sourcePort.dataType}) → ${targetPort.id}(${targetPort.dataType})`);
      }
      const duplicate = graph.edges.some(
        (edge) =>
          edge.source === operation.source &&
          edge.target === operation.target &&
          edge.sourceHandle === sourcePort?.id &&
          edge.targetHandle === targetPort?.id
      );
      if (duplicate) throw new AgentOperationError("这条连接已经存在");
      if (
        !targetPort.multiple &&
        graph.edges.some((edge) => edge.target === operation.target && edge.targetHandle === targetPort?.id)
      ) {
        throw new AgentOperationError(`输入端口 ${operation.target}.${targetPort.id} 只允许一条连接，请先断开已有连接`);
      }
      const edgeId = operation.edgeId?.trim() || `agent-${operation.source}-${operation.target}-${randomUUID().slice(0, 6)}`.slice(0, 160);
      if (graph.edges.some((edge) => edge.id === edgeId)) throw new AgentOperationError(`边 ID 已存在：${edgeId}`);
      const edge: WorkflowEdge = {
        id: edgeId,
        source: operation.source,
        sourceHandle: sourcePort.id,
        target: operation.target,
        targetHandle: targetPort.id
      };
      graph.edges.push(edge);
      summary.push(`连接 ${operation.source}.${sourcePort.id} → ${operation.target}.${targetPort.id}`);
    } else if (operation.type === "disconnect") {
      const before = graph.edges.length;
      graph.edges = graph.edges.filter((edge) => {
        if (operation.edgeId && edge.id === operation.edgeId) return false;
        if (operation.source && edge.source !== operation.source) return true;
        if (operation.target && edge.target !== operation.target) return true;
        if (operation.sourceHandle && edge.sourceHandle !== operation.sourceHandle) return true;
        if (operation.targetHandle && edge.targetHandle !== operation.targetHandle) return true;
        return !(operation.edgeId || operation.source || operation.target || operation.sourceHandle || operation.targetHandle);
      });
      if (graph.edges.length === before) {
        const hasSelector = Boolean(operation.edgeId || operation.source || operation.target || operation.sourceHandle || operation.targetHandle);
        if (hasSelector) throw new AgentOperationError("没有找到匹配的连接");
      }
      summary.push(`移除 ${before - graph.edges.length} 条连接`);
    } else if (operation.type === "auto_layout") {
      graph = layoutWorkflowGraph(graph);
      summary.push("自动排列节点");
    }
  }
  const parsed = GraphSchema.safeParse(graph);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("；");
    throw new AgentOperationError(`工作流校验失败：${issues}`);
  }
  return { graph: parsed.data as WorkflowGraph, summary };
}

export function describeWorkflowGraph(graph: WorkflowGraph) {
  return {
    nodeCount: graph.nodes.length,
    edgeCount: graph.edges.length,
    nodes: graph.nodes.map((node) => ({
      id: node.id,
      type: node.type,
      label: node.data.label,
      position: node.position
    })),
    edges: graph.edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      sourceHandle: edge.sourceHandle,
      target: edge.target,
      targetHandle: edge.targetHandle
    }))
  };
}
