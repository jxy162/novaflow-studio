"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  type Connection,
  type Edge,
  type EdgeChange,
  type NodeChange,
  type NodeTypes
} from "@xyflow/react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Download,
  LoaderCircle,
  PanelLeft,
  PanelRight,
  Play,
  Redo2,
  Save,
  Settings2,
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
import { NODE_DEFINITIONS, executionPlan } from "@/lib/workflow";
import { modelSupportsImage, modelSupportsVideo, type ProviderPublic, type WorkflowEdge, type WorkflowGraph, type WorkflowNode, type WorkflowNodeType } from "@/lib/types";
import { cn } from "@/lib/utils";
import { NodePalette } from "@/components/studio/node-palette";
import { NodeInspector } from "@/components/studio/node-inspector";
import { RunConsole, type ActiveRun, type RunLog } from "@/components/studio/run-console";
import { StudioFlowNode } from "@/components/studio/studio-node";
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

const DEFAULT_CONFIG: Record<WorkflowNodeType, Record<string, unknown>> = {
  prompt: { text: "" },
  imageInput: { assetId: "", url: "" },
  imageGen: {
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
    extra: {}
  },
  videoInput: { assetId: "", url: "" },
  audioInput: { assetId: "", url: "", volume: 1, loop: true },
  video: {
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
    extra: {}
  },
  edit: {
    width: 1280,
    height: 720,
    fps: 24,
    fit: "contain",
    background: "#000000",
    transition: "cut",
    transitionDuration: 0.4,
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
    faststart: true,
    clips: []
  },
  camera: {
    preset: "dolly-in",
    duration: 5,
    fps: 30,
    intensity: 5,
    easing: "easeInOut",
    keyframes: []
  },
  stitch: {
    width: 1280,
    height: 720,
    fps: 24,
    fit: "contain",
    background: "#000000",
    transition: "cut",
    transitionDuration: 0.4,
    audioMode: "concat",
    audioVolume: 1,
    musicVolume: 0.35,
    musicLoop: true,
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
    faststart: true,
    clips: []
  },
  extractFrame: { timestamp: 0 },
  output: { filename: "final" }
};

const NODE_WIDTH = 248;
const NODE_HEIGHT = 150;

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
        data: { label: node.data.label, config: node.data.config, nodeType: node.type, runStatus: "idle" }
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
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [assets, setAssets] = useState(initialAssets);
  const [activeRun, setActiveRun] = useState<ActiveRun | null>(null);
  const [runLogs, setRunLogs] = useState<RunLog[]>([]);
  const [runConsoleOpen, setRunConsoleOpen] = useState(true);
  const [startingRun, setStartingRun] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [activeEditors, setActiveEditors] = useState<Array<{ id: string; username: string; name: string; cursor_node_id?: string | null }>>([]);
  const remoteVersionRef = useRef(workflow.version);
  const remoteWarningRef = useRef(false);
  const { screenToFlowPosition, fitView } = useReactFlow();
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
  const selectedNode = useMemo(
    () => nodes.find((node) => node.id === selectedNodeId) || null,
    [nodes, selectedNodeId]
  );
  const running = activeRun?.status === "queued" || activeRun?.status === "running";
  const incomingVideoCount = selectedNodeId
    ? edges.filter((edge) => edge.target === selectedNodeId && edge.targetHandle === "video").length
    : 0;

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
        nodes: structuredClone(nodes),
        edges: structuredClone(edges)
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
        data: { label: node.data.label, config: node.data.config }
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
      pushHistory(true);
      setEdges((current) =>
        addEdge(
          {
            ...connection,
            id: `${connection.source}-${connection.target}-${connection.targetHandle}-${Date.now().toString(36)}`,
            type: "smoothstep",
            animated: false,
            markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: "#626873" },
            style: { stroke: "#626873" }
          },
          current
        )
      );
      markChanged();
    },
    [markChanged, pushHistory, setEdges]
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

  function deleteSelectedNode() {
    if (!canEdit || !selectedNodeId) return;
    pushHistory(true);
    setNodes((current) => current.filter((node) => node.id !== selectedNodeId));
    setEdges((current) => current.filter((edge) => edge.source !== selectedNodeId && edge.target !== selectedNodeId));
    setSelectedNodeId(null);
    markChanged();
  }

  function autoLayout() {
    pushHistory(true);
    const graph = new dagre.graphlib.Graph();
    graph.setDefaultEdgeLabel(() => ({}));
    graph.setGraph({ rankdir: "LR", nodesep: 55, ranksep: 105, marginx: 60, marginy: 60 });
    nodes.forEach((node) => graph.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT }));
    edges.forEach((edge) => graph.setEdge(edge.source, edge.target));
    dagre.layout(graph);
    setNodes((current) =>
      current.map((node) => {
        const layout = graph.node(node.id);
        return layout
          ? { ...node, position: { x: layout.x - NODE_WIDTH / 2, y: layout.y - NODE_HEIGHT / 2 } }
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
      setInspectorOpen(true);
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
        {activeRun ? (
          <Button variant="ghost" size="sm" onClick={() => setRunConsoleOpen((value) => !value)} className="hidden sm:inline-flex">
            <Terminal className="size-3.5" /> 日志
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="icon"
          className="size-8 xl:hidden"
          onClick={() => setInspectorOpen(true)}
          title="节点设置"
        >
          <Settings2 className="size-4" />
        </Button>
        <Button size="sm" className="min-w-[92px]" onClick={() => void startRun()} disabled={startingRun || running}>
          {startingRun || running ? <LoaderCircle className="size-3.5 animate-spin" /> : <Play className="size-3.5 fill-current" />}
          {running ? `${activeRun?.progress || 0}%` : startingRun ? "启动中" : "运行"}
        </Button>
      </header>

      <div className="relative flex min-h-0 flex-1">
        <aside className="hidden w-[216px] shrink-0 border-r border-white/[0.065] lg:block">
          <NodePalette onAdd={(type) => addNode(type)} />
        </aside>

        <main className="relative min-w-0 flex-1">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeDragStart={() => pushHistory()}
            onSelectionChange={({ nodes: selectedNodes }) => {
              if (selectedNodes.length) setSelectedNodeId(selectedNodes[0].id);
              else setSelectedNodeId(null);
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
              type: "smoothstep",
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

          {inspectorOpen ? (
            <div className="absolute inset-0 z-50 flex justify-end xl:hidden">
              <button className="flex-1 bg-black/55 backdrop-blur-sm" onClick={() => setInspectorOpen(false)} aria-label="关闭" />
              <div className="w-[min(320px,88vw)] border-l border-white/[0.08] bg-[#0e1013] shadow-2xl">
                <NodeInspector
                  node={selectedNode}
                  providers={providers}
                  assets={assets}
                  incomingVideoCount={incomingVideoCount}
                  onChange={updateNode}
                  onDelete={deleteSelectedNode}
                  onAssetAdded={(asset) => setAssets((current) => [asset, ...current])}
                  onClose={() => setInspectorOpen(false)}
                />
              </div>
            </div>
          ) : null}
        </main>

        <aside className="hidden w-[300px] shrink-0 border-l border-white/[0.065] xl:block">
          <NodeInspector
            node={selectedNode}
            providers={providers}
            assets={assets}
            incomingVideoCount={incomingVideoCount}
            onChange={updateNode}
            onDelete={deleteSelectedNode}
            onAssetAdded={(asset) => setAssets((current) => [asset, ...current])}
          />
        </aside>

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
    type: "smoothstep",
    animated: false,
    markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: "#626873" },
    style: { stroke: "#626873" }
  };
}








