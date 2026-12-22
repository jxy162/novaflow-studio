"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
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
  FileUp,
  Film,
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
import { GraphSchema, NODE_DEFINITIONS, executionPlan, generationSummary, getNodePorts } from "@/lib/workflow";
import { NODE_DEFAULT_CONFIG } from "@/lib/node-defaults";
import { modelSupportsImage, modelSupportsVideo, type NodeExtraPorts, type ProviderPublic, type WorkflowEdge, type WorkflowGraph, type WorkflowNode, type WorkflowNodeType } from "@/lib/types";
import { cn } from "@/lib/utils";
import { NodePalette } from "@/components/studio/node-palette";
import { NodeInspector } from "@/components/studio/node-inspector";
import { StudioAgentPanel, type AgentSolutionItem } from "@/components/studio/studio-agent-panel";
import { AddNodesDialog } from "@/components/studio/add-nodes-dialog";
import { ImportWorkflowDialog } from "@/components/workflow/import-workflow-dialog";
import {
  createWorkflowExport,
  serializeWorkflowShareFile,
  workflowShareFileName
} from "@/lib/workflow-sharing";
import { RunConsole, type ActiveRun, type RunLog } from "@/components/studio/run-console";
import { StudioFlowNode, StudioNodeActionsContext, StudioNodeTimelineContext } from "@/components/studio/studio-node";
import {
  buildTimelineClipsByNode,
  estimateVideoOutputs,
  incomingVideoSources,
  timelineDependencySignature
} from "@/components/studio/timeline-derived";
import { hasExplicitClipSources, reorderList } from "@/lib/timeline";
import { ShareDialog } from "@/components/studio/share-dialog";
import type { StudioAsset, StudioNode, StudioNodeData } from "@/components/studio/types";
import type { CharacterDto, WhiteModelDto } from "@/lib/character";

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
const FIT_VIEW_OPTIONS = { padding: 0.12, maxZoom: 1 };
const SNAP_GRID: [number, number] = [10, 10];
const PRO_OPTIONS = { hideAttribution: true };
const MINIMAP_STYLE: CSSProperties = { width: 120, height: 78 };
const DEFAULT_EDGE_OPTIONS = {
  type: "default",
  markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: "#626873" },
  style: { stroke: "#626873" }
};
const miniMapNodeColor = (node: { data: unknown }) =>
  NODE_DEFINITIONS[(node.data as StudioNodeData).nodeType]?.color || "#626873";
const StudioMiniMap = memo(function StudioMiniMap() {
  return (
    <MiniMap
      position="bottom-right"
      pannable
      zoomable
      nodeColor={miniMapNodeColor}
      maskColor="rgba(0,0,0,.55)"
      style={MINIMAP_STYLE}
    />
  );
});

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
  characters: CharacterDto[];
  whiteModels: WhiteModelDto[];
  currentUser: { id: string; username: string; name: string; role: string };
  canEdit: boolean;
  accessRole: string;
  initialSelectedNodeId?: string | null;
  initialAgentMode?: "workflow" | "storyboard" | null;
  initialAgentStoryboardId?: string | null;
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
  characters,
  whiteModels,
  currentUser,
  canEdit,
  accessRole,
  initialSelectedNodeId = null,
  initialAgentMode = null,
  initialAgentStoryboardId = null
}: {
  workflow: WorkflowProp;
  providers: ProviderPublic[];
  initialAssets: StudioAsset[];
  characters: CharacterDto[];
  whiteModels: WhiteModelDto[];
  currentUser: { id: string; username: string; name: string; role: string };
  canEdit: boolean;
  accessRole: string;
  initialSelectedNodeId?: string | null;
  initialAgentMode?: "workflow" | "storyboard" | null;
  initialAgentStoryboardId?: string | null;
}) {
  const initialNodes = useMemo<StudioNode[]>(
    () =>
      workflow.graph.nodes.map((node) => ({
        id: node.id,
        type: node.type,
        position: node.position,
        style: { width: NODE_WIDTH },
        selected: node.id === initialSelectedNodeId,
        data: {
          label: node.data.label,
          config: node.data.config,
          extraPorts: node.data.extraPorts,
          nodeType: node.type,
          runStatus: "idle"
        }
      })),
    [initialSelectedNodeId, workflow.graph.nodes]
  );
  const initialEdges = useMemo<Edge[]>(
    () => workflow.graph.edges.map((edge) => decorateEdge(edge)),
    [workflow.graph.edges]
  );
  const [nodes, setNodes, baseOnNodesChange] = useNodesState<StudioNode>(initialNodes);
  const [edges, setEdges, baseOnEdgesChange] = useEdgesState<Edge>(initialEdges);
  const [workflowName, setWorkflowName] = useState(workflow.name);
  const [version, setVersion] = useState(workflow.version);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(initialSelectedNodeId);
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
  const [agentOpen, setAgentOpen] = useState(initialAgentMode === "storyboard");
  const [inspectorExpanded, setInspectorExpanded] = useState(false);
  const [draggingNode, setDraggingNode] = useState(false);
  const [batchAddOpen, setBatchAddOpen] = useState(false);
  const [batchAddAnchor, setBatchAddAnchor] = useState({ x: 0, y: 0 });
  const [importOpen, setImportOpen] = useState(false);
  const router = useRouter();
  const inspectorExpandedRef = useRef(false);
  const [activeEditors, setActiveEditors] = useState<Array<{ id: string; username: string; name: string; cursor_node_id?: string | null }>>([]);
  const remoteVersionRef = useRef(workflow.version);
  const remoteWarningRef = useRef(false);
  const { screenToFlowPosition, fitView, getViewport, setViewport } = useReactFlow();
  const canvasRef = useRef<HTMLElement>(null);
  const preFocusViewportRef = useRef<{ x: number; y: number; zoom: number } | null>(null);
  const selectedNodeIdRef = useRef<string | null>(initialSelectedNodeId);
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
  const lastPointerWasPanelRef = useRef(false);
  const didInitialFitRef = useRef(false);

  useEffect(() => { nodesRef.current = nodes; }, [nodes]);
  useEffect(() => { edgesRef.current = edges; }, [edges]);
  useEffect(() => { workflowNameRef.current = workflowName; }, [workflowName]);
  useEffect(() => { versionRef.current = version; }, [version]);
  useEffect(() => { selectedNodeIdRef.current = selectedNodeId; }, [selectedNodeId]);
  useEffect(() => { focusedNodeIdRef.current = focusedNodeId; }, [focusedNodeId]);
  useEffect(() => {
    inspectorExpandedRef.current = inspectorExpanded;
  }, [inspectorExpanded]);
  useEffect(() => {
    setInspectorExpanded(false);
  }, [selectedNodeId]);
  useEffect(() => {
    const element = canvasRef.current;
    if (!element) return;
    const measure = () => setCanvasSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (didInitialFitRef.current || !canvasSize.width || !canvasSize.height || !nodes.length) return;
    // Fit once after the canvas and all custom nodes have been measured. This
    // also recovers tall graphs that the automatic initial fit could not
    // include when a node reported its size early.
    const timer = window.setTimeout(() => {
      if (didInitialFitRef.current) return;
      didInitialFitRef.current = true;
      if (focusedNodeIdRef.current || inspectorExpandedRef.current) return;
      void fitView({ ...FIT_VIEW_OPTIONS, duration: 0 });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [canvasSize.height, canvasSize.width, fitView, nodes.length]);
  const selectedNode = useMemo(
    () => nodes.find((node) => node.id === selectedNodeId) || null,
    [nodes, selectedNodeId]
  );
  const running = activeRun?.status === "queued" || activeRun?.status === "running";
  const cost = useMemo(() => generationSummary({
    nodes: nodes.map(({id, data, position}) => ({id, position, type:data.nodeType, data:{label:data.label, config:data.config}})),
    edges: edges.map(({id, source, target}) => ({id, source, target}))
  }), [nodes, edges]);
  const timelineSignature = useMemo(() => timelineDependencySignature(nodes, assets), [nodes, assets]);
  const timelineClipsByNode = useMemo(
    () => buildTimelineClipsByNode(nodes, edges, assets),
    // `timelineSignature` captures every node field that can affect the result;
    // prompt text, node position and selection deliberately do not recompute it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [timelineSignature, edges, assets]
  );
  const selectedTimelineClips = selectedNode ? timelineClipsByNode[selectedNode.id] ?? [] : [];
  const incomingVideoCount = selectedTimelineClips.length;
  const selectedUsesExplicitClips =
    Boolean(selectedNode) &&
    (selectedNode?.data.nodeType === "edit" || selectedNode?.data.nodeType === "stitch") &&
    hasExplicitClipSources(selectedNode?.data.config.clips);
  const selectedHasMultiVideoSource =
    selectedNode &&
    !selectedUsesExplicitClips &&
    (selectedNode.data.nodeType === "edit" || selectedNode.data.nodeType === "stitch")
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
        nodes: nodesRef.current.slice(),
        edges: edgesRef.current.slice()
      });
      if (historyRef.current.length > 60) historyRef.current.shift();
      futureRef.current = [];
    },
    []
  );

  const undo = useCallback(() => {
    const previous = historyRef.current.pop();
    if (!previous) return;
    futureRef.current.push({ nodes: nodesRef.current.slice(), edges: edgesRef.current.slice() });
    nodesRef.current = previous.nodes;
    edgesRef.current = previous.edges;
    setNodes(previous.nodes);
    setEdges(previous.edges);
    markChanged();
  }, [markChanged, setEdges, setNodes]);

  const redo = useCallback(() => {
    const next = futureRef.current.pop();
    if (!next) return;
    historyRef.current.push({ nodes: nodesRef.current.slice(), edges: edgesRef.current.slice() });
    nodesRef.current = next.nodes;
    edgesRef.current = next.edges;
    setNodes(next.nodes);
    setEdges(next.edges);
    markChanged();
  }, [markChanged, setEdges, setNodes]);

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
      if (event.defaultPrevented || target.closest?.('[data-studio-agent], [role="dialog"]')) return;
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

  const addNode = useCallback((type: WorkflowNodeType, position?: { x: number; y: number }) => {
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
  }, [canEdit, markChanged, providers, pushHistory, screenToFlowPosition, setNodes]);

  const openBatchAdd = useCallback(() => {
    if (!canEdit) return;
    const rect = canvasRef.current?.getBoundingClientRect();
    const point = screenToFlowPosition({
      x: rect ? rect.left + rect.width / 2 : window.innerWidth / 2,
      y: rect ? rect.top + rect.height / 2 : window.innerHeight / 2
    });
    setBatchAddAnchor(point);
    setBatchAddOpen(true);
  }, [canEdit, screenToFlowPosition]);

  const handleBatchAdd = useCallback((incoming: StudioNode[]) => {
    if (!canEdit || !incoming.length) return;
    pushHistory(true);
    setNodes((current) => [...current, ...incoming]);
    selectedNodeIdRef.current = incoming[0].id;
    setSelectedNodeId(incoming[0].id);
    markChanged();
    toast.success(`已添加 ${incoming.length} 个节点`);
  }, [canEdit, markChanged, pushHistory, setNodes]);

  const updateNode = useCallback((patch: Record<string, unknown>, label?: string) => {
    const nodeId = selectedNodeIdRef.current;
    if (!canEdit || !nodeId) return;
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
  }, [canEdit, markChanged, pushHistory, setNodes]);

  const replaceNodeConfig = useCallback((config: Record<string, unknown>) => {
    const nodeId = selectedNodeIdRef.current;
    if (!canEdit || !nodeId) return;
    pushHistory();
    setNodes((current) =>
      current.map((node) =>
        node.id === nodeId
          ? { ...node, data: { ...node.data, config: { ...config } } }
          : node
      )
    );
    markChanged();
  }, [canEdit, markChanged, pushHistory, setNodes]);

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
    const currentClips = Array.isArray(node.data.config.clips) ? node.data.config.clips : [];
    if (hasExplicitClipSources(currentClips)) {
      // Workbench clips reference sources by `sourceIndex`; reorder only the
      // segment list so incoming graph edges keep matching those indices.
      if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= currentClips.length ||
        toIndex >= currentClips.length
      ) {
        return;
      }
      pushHistory(true);
      setNodes((current) =>
        current.map((item) =>
          item.id === selectedNodeId
            ? {
                ...item,
                data: {
                  ...item.data,
                  config: { ...item.data.config, clips: reorderList(currentClips, fromIndex, toIndex) }
                }
              }
            : item
        )
      );
      markChanged();
      return;
    }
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
    () => ({ updateConfig: updateNodeConfigById, enterFocus }),
    [enterFocus, updateNodeConfigById]
  );

  const closeEditor = useCallback(() => {
    if (focusedNodeIdRef.current) exitFocus();
    selectedNodeIdRef.current = null;
    setSelectedNodeId(null);
    setNodes((current) => current.map((node) => (node.selected ? { ...node, selected: false } : node)));
  }, [exitFocus, setNodes]);

  const collapseInspectorExpanded = useCallback(() => {
    inspectorExpandedRef.current = false;
    setInspectorExpanded(false);
    const active = document.activeElement;
    if (
      active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement ||
      active instanceof HTMLSelectElement
    ) {
      active.blur();
    }
  }, []);

  const toggleInspectorExpanded = useCallback(() => {
    if (!inspectorExpandedRef.current && focusedNodeIdRef.current) exitFocus();
    const next = !inspectorExpandedRef.current;
    inspectorExpandedRef.current = next;
    setInspectorExpanded(next);
    if (!next) {
      const active = document.activeElement;
      if (
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        active instanceof HTMLSelectElement
      ) {
        active.blur();
      }
    }
  }, [exitFocus]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const target = event.target as HTMLElement;
      if (inspectorExpandedRef.current) {
        // Capture phase: prevent React Flow / other canvas Escape handlers
        // from clearing the node selection before the full-screen panel can
        // collapse back to its normal floating size.
        event.preventDefault();
        event.stopPropagation();
        collapseInspectorExpanded();
        return;
      }
      if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable) return;
      if (focusedNodeIdRef.current) {
        event.preventDefault();
        event.stopPropagation();
        exitFocus();
      } else if (selectedNodeIdRef.current) {
        event.preventDefault();
        event.stopPropagation();
        closeEditor();
      }
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [closeEditor, collapseInspectorExpanded, exitFocus]);

  // React Flow deletes the selected node on a global Delete/Backspace press.
  // Its built-in input guard cannot see that the last interaction happened on
  // a timeline trim handle / 3D preview (those are focusable or cancel focus
  // on pointerdown). Track the interaction region so Delete inside any
  // inspector, compact preview or canvas control never removes the node.
  useEffect(() => {
    const pointerHandler = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target || typeof target.closest !== "function") return;
      const shielded = Boolean(
        target.closest(
          '[role="dialog"], .nokey, .react-flow__controls, .react-flow__minimap, .react-flow__panel'
        )
      );
      const onCanvas = Boolean(target.closest(".react-flow"));
      lastPointerWasPanelRef.current = shielded || !onCanvas;
    };
    document.addEventListener("pointerdown", pointerHandler, true);
    return () => document.removeEventListener("pointerdown", pointerHandler, true);
  }, []);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable)
      ) {
        return;
      }
      const targetIsShielded = Boolean(
        target?.closest?.(
          '.nokey, [role="dialog"], .react-flow__controls, .react-flow__minimap, .react-flow__panel'
        )
      );
      if (lastPointerWasPanelRef.current || targetIsShielded) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, []);

  useEffect(() => {
    if (!selectedNodeId) return;
    if (nodes.some((node) => node.id === selectedNodeId)) return;
    if (focusedNodeIdRef.current) exitFocus();
    selectedNodeIdRef.current = null;
    setSelectedNodeId(null);
  }, [exitFocus, nodes, selectedNodeId]);

  const deleteSelectedNode = useCallback(() => {
    const nodeId = selectedNodeIdRef.current;
    if (!canEdit || !nodeId) return;
    if (focusedNodeIdRef.current) exitFocus();
    pushHistory(true);
    setNodes((current) => current.filter((node) => node.id !== nodeId));
    setEdges((current) => current.filter((edge) => edge.source !== nodeId && edge.target !== nodeId));
    selectedNodeIdRef.current = null;
    setSelectedNodeId(null);
    markChanged();
  }, [canEdit, exitFocus, markChanged, pushHistory, setEdges, setNodes]);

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
    try {
      const payload = createWorkflowExport({
        name: workflowName.trim() || "未命名工作流",
        description: workflow.description,
        graph: serializeGraph(),
        version,
        assets
      });
      const blob = new Blob([serializeWorkflowShareFile(payload)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = workflowShareFileName(workflowName);
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success("工作流文件已导出（含素材引用清单，不含媒体文件）");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "导出工作流失败");
    }
  }

  const toggleAgentPanel = useCallback(() => {
    if (!agentOpen) {
      if (focusedNodeIdRef.current) exitFocus();
      selectedNodeIdRef.current = null;
      setSelectedNodeId(null);
      setNodes((current) => current.map((node) => ({ ...node, selected: false })));
    }
    setAgentOpen((value) => !value);
  }, [agentOpen, exitFocus, setNodes]);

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
    if (startingRun || running || !canEdit) return;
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

  const handleSelectionChange = useCallback(
    ({ nodes: selectedNodes }: { nodes: StudioNode[] }) => {
      if (selectedNodes.length) {
        if (agentOpen) setAgentOpen(false);
        const nextId = selectedNodes[0].id;
        if (focusedNodeIdRef.current && focusedNodeIdRef.current !== nextId) exitFocus();
        setSelectedNodeId(nextId);
      } else {
        if (focusedNodeIdRef.current) exitFocus();
        setSelectedNodeId(null);
      }
    },
    [agentOpen, exitFocus]
  );

  const handleNodeDoubleClick = useCallback(
    (_event: unknown, node: { id: string }) => enterFocus(node.id),
    [enterFocus]
  );

  const handleNodeDragStart = useCallback(() => {
    setDraggingNode(true);
    pushHistory();
  }, [pushHistory]);

  const handleNodeDragStop = useCallback(() => {
    setDraggingNode(false);
    markChanged();
  }, [markChanged]);

  const openEditWorkbench = useCallback(async () => {
    const nodeId = selectedNodeIdRef.current;
    if (!nodeId) return;
    if (canEdit) {
      const saved = await saveWorkflow(true);
      if (!saved) return;
    }
    setInspectorExpanded(false);
    inspectorExpandedRef.current = false;
    router.push(`/studio/${workflow.id}/edit/${nodeId}`);
  }, [canEdit, router, saveWorkflow, workflow.id]);

  const handleDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      const type = event.dataTransfer.getData("application/novaflow-node") as WorkflowNodeType;
      if (!NODE_DEFINITIONS[type]) return;
      addNode(type, screenToFlowPosition({ x: event.clientX, y: event.clientY }));
    },
    [addNode, screenToFlowPosition]
  );

  const handleDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  }, []);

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
        <Button
          variant="ghost"
          size="icon"
          className="hidden size-8 md:flex"
          onClick={() => setImportOpen(true)}
          title="导入工作流文件"
          aria-label="导入工作流文件"
          data-testid="studio-import-workflow"
        >
          <FileUp className="size-3.5" />
        </Button>
        <Button variant="ghost" size="icon" className="hidden size-8 md:flex" onClick={exportWorkflow} title="导出工作流文件（可分享 / 导入）" aria-label="导出工作流文件" data-testid="studio-export-workflow">
          <Download className="size-3.5" />
        </Button>
        <div className="flex-1" />
        <Button variant="ghost" size="sm" asChild title="分镜表：查看/导入/导出本工作流的分镜">
          <Link href={`/storyboards?workflowId=${workflow.id}`} data-testid="studio-storyboards-link">
            <Film className="size-3.5" />
            <span className="hidden md:inline">分镜表</span>
          </Link>
        </Button>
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
        <Button size="sm" className="min-w-[92px]" onClick={() => void startRun()} disabled={startingRun || running}
          title={`视频生成 ${cost.videoNodes} 个节点，设置时长合计 ${cost.videoSeconds} 秒，图片生成 ${cost.imageNodes} 个节点。实际计费以服务商为准。`}>
          {startingRun || running ? <LoaderCircle className="size-3.5 animate-spin" /> : <Play className="size-3.5 fill-current" />}
          {running ? `${activeRun?.progress || 0}%` : startingRun ? "启动中" : cost.generationNodes ? `运行 · ${cost.generationNodes} 个生成节点` : "运行 · 无生成"}
        </Button>
      </header>

      <div className="relative flex min-h-0 flex-1">
        <aside className="hidden w-[216px] shrink-0 border-r border-white/[0.065] lg:block">
          <NodePalette onAdd={addNode} onCustomAdd={openBatchAdd} />
        </aside>

        <main ref={canvasRef} className={cn("relative min-w-0 flex-1", focusedNodeId && "studio-focus-mode")}>
          <StudioNodeActionsContext.Provider value={nodeActions}>
          <StudioNodeTimelineContext.Provider value={timelineClipsByNode}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeDragStart={handleNodeDragStart}
            onNodeDragStop={handleNodeDragStop}
            onSelectionDragStart={handleNodeDragStart}
            onSelectionDragStop={handleNodeDragStop}
            onNodeDoubleClick={handleNodeDoubleClick}
            nodesDraggable={!focusedNodeId}
            onSelectionChange={handleSelectionChange}
            onDrop={handleDrop}
            onDragOver={handleDragOver}
            fitView
            fitViewOptions={FIT_VIEW_OPTIONS}
            minZoom={0.05}
            maxZoom={1.6}
            snapToGrid
            snapGrid={SNAP_GRID}
            deleteKeyCode={canEdit ? ["Backspace", "Delete"] : null}
            defaultEdgeOptions={DEFAULT_EDGE_OPTIONS}
            proOptions={PRO_OPTIONS}
            colorMode="dark"
            className="bg-[#090a0c]"
          >
            <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="#30333a" />
            <Controls position="bottom-left" showInteractive={false} />
            <StudioMiniMap />
          </ReactFlow>
          </StudioNodeTimelineContext.Provider>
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
                <div className="h-[calc(100%-44px)]"><NodePalette onAdd={addNode} onCustomAdd={() => { setPaletteOpen(false); openBatchAdd(); }} onClose={() => setPaletteOpen(false)} /></div>
              </div>
              <button className="flex-1 bg-black/55 backdrop-blur-sm" onClick={() => setPaletteOpen(false)} aria-label="关闭" />
            </div>
          ) : null}

          {inspectorExpanded ? (
            <button
              type="button"
              aria-label="收起全屏编辑"
              className="fixed inset-0 z-[60] cursor-default bg-black/65 backdrop-blur-[3px]"
              onClick={collapseInspectorExpanded}
            />
          ) : null}

          {selectedNode && !draggingNode ? (
            <FloatingNodePanelFrame
              selectedNode={selectedNode}
              canvasSize={canvasSize}
              focusedNodeId={focusedNodeId}
              expanded={inspectorExpanded}
            >
              <NodeInspector
                key={selectedNode.id}
                node={selectedNode}
                providers={providers}
                assets={assets}
                characters={characters}
                whiteModels={whiteModels}
                incomingVideoCount={incomingVideoCount}
                onChange={updateNode}
                onReplaceConfig={replaceNodeConfig}
                onExtraPortsChange={canEdit ? updateExtraPorts : undefined}
                onDelete={deleteSelectedNode}
                onAssetAdded={(asset) => setAssets((current) => [asset, ...current])}
                onClose={closeEditor}
                focused={focusedNodeId === selectedNode.id}
                onToggleFocus={() => (focusedNodeId === selectedNode.id ? exitFocus() : enterFocus(selectedNode.id))}
                onOpenWorkbench={
                  selectedNode.data.nodeType === "edit" || selectedNode.data.nodeType === "stitch"
                    ? openEditWorkbench
                    : undefined
                }
                expanded={inspectorExpanded}
                onToggleExpanded={
                  selectedNode.data.nodeType === "camera"
                    ? toggleInspectorExpanded
                    : undefined
                }
                timelineClips={selectedTimelineClips}
                onReorderClips={canEdit && !selectedHasMultiVideoSource ? reorderSelectedClips : undefined}
                editable={canEdit}
              />
            </FloatingNodePanelFrame>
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
            initialMode={initialAgentMode === "storyboard" ? "storyboard" : "workflow"}
            initialStoryboardId={initialAgentStoryboardId}
          />

          <AddNodesDialog
            open={batchAddOpen}
            onOpenChange={setBatchAddOpen}
            providers={providers}
            assets={assets}
            anchor={batchAddAnchor}
            onAdd={handleBatchAdd}
          />

          <ImportWorkflowDialog
            open={importOpen}
            onOpenChange={setImportOpen}
            onImported={(imported) => {
              setImportOpen(false);
              router.push(`/studio/${imported.id}`);
            }}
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

/**
 * Keeps pan/zoom-driven placement updates inside this small subtree. The main
 * StudioEditor no longer subscribes to the viewport, so React Flow panning and
 * zooming do not re-render the whole graph/inspector tree. `children` keeps the
 * same element reference during viewport changes, letting React skip the
 * inspector body unless the selected node itself changed.
 */
function FloatingNodePanelFrame({
  selectedNode,
  canvasSize,
  focusedNodeId,
  expanded,
  children
}: {
  selectedNode: StudioNode;
  canvasSize: { width: number; height: number };
  focusedNodeId: string | null;
  expanded: boolean;
  children: React.ReactNode;
}) {
  const viewport = useViewport();
  const floatingPanelStyle = useMemo<CSSProperties | null>(() => {
    const width = canvasSize.width;
    const height = canvasSize.height;
    if (expanded) {
      // Camera preview expands to the real viewport (not just the canvas
      // column) so the primary header / node palette never squeeze its stage.
      return {
        position: "fixed",
        left: 12,
        top: 12,
        width: "calc(100vw - 24px)",
        height: "calc(100dvh - 24px)",
        zIndex: 70
      };
    }
    if (!width || !height) {
      return { right: 16, top: 74, width: FLOATING_PANEL_WIDTH, height: FLOATING_PANEL_MAX_HEIGHT };
    }
    if (width < 760) {
      // Keep a compact bottom sheet so the canvas above stays usable on
      // narrow windows instead of turning the inspector into a full-screen
      // overlay that hides every node.
      return {
        left: 12,
        right: 12,
        bottom: 12,
        height: Math.min(520, Math.max(260, Math.round(height * 0.5)))
      };
    }
    const margin = 16;
    const gap = 18;
    // Keep normal-mode inspectors compact. Video editing moved to its own
    // full-screen workbench, so the floating panel must not eat the canvas or
    // cover nodes while they are being arranged.
    const panelWidth = Math.min(FLOATING_PANEL_WIDTH, Math.max(240, width - margin * 2));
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
  }, [canvasSize.height, canvasSize.width, expanded, selectedNode, viewport]);

  if (!floatingPanelStyle) return null;
  return (
    <div
      className={cn(
        "absolute z-40 flex overflow-hidden rounded-[22px] border bg-[#0e1013]/96 shadow-[0_28px_90px_rgba(0,0,0,.68)] backdrop-blur-2xl transition-[border-color,box-shadow] duration-300",
        expanded && "fixed z-[70] rounded-2xl bg-[#0e1013]/[0.985] shadow-[0_0_0_1px_rgba(198,255,74,.08),0_32px_120px_rgba(0,0,0,.8)]",
        focusedNodeId === selectedNode.id
          ? "border-[var(--accent)]/30 shadow-[0_0_0_1px_rgba(198,255,74,.10),0_30px_100px_rgba(0,0,0,.74)]"
          : "border-white/[0.14]"
      )}
      style={floatingPanelStyle}
      role="dialog"
      aria-label={`${selectedNode.data.label} 节点编辑`}
    >
      {children}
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
