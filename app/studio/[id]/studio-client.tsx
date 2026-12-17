"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import dagre from "@dagrejs/dagre";
import {
  addEdge,
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  useViewport,
  type Connection,
  type Edge,
  type EdgeChange,
  type NodeChange,
  type NodeTypes
} from "@xyflow/react";
import {
  ArrowLeft,
  Bot,
  Check,
  ChevronDown,
  Download,
  Focus,
  LoaderCircle,
  PanelLeft,
  PanelRight,
  Play,
  Redo2,
  Save,
  Share2,
  Terminal,
  Undo2,
  Users,
  WandSparkles,
  X
} from "lucide-react";
import { toast } from "sonner";
import { Logo } from "@/components/layout/logo";
import { Button } from "@/components/ui/button";
import { GraphSchema, NODE_DEFINITIONS, executionPlan, getNodePorts } from "@/lib/workflow";
import { NODE_DEFAULT_CONFIG } from "@/lib/node-defaults";
import { modelSupportsImage, modelSupportsVideo, type NodeExtraPorts, type ProviderPublic, type WorkflowEdge, type WorkflowGraph, type WorkflowNode, type WorkflowNodeType } from "@/lib/types";
import { normalizeClip, type TimelineClipItem } from "@/lib/timeline";
import { cn } from "@/lib/utils";
import { NodePalette } from "@/components/studio/node-palette";
import { NodeInspector } from "@/components/studio/node-inspector";
import { StudioAgentPanel, type AgentSolutionItem } from "@/components/studio/studio-agent-panel";
import { RunConsole, type ActiveRun, type RunLog } from "@/components/studio/run-console";
import { StudioFlowNode, StudioNodeActionsContext } from "@/components/studio/studio-node";
import { ShareDialog } from "@/components/studio/share-dialog";
import type { StudioAsset, StudioNode, StudioNodeData } from "@/components/studio/types";

const nodeTypes = {
  prompt: StudioFlowNode,
  imageInput: StudioFlowNode,
  imageGen: StudioFlowNode,
  videoInput: StudioFlowNode,
  audioInput: StudioFlowNode,
  video: StudioFlowNode,
  edit: StudioFlowNode,
  camera: StudioFlowNode,
  stitch: StudioFlowNode,
  extractFrame: StudioFlowNode,
  output: StudioFlowNode
} satisfies NodeTypes;

type WorkflowProp = {
  id: string;
  name: string;
  description: string;
  graph: WorkflowGraph;
  version: number;
  updatedAt: string;
};

const DEFAULT_CONFIG = NODE_DEFAULT_CONFIG;
const NODE_WIDTH = 248;
const NODE_HEIGHT = 150;
const FLOATING_PANEL_WIDTH = 400;
const FLOATING_PANEL_MAX_HEIGHT = 720;

type IncomingVideoSource = { edgeId: string; sourceId: string; label: string };

function incomingVideoSources(nodeId: string, nodes: StudioNode[], edges: Edge[]): IncomingVideoSource[] {
  const target = nodes.find((node) => node.id === nodeId);
  if (!target) return [];
  const handles = new Set(
    getNodePorts(target.data.nodeType, target.data.extraPorts)
      .inputs.filter((port) => port.dataType === "video")
      .map((port) => port.id)
  );
  return edges.flatMap((edge) => {
    if (edge.target !== nodeId || !edge.targetHandle || !handles.has(edge.targetHandle)) return [];
    const source = nodes.find((node) => node.id === edge.source);
    if (!source) return [];
    const outputs = getNodePorts(source.data.nodeType, source.data.extraPorts).outputs;
    if (!outputs.some((port) => port.dataType === "video")) return [];
    return [{ edgeId: edge.id, sourceId: source.id, label: source.data.label || NODE_DEFINITIONS[source.data.nodeType].label }];
  });
}

function estimateVideoOutputs(nodeId: string, nodes: StudioNode[]): number {
  const node = nodes.find((item) => item.id === nodeId);
  if (node?.data.nodeType === "video") {
    const count = Number(node.data.config.count);
    return Math.max(1, Math.min(4, Math.round(Number.isFinite(count) ? count : 1)));
  }
  return 1;
}

function estimateVideoDuration(
  nodeId: string,
  nodes: StudioNode[],
  edges: Edge[],
  assets: StudioAsset[],
  stack = new Set<string>()
): number {
  if (stack.has(nodeId)) return 5;
  const node = nodes.find((item) => item.id === nodeId);
  if (!node) return 5;
  const nextStack = new Set(stack);
  nextStack.add(nodeId);
  const config = node.data.config || {};

  if (node.data.nodeType === "videoInput") {
    const asset = assets.find((item) => item.id === String(config.assetId || ""));
    const duration = Number(asset?.durationSeconds);
    return Number.isFinite(duration) && duration > 0 ? duration : 5;
  }
  if (node.data.nodeType === "video") {
    const duration = Number(config.duration);
    return Number.isFinite(duration) && duration > 0 ? duration : 5;
  }
  if (node.data.nodeType === "camera") {
    const upstream = incomingVideoSources(nodeId, nodes, edges);
    if (upstream.length) {
      const duration = estimateVideoDuration(upstream[0].sourceId, nodes, edges, assets, nextStack);
      if (Number.isFinite(duration) && duration > 0) return duration;
    }
    const duration = Number(config.duration);
    return Number.isFinite(duration) && duration > 0 ? duration : 5;
  }
  if (node.data.nodeType === "edit" || node.data.nodeType === "stitch") {
    const upstream = incomingVideoSources(nodeId, nodes, edges);
    const clips = Array.isArray(config.clips) ? config.clips : [];
    let total = 0;
    let clipIndex = 0;
    for (const source of upstream) {
      const sourceDuration = estimateVideoDuration(source.sourceId, nodes, edges, assets, nextStack);
      const variantCount = estimateVideoOutputs(source.sourceId, nodes);
      for (let variant = 0; variant < variantCount; variant += 1) {
        const rawClip = clips[clipIndex];
        const clipConfig = rawClip && typeof rawClip === "object" && !Array.isArray(rawClip) ? (rawClip as Record<string, unknown>) : {};
        total += normalizeClip({ key: `${source.edgeId}:${variant}`, label: source.label, sourceDuration, config: clipConfig }).duration;
        clipIndex += 1;
      }
    }
    return total > 0 ? total : 5;
  }
  return 5;
}

function buildTimelineItemsForNode(node: StudioNode, nodes: StudioNode[], edges: Edge[], assets: StudioAsset[]): TimelineClipItem[] {
  const sources = incomingVideoSources(node.id, nodes, edges);
  const clips = Array.isArray(node.data.config.clips) ? node.data.config.clips : [];
  const items: TimelineClipItem[] = [];
  let clipIndex = 0;
  for (const source of sources) {
    const sourceNode = nodes.find((item) => item.id === source.sourceId);
    let thumbnailUrl: string | null | undefined;
    if (sourceNode?.data.nodeType === "videoInput") {
      const asset = assets.find((item) => item.id === String(sourceNode.data.config.assetId || ""));
      thumbnailUrl = asset?.thumbnailUrl ?? null;
    }
    const sourceDuration = estimateVideoDuration(source.sourceId, nodes, edges, assets);
    const variantCount = estimateVideoOutputs(source.sourceId, nodes);
    for (let variant = 0; variant < variantCount; variant += 1) {
      const rawClip = clips[clipIndex];
      const clipConfig = rawClip && typeof rawClip === "object" && !Array.isArray(rawClip) ? (rawClip as Record<string, unknown>) : {};
      items.push({
        key: variantCount > 1 ? `${source.edgeId}::${variant}` : source.edgeId,
        label: variantCount > 1 ? `${source.label} #${variant + 1}` : source.label,
        sourceDuration,
        thumbnailUrl,
        config: clipConfig
      });
      clipIndex += 1;
    }
  }
  return items;
}

function checkConnection(
  connection: Pick<Connection, "source" | "target" | "sourceHandle" | "targetHandle">,
  nodes: StudioNode[],
  edges: Edge[]
): { ok: boolean; reason?: string } {
  if (!connection.source || !connection.target || !connection.sourceHandle || !connection.targetHandle) {
    return { ok: false, reason: "无效的端口连接" };
  }
  if (connection.source === connection.target) return { ok: false, reason: "不能把节点连接到自身" };
  const sourceNode = nodes.find((node) => node.id === connection.source);
  const targetNode = nodes.find((node) => node.id === connection.target);
  if (!sourceNode || !targetNode) return { ok: false, reason: "连接节点不存在" };
  const sourcePort = getNodePorts(sourceNode.data.nodeType, sourceNode.data.extraPorts).outputs.find((port) => port.id === connection.sourceHandle);
  const targetPort = getNodePorts(targetNode.data.nodeType, targetNode.data.extraPorts).inputs.find((port) => port.id === connection.targetHandle);
  if (!sourcePort || !targetPort) return { ok: false, reason: "连接端口不存在" };
  if (sourcePort.dataType !== targetPort.dataType) {
    return { ok: false, reason: `端口数据类型不匹配（${sourcePort.dataType} → ${targetPort.dataType}）` };
  }
  if (!targetPort.multiple && edges.some((edge) => edge.target === connection.target && edge.targetHandle === connection.targetHandle)) {
    return { ok: false, reason: "该输入端口只允许一条连接，请先断开已有连线" };
  }
  return { ok: true };
}

export function StudioClient(props: {
  workflow: WorkflowProp;
  providers: ProviderPublic[];
  initialAssets: StudioAsset[];
  currentUser: { id: string; username: string; name: string; role: string };
  canEdit: boolean;
  accessRole: string;
}) {
  return (
    <ReactFlowProvider>
      <StudioEditor {...props} />
    </ReactFlowProvider>
  );
}

function StudioEditor({
  workflow,
  providers,
  initialAssets,
  currentUser,
  canEdit,
  accessRole
}: {
  workflow: WorkflowProp;
  providers: ProviderPublic[];
  initialAssets: StudioAsset[];
  currentUser: { id: string; username: string; name: string; role: string };
  canEdit: boolean;
  accessRole: string;
}) {
  const initialNodes = useMemo<StudioNode[]>(
    () =>
      workflow.graph.nodes.map((node) => ({
        id: node.id,
        type: node.type,
        position: node.position,
        style: { width: NODE_WIDTH },
        data: {
          label: node.data.label,
          config: node.data.config,
          extraPorts: node.data.extraPorts,
          nodeType: node.type,
          runStatus: "idle"
        }
      })),
    [workflow.graph.nodes]
  );
  const initialEdges = useMemo<Edge[]>(
    () => workflow.graph.edges.map((edge) => decorateEdge(edge)),
    [workflow.graph.edges]
  );
  const [nodes, setNodes, baseOnNodesChange] = useNodesState<StudioNode>(initialNodes);
  const [edges, setEdges, baseOnEdgesChange] = useEdgesState<Edge>(initialEdges);
  const [workflowName, setWorkflowName] = useState(workflow.name);
  const [version, setVersion] = useState(workflow.version);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });
  const [assets, setAssets] = useState(initialAssets);
  const [activeRun, setActiveRun] = useState<ActiveRun | null>(null);
  const [runLogs, setRunLogs] = useState<RunLog[]>([]);
  const [runConsoleOpen, setRunConsoleOpen] = useState(true);
  const [startingRun, setStartingRun] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);
  const [activeEditors, setActiveEditors] = useState<Array<{ id: string; username: string; name: string; cursor_node_id?: string | null }>>([]);
  const remoteVersionRef = useRef(workflow.version);
  const remoteWarningRef = useRef(false);
  const { screenToFlowPosition, fitView, getViewport, setViewport } = useReactFlow();
  const viewport = useViewport();
  const canvasRef = useRef<HTMLElement>(null);
  const preFocusViewportRef = useRef<{ x: number; y: number; zoom: number } | null>(null);
  const selectedNodeIdRef = useRef<string | null>(null);
  const focusedNodeIdRef = useRef<string | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);
  const historyRef = useRef<{ nodes: StudioNode[]; edges: Edge[] }[]>([]);
  const futureRef = useRef<{ nodes: StudioNode[]; edges: Edge[] }[]>([]);
  const revisionRef = useRef(0);
  const savePromiseRef = useRef<Promise<boolean> | null>(null);
  const savedRevisionRef = useRef(0);
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  const workflowNameRef = useRef(workflowName);
  const versionRef = useRef(version);
  const initialRender = useRef(true);
  const lastHistoryTime = useRef(0);

  useEffect(() => { nodesRef.current = nodes; }, [nodes]);
  useEffect(() => { edgesRef.current = edges; }, [edges]);
  useEffect(() => { workflowNameRef.current = workflowName; }, [workflowName]);
  useEffect(() => { versionRef.current = version; }, [version]);
  useEffect(() => { selectedNodeIdRef.current = selectedNodeId; }, [selectedNodeId]);
  useEffect(() => { focusedNodeIdRef.current = focusedNodeId; }, [focusedNodeId]);
  useEffect(() => {
    const element = canvasRef.current;
    if (!element) return;
    const measure = () => setCanvasSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const selectedNode = useMemo(
    () => nodes.find((node) => node.id === selectedNodeId) || null,
    [nodes, selectedNodeId]
  );
  const running = activeRun?.status === "queued" || activeRun?.status === "running";
  const timelineClipsByNode = useMemo(() => {
    const result: Record<string, TimelineClipItem[]> = {};
    for (const node of nodes) {
      if (node.data.nodeType === "edit" || node.data.nodeType === "stitch") {
        result[node.id] = buildTimelineItemsForNode(node, nodes, edges, assets);
      }
    }
    return result;
  }, [assets, edges, nodes]);
  const selectedTimelineClips = selectedNode ? timelineClipsByNode[selectedNode.id] ?? [] : [];
  const incomingVideoCount = selectedTimelineClips.length;
  const selectedHasMultiVideoSource = selectedNode
    ? incomingVideoSources(selectedNode.id, nodes, edges).some((source) => estimateVideoOutputs(source.sourceId, nodes) > 1)
    : false;

  useEffect(() => {
    return () => eventSourceRef.current?.close();
  }, []);

  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (dirty) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  const markChanged = useCallback(() => {
    revisionRef.current += 1;
    setDirty(true);
    setSaveState("saved");
  }, []);

  const pushHistory = useCallback(
    (force = false) => {
      const now = Date.now();
      if (!force && now - lastHistoryTime.current < 350) return;
      lastHistoryTime.current = now;
      historyRef.current.push({
        nodes: structuredClone(nodesRef.current),
        edges: structuredClone(edgesRef.current)
      });
      if (historyRef.current.length > 60) historyRef.current.shift();
      futureRef.current = [];
    },
    []
  );

  const undo = useCallback(() => {
    const previous = historyRef.current.pop();
    if (!previous) return;
    futureRef.current.push({ nodes: structuredClone(nodes), edges: structuredClone(edges) });
    setNodes(previous.nodes);
    setEdges(previous.edges);
    markChanged();
  }, [edges, markChanged, nodes, setEdges, setNodes]);

  const redo = useCallback(() => {
    const next = futureRef.current.pop();
    if (!next) return;
    historyRef.current.push({ nodes: structuredClone(nodes), edges: structuredClone(edges) });
    setNodes(next.nodes);
    setEdges(next.edges);
    markChanged();
  }, [edges, markChanged, nodes, setEdges, setNodes]);

  const serializeGraph = useCallback(
    (): WorkflowGraph => ({
      nodes: nodesRef.current.map((node) => ({
        id: node.id,
        type: node.data.nodeType,
        position: { x: node.position.x, y: node.position.y },
        data: { label: node.data.label, config: node.data.config, ...(node.data.extraPorts ? { extraPorts: node.data.extraPorts } : {}) }
      })) as WorkflowNode[],
      edges: edgesRef.current.map((edge) => ({
        id: edge.id,
        source: edge.source,
        sourceHandle: edge.sourceHandle,
        target: edge.target,
        targetHandle: edge.targetHandle,
        animated: Boolean(edge.animated)
      })) as WorkflowEdge[]
    }),
    []
  );

  const saveWorkflow = useCallback(
    async (automatic = false) => {
      if (!canEdit) return false;
      if (savePromiseRef.current) {
        const previous = await savePromiseRef.current;
        if (!previous) return false;
        if (revisionRef.current === savedRevisionRef.current) return true;
        return saveWorkflow(automatic);
      }
      const revision = revisionRef.current;
      setSaveState("saving");
      const task = (async () => {
        try {
          const response = await fetch(`/api/workflows/${workflow.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: workflowNameRef.current.trim() || "未命名工作流",
              graph: serializeGraph(),
              version: versionRef.current
            })
          });
          const data = await response.json();
          if (response.status === 409) {
            toast.error(data.error || "工作流版本冲突");
            setSaveState("error");
            return false;
          }
          if (!response.ok) throw new Error(data.error || "保存失败");
          versionRef.current = data.workflow.version;
          remoteVersionRef.current = data.workflow.version;
          remoteWarningRef.current = false;
          setVersion(data.workflow.version);
          savedRevisionRef.current = revision;
          if (revision === revisionRef.current) setDirty(false);
          setSaveState("saved");
          if (!automatic) toast.success("工作流已保存");
          return true;
        } catch (error) {
          setSaveState("error");
          if (!automatic) toast.error(error instanceof Error ? error.message : "保存失败");
          return false;
        }
      })();
      savePromiseRef.current = task;
      try {
        return await task;
      } finally {
        savePromiseRef.current = null;
      }
    },
    [serializeGraph, workflow.id]
  );

  useEffect(() => {
    if (initialRender.current) {
      initialRender.current = false;
      return;
    }
    if (!dirty) return;
    const timer = setTimeout(() => void saveWorkflow(true), 1400);
    return () => clearTimeout(timer);
  }, [dirty, nodes, edges, workflowName, saveWorkflow]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void saveWorkflow(false);
      }
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        void startRun();
      }
      if (!typing && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        event.shiftKey ? redo() : undo();
      }
      if (!typing && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "y") {
        event.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
    // startRun is intentionally read through the latest render closure.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [redo, saveWorkflow, undo]);

  const onNodesChange = useCallback(
    (changes: NodeChange<StudioNode>[]) => {
      if (changes.some((change) => change.type === "remove")) {
        pushHistory(true);
        markChanged();
      }
      baseOnNodesChange(changes);
    },
    [baseOnNodesChange, markChanged, pushHistory]
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange<Edge>[]) => {
      if (changes.some((change) => change.type === "remove")) {
        pushHistory(true);
        markChanged();
      }
      baseOnEdgesChange(changes);
    },
    [baseOnEdgesChange, markChanged, pushHistory]
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!canEdit) return;
      const allowed = checkConnection(connection, nodesRef.current, edgesRef.current);
      if (!allowed.ok) {
        toast.error(allowed.reason || "无法连接这两个端口");
        return;
      }
      pushHistory(true);
      setEdges((current) =>
        addEdge(
          {
            ...connection,
            id: `${connection.source}-${connection.target}-${connection.targetHandle}-${Date.now().toString(36)}`,
            type: "default",
            animated: false,
            markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: "#626873" },
            style: { stroke: "#626873" }
          },
          current
        )
      );
      markChanged();
    },
    [canEdit, markChanged, pushHistory, setEdges]
  );

  function addNode(type: WorkflowNodeType, position?: { x: number; y: number }) {
    if (!canEdit) return;
    pushHistory(true);
    const id = `${type}-${Date.now().toString(36)}`;
    const center = position || screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    const config = structuredClone(DEFAULT_CONFIG[type]);
    if (type === "video" || type === "imageGen") {
      const preferred = providers.find((item) => item.isDefault) || providers[0];
      if (preferred) {
        const models = Array.isArray(preferred.config.models) ? (preferred.config.models as Array<Record<string, unknown>>) : [];
        const defaultModel = String(
          preferred.config.defaultModel ||
            models.find((model) => model.recommended)?.id ||
            models[0]?.id ||
            ""
        );
        config.providerId = preferred.id;
        config.model = defaultModel;
      }
    }
    const node: StudioNode = {
      id,
      type,
      position: center,
      style: { width: NODE_WIDTH },
      data: {
        label: NODE_DEFINITIONS[type].label,
        config,
        nodeType: type,
        runStatus: "idle"
      }
    };
    setNodes((current) => [...current, node]);
    setSelectedNodeId(id);
    markChanged();
  }

  function updateNode(patch: Record<string, unknown>, label?: string) {
    if (!canEdit || !selectedNodeId) return;
    pushHistory();
    setNodes((current) =>
      current.map((node) =>
        node.id === selectedNodeId
          ? {
              ...node,
              data: {
                ...node.data,
                ...(label !== undefined ? { label } : {}),
                config: { ...node.data.config, ...patch }
              }
            }
          : node
      )
    );
    markChanged();
  }

  function replaceNodeConfig(config: Record<string, unknown>) {
    if (!canEdit || !selectedNodeId) return;
    pushHistory();
    setNodes((current) =>
      current.map((node) =>
        node.id === selectedNodeId
          ? { ...node, data: { ...node.data, config: { ...config } } }
          : node
      )
    );
    markChanged();
  }

  const updateNodeConfigById = useCallback(
    (nodeId: string, patch: Record<string, unknown>, label?: string) => {
      if (!canEdit) return;
      pushHistory();
      setNodes((current) =>
        current.map((node) =>
          node.id === nodeId
            ? {
                ...node,
                data: {
                  ...node.data,
                  ...(label !== undefined ? { label } : {}),
                  config: { ...node.data.config, ...patch }
                }
              }
            : node
        )
      );
      markChanged();
    },
    [canEdit, markChanged, pushHistory, setNodes]
  );

  function updateExtraPorts(next: NodeExtraPorts) {
    if (!canEdit || !selectedNodeId) return;
    const current = nodesRef.current.find((node) => node.id === selectedNodeId);
    if (!current) return;
    const previousPorts = getNodePorts(current.data.nodeType, current.data.extraPorts);
    const nextPorts = getNodePorts(current.data.nodeType, next);
    const invalidatedInputs = new Set(
      previousPorts.inputs
        .filter((port) => {
          const nextPort = nextPorts.inputs.find((candidate) => candidate.id === port.id);
          return !nextPort || nextPort.dataType !== port.dataType;
        })
        .map((port) => port.id)
    );
    const invalidatedOutputs = new Set(
      previousPorts.outputs
        .filter((port) => {
          const nextPort = nextPorts.outputs.find((candidate) => candidate.id === port.id);
          return !nextPort || nextPort.dataType !== port.dataType;
        })
        .map((port) => port.id)
    );
    pushHistory(true);
    setNodes((currentNodes) =>
      currentNodes.map((node) =>
        node.id === selectedNodeId
          ? { ...node, data: { ...node.data, extraPorts: { ...next, inputs: next.inputs ?? [], outputs: next.outputs ?? [] } } }
          : node
      )
    );
    if (invalidatedInputs.size || invalidatedOutputs.size) {
      setEdges((currentEdges) =>
        currentEdges.filter((edge) => {
          if (edge.target === selectedNodeId && edge.targetHandle && invalidatedInputs.has(edge.targetHandle)) return false;
          if (edge.source === selectedNodeId && edge.sourceHandle && invalidatedOutputs.has(edge.sourceHandle)) return false;
          return true;
        })
      );
    }
    markChanged();
  }

  function reorderSelectedClips(fromIndex: number, toIndex: number) {
    if (!canEdit || !selectedNodeId) return;
    const node = nodesRef.current.find((item) => item.id === selectedNodeId);
    if (!node) return;
    const currentEdges = edgesRef.current;
    const sources = incomingVideoSources(selectedNodeId, nodesRef.current, currentEdges);
    if (sources.some((source) => estimateVideoOutputs(source.sourceId, nodesRef.current) > 1)) return;
    const sourceIds = new Set(sources.map((source) => source.edgeId));
    const videoEdges = currentEdges.filter((edge) => sourceIds.has(edge.id));
    if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= videoEdges.length || toIndex >= videoEdges.length) return;
    const reordered = [...videoEdges];
    const [moved] = reordered.splice(fromIndex, 1);
    reordered.splice(toIndex, 0, moved);
    let cursor = 0;
    const nextEdges = currentEdges.map((edge) => (sourceIds.has(edge.id) ? reordered[cursor++] : edge));
    const oldClips = Array.isArray(node.data.config.clips) ? node.data.config.clips : [];
    const reorderedClips = reordered.map((edge) => {
      const oldIndex = videoEdges.findIndex((item) => item.id === edge.id);
      return oldIndex >= 0 ? oldClips[oldIndex] ?? {} : {};
    });
    const nextClips = [...reorderedClips, ...oldClips.slice(videoEdges.length)];
    pushHistory(true);
    setEdges(nextEdges);
    setNodes((current) =>
      current.map((item) =>
        item.id === selectedNodeId ? { ...item, data: { ...item.data, config: { ...item.data.config, clips: nextClips } } } : item
      )
    );
    markChanged();
  }

  const exitFocus = useCallback(() => {
    const previous = preFocusViewportRef.current;
    preFocusViewportRef.current = null;
    focusedNodeIdRef.current = null;
    setFocusedNodeId(null);
    if (previous) void setViewport(previous, { duration: 320 });
  }, [setViewport]);

  const enterFocus = useCallback(
    (nodeId: string) => {
      if (!selectedNodeIdRef.current || selectedNodeIdRef.current !== nodeId) {
        setSelectedNodeId(nodeId);
        selectedNodeIdRef.current = nodeId;
      }
      if (!focusedNodeIdRef.current) preFocusViewportRef.current = getViewport();
      focusedNodeIdRef.current = nodeId;
      setFocusedNodeId(nodeId);
      setNodes((current) => current.map((node) => ({ ...node, selected: node.id === nodeId })));
      window.setTimeout(() => {
        void fitView({ nodes: [{ id: nodeId }], padding: 0.48, maxZoom: 1.48, minZoom: 0.8, duration: 420 });
      }, 60);
    },
    [fitView, getViewport, setNodes]
  );

  const nodeActions = useMemo(
    () => ({ updateConfig: updateNodeConfigById, enterFocus, timelineClipsByNode }),
    [enterFocus, timelineClipsByNode, updateNodeConfigById]
  );

  const closeEditor = useCallback(() => {
    if (focusedNodeIdRef.current) exitFocus();
    selectedNodeIdRef.current = null;
    setSelectedNodeId(null);
    setNodes((current) => current.map((node) => (node.selected ? { ...node, selected: false } : node)));
  }, [exitFocus, setNodes]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const target = event.target as HTMLElement;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable) return;
      if (focusedNodeIdRef.current) exitFocus();
      else if (selectedNodeIdRef.current) closeEditor();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [closeEditor, exitFocus]);

  useEffect(() => {
    if (!selectedNodeId) return;
    if (nodes.some((node) => node.id === selectedNodeId)) return;
    if (focusedNodeIdRef.current) exitFocus();
    selectedNodeIdRef.current = null;
    setSelectedNodeId(null);
  }, [exitFocus, nodes, selectedNodeId]);

  function deleteSelectedNode() {
    if (!canEdit || !selectedNodeId) return;
    if (focusedNodeIdRef.current) exitFocus();
    pushHistory(true);
    setNodes((current) => current.filter((node) => node.id !== selectedNodeId));
    setEdges((current) => current.filter((edge) => edge.source !== selectedNodeId && edge.target !== selectedNodeId));
    selectedNodeIdRef.current = null;
    setSelectedNodeId(null);
    markChanged();
  }

  function autoLayout() {
    pushHistory(true);
    const graph = new dagre.graphlib.Graph();
    graph.setDefaultEdgeLabel(() => ({}));
    graph.setGraph({ rankdir: "LR", nodesep: 55, ranksep: 105, marginx: 60, marginy: 60 });
    nodes.forEach((node) => {
      const width = node.measured?.width ?? NODE_WIDTH;
      const height = node.measured?.height ?? NODE_HEIGHT;
      graph.setNode(node.id, { width, height });
    });
    edges.forEach((edge) => graph.setEdge(edge.source, edge.target));
    dagre.layout(graph);
    setNodes((current) =>
      current.map((node) => {
        const layout = graph.node(node.id);
        const width = node.measured?.width ?? NODE_WIDTH;
        const height = node.measured?.height ?? NODE_HEIGHT;
        return layout
          ? { ...node, position: { x: layout.x - width / 2, y: layout.y - height / 2 } }
          : node;
      })
    );
    markChanged();
    setTimeout(() => fitView({ padding: 0.3, duration: 500 }), 60);
  }

  function exportWorkflow() {
    const payload = { name: workflowName, version, graph: serializeGraph() };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${workflowName.replace(/[^\p{L}\p{N}_-]+/gu, "-") || "workflow"}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function toggleAgentPanel() {
    if (!agentOpen) {
      if (focusedNodeIdRef.current) exitFocus();
      selectedNodeIdRef.current = null;
      setSelectedNodeId(null);
      setNodes((current) => current.map((node) => ({ ...node, selected: false })));
    }
    setAgentOpen((value) => !value);
  }

  async function applyAgentSolution(solution: AgentSolutionItem): Promise<boolean> {
    if (!canEdit) return false;
    const parsed = GraphSchema.safeParse(solution.graph);
    if (!parsed.success) {
      toast.error("方案中的工作流结构无效，无法应用");
      return false;
    }
    const nextGraph = parsed.data as WorkflowGraph;
    const nextNodes: StudioNode[] = nextGraph.nodes.map((node) => ({
      id: node.id,
      type: node.type,
      position: { ...node.position },
      style: { width: NODE_WIDTH },
      data: {
        label: node.data.label,
        config: node.data.config,
        ...(node.data.extraPorts ? { extraPorts: node.data.extraPorts } : {}),
        nodeType: node.type,
        runStatus: "idle"
      },
      selected: false
    }));
    const nextEdges = nextGraph.edges.map((edge) => decorateEdge(edge));
    pushHistory(true);
    if (focusedNodeIdRef.current) {
      focusedNodeIdRef.current = null;
      preFocusViewportRef.current = null;
      setFocusedNodeId(null);
    }
    selectedNodeIdRef.current = null;
    setSelectedNodeId(null);
    nodesRef.current = nextNodes;
    edgesRef.current = nextEdges;
    setNodes(nextNodes);
    setEdges(nextEdges);
    markChanged();
    window.setTimeout(() => {
      void fitView({ padding: 0.26, duration: 500, maxZoom: 1 });
    }, 80);
    return saveWorkflow(true);
  }

  function updateRunNode(nodeId: string, status: "idle" | "running" | "success" | "error") {
    setNodes((current) =>
      current.map((node) => (node.id === nodeId ? { ...node, data: { ...node.data, runStatus: status } } : node))
    );
  }

  function subscribeRun(runId: string) {
    eventSourceRef.current?.close();
    const source = new EventSource(`/api/runs/${runId}/events`);
    eventSourceRef.current = source;
    source.addEventListener("log", (event) => {
      const log = JSON.parse((event as MessageEvent).data) as RunLog;
      setRunLogs((current) => [...current.filter((item) => item.id !== log.id), log]);
      if (log.node_id && log.level === "success") updateRunNode(log.node_id, "success");
      if (log.node_id && log.level === "error") updateRunNode(log.node_id, "error");
      if (log.node_id && log.level === "info" && log.message.startsWith("执行节点")) updateRunNode(log.node_id, "running");
    });
    source.addEventListener("run", (event) => {
      const run = JSON.parse((event as MessageEvent).data) as ActiveRun & { current_node_id?: string | null };
      setActiveRun({ id: run.id, status: run.status, progress: run.progress, error: run.error });
      if (run.status === "running" && run.current_node_id) updateRunNode(run.current_node_id, "running");
      if (run.status === "succeeded") {
        setNodes((current) => current.map((node) => ({ ...node, data: { ...node.data, runStatus: "success" } })));
      }
      if (["succeeded", "failed", "cancelled"].includes(run.status)) {
        source.close();
      }
    });
    source.addEventListener("error", () => {
      if (source.readyState === EventSource.CLOSED) source.close();
    });
  }

  async function startRun() {
    if (startingRun || !canEdit) return;
    if (!nodes.some((node) => node.data.nodeType === "output")) {
      toast.error("工作流至少需要一个输出节点");
      return;
    }
    const reachable = new Set(executionPlan(serializeGraph()).map((node) => node.id));
    const invalid = nodes.find((node) => {
      if (!reachable.has(node.id)) return false;
      if (node.data.nodeType !== "video" && node.data.nodeType !== "imageGen") return false;
      return !node.data.config.providerId || !node.data.config.model;
    });
    if (invalid) {
      toast.error(`请完善「${invalid.data.label}」的模型服务与模型 ID`);
      setSelectedNodeId(invalid.id);
      return;
    }
    setStartingRun(true);
    try {
      const saved = await saveWorkflow(true);
      if (!saved) return;
      setNodes((current) => current.map((node) => ({ ...node, data: { ...node.data, runStatus: "idle" } })));
      setRunLogs([]);
      setRunConsoleOpen(true);
      const response = await fetch(`/api/workflows/${workflow.id}/runs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: {} })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "无法启动任务");
      setActiveRun({ id: data.run.id, status: data.run.status, progress: data.run.progress, error: null });
      subscribeRun(data.run.id);
      toast.success("任务已进入队列");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "无法启动任务");
    } finally {
      setStartingRun(false);
    }
  }

  async function cancelRun() {
    if (!activeRun) return;
    try {
      const response = await fetch(`/api/runs/${activeRun.id}/cancel`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "取消失败");
      toast.success("已请求取消任务");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "取消失败");
    }
  }

  const floatingPanelStyle = useMemo<CSSProperties | null>(() => {
    if (!selectedNode) return null;
    const width = canvasSize.width;
    const height = canvasSize.height;
    if (!width || !height) {
      return { right: 16, top: 74, width: FLOATING_PANEL_WIDTH, height: FLOATING_PANEL_MAX_HEIGHT };
    }
    if (width < 760) {
      return { left: 12, right: 12, bottom: 12, height: Math.min(640, Math.max(320, height - 24)) };
    }
    const margin = 16;
    const gap = 18;
    const panelWidth = Math.min(FLOATING_PANEL_WIDTH, Math.max(340, width - margin * 2));
    const panelHeight = Math.min(FLOATING_PANEL_MAX_HEIGHT, Math.max(360, height - margin * 2));
    const scale = viewport.zoom;
    const nodeLeft = selectedNode.position.x * scale + viewport.x;
    const nodeTop = selectedNode.position.y * scale + viewport.y;
    const nodeWidth = (selectedNode.measured?.width ?? NODE_WIDTH) * scale;
    const nodeHeight = (selectedNode.measured?.height ?? NODE_HEIGHT) * scale;
    const nodeRight = nodeLeft + nodeWidth;
    const nodeBottom = nodeTop + nodeHeight;
    const rightFits = nodeRight + gap + panelWidth <= width - margin;
    const leftFits = nodeLeft - gap - panelWidth >= margin;
    let left = margin;
    let top = margin;
    if (rightFits || leftFits) {
      left = rightFits ? nodeRight + gap : nodeLeft - gap - panelWidth;
      top = Math.max(margin, Math.min(height - panelHeight - margin, nodeTop - 24));
    } else if (nodeBottom + gap + panelHeight <= height - margin) {
      left = Math.max(margin, Math.min(width - panelWidth - margin, nodeLeft + nodeWidth / 2 - panelWidth / 2));
      top = nodeBottom + gap;
    } else if (nodeTop - gap - panelHeight >= margin) {
      left = Math.max(margin, Math.min(width - panelWidth - margin, nodeLeft + nodeWidth / 2 - panelWidth / 2));
      top = nodeTop - gap - panelHeight;
    } else {
      left = width - panelWidth - margin;
      top = Math.max(margin, Math.min(height - panelHeight - margin, nodeTop - 24));
    }
    return { left, top, width: panelWidth, height: panelHeight };
  }, [canvasSize.height, canvasSize.width, selectedNode, viewport]);

  return (
    <div className="flex h-screen min-h-[560px] flex-col overflow-hidden bg-[#08090b]">
      <header className="z-40 flex h-[58px] shrink-0 items-center gap-2 border-b border-white/[0.07] bg-[#0b0c0f]/95 px-3 backdrop-blur-xl">
        <Link href="/projects" className="grid size-8 place-items-center rounded-lg text-[var(--muted)] transition hover:bg-white/[0.05] hover:text-white" title="返回项目">
          <ArrowLeft className="size-4" />
        </Link>
        <div className="hidden sm:block"><Logo compact /></div>
        <div className="mx-1 hidden h-5 w-px bg-white/[0.08] sm:block" />
        <button
          onClick={() => setPaletteOpen(true)}
          className="grid size-8 place-items-center rounded-lg text-[var(--subtle)] hover:bg-white/[0.05] hover:text-white lg:hidden"
          title="节点面板"
        >
          <PanelLeft className="size-4" />
        </button>
        <input
          value={workflowName}
          onChange={(event) => {
            setWorkflowName(event.target.value);
            workflowNameRef.current = event.target.value;
            markChanged();
          }}
          onBlur={() => void saveWorkflow(true)}
          className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-2 py-1.5 text-sm font-medium outline-none transition hover:border-white/[0.06] hover:bg-white/[0.025] focus:border-white/[0.09] focus:bg-black/20 sm:max-w-[360px]"
          aria-label="工作流名称"
        />
        <span className="hidden items-center gap-1.5 text-[10px] text-[var(--subtle)] md:flex">
          {saveState === "saving" ? (
            <><LoaderCircle className="size-3 animate-spin" /> 保存中</>
          ) : saveState === "error" ? (
            <span className="text-red-400">保存失败</span>
          ) : dirty ? (
            <><span className="size-1.5 rounded-full bg-amber-300" /> 未保存</>
          ) : (
            <><Check className="size-3 text-[var(--success)]" /> 已保存</>
          )}
        </span>
        <div className="mx-1 hidden h-5 w-px bg-white/[0.08] sm:block" />
        <Button variant="ghost" size="icon" className="hidden size-8 sm:flex" onClick={undo} title="撤销">
          <Undo2 className="size-3.5" />
        </Button>
        <Button variant="ghost" size="icon" className="hidden size-8 sm:flex" onClick={redo} title="重做">
          <Redo2 className="size-3.5" />
        </Button>
        <Button variant="ghost" size="icon" className="hidden size-8 md:flex" onClick={autoLayout} title="自动排列">
          <WandSparkles className="size-3.5" />
        </Button>
        <Button variant="ghost" size="icon" className="hidden size-8 md:flex" onClick={exportWorkflow} title="导出 JSON">
          <Download className="size-3.5" />
        </Button>
        <div className="flex-1" />
        <Button
          variant={agentOpen ? "secondary" : "ghost"}
          size="sm"
          onClick={toggleAgentPanel}
          title="AI 助手：生成可选的工作流方案"
          data-testid="studio-agent-toggle"
        >
          <Bot className="size-3.5" />
          <span className="hidden md:inline">AI 助手</span>
        </Button>
        {activeRun ? (
          <Button variant="ghost" size="sm" onClick={() => setRunConsoleOpen((value) => !value)} className="hidden sm:inline-flex">
            <Terminal className="size-3.5" /> 日志
          </Button>
        ) : null}
        <Button size="sm" className="min-w-[92px]" onClick={() => void startRun()} disabled={startingRun || running}>
          {startingRun || running ? <LoaderCircle className="size-3.5 animate-spin" /> : <Play className="size-3.5 fill-current" />}
          {running ? `${activeRun?.progress || 0}%` : startingRun ? "启动中" : "运行"}
        </Button>
      </header>

      <div className="relative flex min-h-0 flex-1">
        <aside className="hidden w-[216px] shrink-0 border-r border-white/[0.065] lg:block">
          <NodePalette onAdd={(type) => addNode(type)} />
        </aside>

        <main ref={canvasRef} className={cn("relative min-w-0 flex-1", focusedNodeId && "studio-focus-mode")}>
          <StudioNodeActionsContext.Provider value={nodeActions}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeDragStart={() => pushHistory()}
            onNodeDoubleClick={(_, node) => enterFocus(node.id)}
            nodesDraggable={!focusedNodeId}
            onSelectionChange={({ nodes: selectedNodes }) => {
              if (selectedNodes.length) {
                if (agentOpen) setAgentOpen(false);
                const nextId = selectedNodes[0].id;
                if (focusedNodeIdRef.current && focusedNodeIdRef.current !== nextId) exitFocus();
                setSelectedNodeId(nextId);
              } else {
                if (focusedNodeIdRef.current) exitFocus();
                setSelectedNodeId(null);
              }
            }}
            onDrop={(event) => {
              event.preventDefault();
              const type = event.dataTransfer.getData("application/novaflow-node") as WorkflowNodeType;
              if (!NODE_DEFINITIONS[type]) return;
              addNode(type, screenToFlowPosition({ x: event.clientX, y: event.clientY }));
            }}
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
            }}
            fitView
            onInit={(instance) => console.log("flow-init", instance.getNodes())}
            fitViewOptions={{ padding: 0.26, maxZoom: 1 }}
            minZoom={0.2}
            maxZoom={1.6}
            snapToGrid
            snapGrid={[10, 10]}
            deleteKeyCode={canEdit ? ["Backspace", "Delete"] : null}
            defaultEdgeOptions={{
              type: "default",
              markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: "#626873" },
              style: { stroke: "#626873" }
            }}
            proOptions={{ hideAttribution: true }}
            colorMode="dark"
            className="bg-[#090a0c]"
          >
            <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="#30333a" />
            <Controls position="bottom-left" showInteractive={false} />
            <MiniMap
              position="bottom-right"
              pannable
              zoomable
              nodeColor={(node) => NODE_DEFINITIONS[(node.data as StudioNodeData).nodeType]?.color || "#626873"}
              maskColor="rgba(0,0,0,.55)"
              style={{ width: 120, height: 78 }}
            />
          </ReactFlow>
          </StudioNodeActionsContext.Provider>

          {focusedNodeId && selectedNode ? (
            <div className="pointer-events-none absolute left-1/2 top-4 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full border border-[var(--accent)]/25 bg-[#0a0c0f]/88 px-3.5 py-2 text-[10px] font-medium text-[var(--accent)] shadow-[0_16px_50px_rgba(0,0,0,.45)] backdrop-blur-xl">
              <Focus className="size-3.5" />
              聚焦编辑 · {selectedNode.data.label}
              <span className="ml-1 rounded-full border border-white/10 px-1.5 py-0.5 text-[8px] font-normal text-[var(--subtle)]">Esc 退出</span>
            </div>
          ) : null}

          <div className="pointer-events-none absolute left-4 top-4 z-10 hidden items-center gap-2 rounded-lg border border-white/[0.06] bg-[#0b0d10]/75 px-2.5 py-1.5 text-[9px] text-[var(--subtle)] backdrop-blur md:flex">
            <span className="size-1.5 rounded-full bg-[var(--success)]" />
            {nodes.length} 节点 · {edges.length} 连接
          </div>

          {nodes.length === 0 ? (
            <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center">
              <div className="rounded-2xl border border-dashed border-white/[0.1] bg-[#0c0e11]/75 px-10 py-8 text-center backdrop-blur-sm">
                <div className="mx-auto mb-4 grid size-12 place-items-center rounded-2xl border border-white/[0.08] bg-white/[0.025]">
                  <PanelLeft className="size-5 text-[var(--subtle)]" />
                </div>
                <div className="text-sm font-medium">构建你的第一条流程</div>
                <p className="mt-1.5 text-[11px] text-[var(--subtle)]">从左侧拖入节点，连接 Prompt → Video → Output。</p>
              </div>
            </div>
          ) : null}

          {paletteOpen ? (
            <div className="absolute inset-0 z-50 flex lg:hidden">
              <div className="w-[250px] border-r border-white/[0.08] bg-[#0e1013] shadow-2xl">
                <div className="flex h-11 items-center justify-between border-b border-white/[0.065] px-3">
                  <span className="text-xs font-medium">节点面板</span>
                  <button onClick={() => setPaletteOpen(false)} className="text-[var(--subtle)]"><X className="size-4" /></button>
                </div>
                <div className="h-[calc(100%-44px)]"><NodePalette onAdd={(type) => addNode(type)} onClose={() => setPaletteOpen(false)} /></div>
              </div>
              <button className="flex-1 bg-black/55 backdrop-blur-sm" onClick={() => setPaletteOpen(false)} aria-label="关闭" />
            </div>
          ) : null}

          {selectedNode && floatingPanelStyle ? (
            <div
              className={cn(
                "absolute z-40 flex overflow-hidden rounded-[22px] border bg-[#0e1013]/96 shadow-[0_28px_90px_rgba(0,0,0,.68)] backdrop-blur-2xl transition-[border-color,box-shadow] duration-300",
                focusedNodeId === selectedNode.id
                  ? "border-[var(--accent)]/30 shadow-[0_0_0_1px_rgba(198,255,74,.10),0_30px_100px_rgba(0,0,0,.74)]"
                  : "border-white/[0.14]"
              )}
              style={floatingPanelStyle}
              role="dialog"
              aria-label={`${selectedNode.data.label} 节点编辑`}
            >
              <NodeInspector
                node={selectedNode}
                providers={providers}
                assets={assets}
                incomingVideoCount={incomingVideoCount}
                onChange={updateNode}
                onReplaceConfig={replaceNodeConfig}
                onExtraPortsChange={canEdit ? updateExtraPorts : undefined}
                onDelete={deleteSelectedNode}
                onAssetAdded={(asset) => setAssets((current) => [asset, ...current])}
                onClose={closeEditor}
                focused={focusedNodeId === selectedNode.id}
                onToggleFocus={() => (focusedNodeId === selectedNode.id ? exitFocus() : enterFocus(selectedNode.id))}
                timelineClips={selectedTimelineClips}
                onReorderClips={canEdit && !selectedHasMultiVideoSource ? reorderSelectedClips : undefined}
                editable={canEdit}
              />
            </div>
          ) : null}

          <StudioAgentPanel
            open={agentOpen}
            onClose={() => setAgentOpen(false)}
            workflowId={workflow.id}
            version={version}
            getGraph={serializeGraph}
            assets={assets}
            canEdit={canEdit}
            onApplySolution={applyAgentSolution}
          />
        </main>

        <RunConsole
          run={activeRun}
          logs={runLogs}
          open={runConsoleOpen}
          onToggle={() => setRunConsoleOpen((value) => !value)}
          onCancel={() => void cancelRun()}
        />
      </div>

      <div className="pointer-events-none fixed bottom-2 left-1/2 z-20 hidden -translate-x-1/2 items-center gap-3 rounded-full border border-white/[0.055] bg-black/35 px-3 py-1 text-[8px] text-[var(--subtle)] backdrop-blur sm:flex">
        <span>⌘S 保存</span>
        <span>⌘Enter 运行</span>
        <span>⌘Z 撤销</span>
      </div>
    </div>
  );
}

function decorateEdge(edge: WorkflowEdge): Edge {
  return {
    id: edge.id,
    source: edge.source,
    sourceHandle: edge.sourceHandle,
    target: edge.target,
    targetHandle: edge.targetHandle,
    type: "default",
    animated: false,
    markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: "#626873" },
    style: { stroke: "#626873" }
  };
}
