"use client";

import { FinishingFields } from "./finishing-fields";

import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Copy,
  Download,
  Film,
  LoaderCircle,
  Music2,
  Pause,
  Play,
  Plus,
  Redo2,
  Repeat2,
  RotateCcw,
  Save,
  Scissors,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Trash2,
  TriangleAlert,
  Undo2,
  Volume2,
  VolumeX
} from "lucide-react";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent
} from "react";
import { Logo } from "@/components/layout/logo";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/primitives";
import { NODE_DEFINITIONS } from "@/lib/workflow";
import type { WorkflowGraph, WorkflowNode } from "@/lib/types";
import {
  formatTimelineTime,
  TIMELINE_MAX_SPEED,
  TIMELINE_MAX_VOLUME,
  TIMELINE_MIN_CLIP_DURATION,
  TIMELINE_MIN_SPEED,
  type BuiltTimeline,
  type TimelineClip
} from "@/lib/timeline";
import {
  appendWorkbenchClipFromMedia,
  buildWorkbenchTimeline,
  clampWorkbenchPlayhead,
  duplicateWorkbenchClip,
  estimateWorkbenchExportDuration,
  findWorkbenchClipAtTime,
  formatWorkbenchClock,
  formatWorkbenchTimecode,
  normalizeWorkbenchClips,
  removeWorkbenchClip,
  reorderWorkbenchClips,
  resetWorkbenchClip,
  setWorkbenchClipTrimAtPlayhead,
  splitWorkbenchClipAtTime,
  updateWorkbenchClip,
  type WorkbenchClip,
  type WorkbenchMedia
} from "@/lib/video-workbench";
import { buildTimelineMediaForNode } from "@/components/studio/timeline-derived";
import { VideoEditTimeline } from "@/components/studio/video-edit-timeline";
import type { StudioAsset, StudioNode } from "@/components/studio/types";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

export type VideoEditWorkbenchProps = {
  workflow: {
    id: string;
    name: string;
    description?: string;
    graph: WorkflowGraph;
    version: number;
    updatedAt?: string;
  };
  nodeId: string;
  assets: StudioAsset[];
  canEdit: boolean;
};

type WorkbenchTab = "clip" | "sequence" | "audio" | "export";

type WorkbenchSnapshot = {
  config: Record<string, unknown>;
  nodeName: string;
};

type ApplyOptions = { forceHistory?: boolean };

type AudioSettings = {
  audioMode: string;
  audioVolume: number;
  musicVolume: number;
  musicLoop: boolean;
};

const EMPTY_CLIPS: unknown[] = [];
const DENSE_INPUT = "h-8 rounded-lg px-2.5 text-[11px]";
const DENSE_SELECT = "h-8 rounded-lg px-2.5 pr-8 text-[11px]";

const XFADE_OPTIONS = [
  ["cut", "硬切"],
  ["fade", "淡入淡出"],
  ["dissolve", "溶解"],
  ["wipeleft", "左擦除"],
  ["slideright", "右滑动"],
  ["circleopen", "圆形展开"]
] as const;
const XFADE_LABELS = Object.fromEntries(XFADE_OPTIONS) as Record<string, string>;

const AUDIO_MODE_OPTIONS = [
  ["concat", "顺序拼接"],
  ["mix", "混合全部片段"],
  ["first", "仅第一段"],
  ["none", "静音片段原声"]
] as const;

const SIZE_PRESETS = [
  { label: "16:9 · 1080p", width: 1920, height: 1080 },
  { label: "16:9 · 720p", width: 1280, height: 720 },
  { label: "9:16 · 竖屏", width: 1080, height: 1920 },
  { label: "1:1 · 方形", width: 1080, height: 1080 },
  { label: "4:3 · 横屏", width: 1440, height: 1080 }
] as const;

const SPEED_PRESETS = [0.5, 1, 1.5, 2] as const;

const PANEL_TABS: { id: WorkbenchTab; label: string; icon: typeof Scissors }[] = [
  { id: "clip", label: "片段", icon: Scissors },
  { id: "sequence", label: "序列", icon: SlidersHorizontal },
  { id: "audio", label: "音频", icon: Music2 },
  { id: "export", label: "导出", icon: Download }
];

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function toStudioNode(node: WorkflowNode): StudioNode {
  return {
    id: node.id,
    type: node.type,
    position: node.position,
    data: {
      label: node.data.label,
      config: node.data.config || {},
      ...(node.data.extraPorts ? { extraPorts: node.data.extraPorts } : {}),
      nodeType: node.type,
      runStatus: "idle"
    }
  } as StudioNode;
}

function hasDirtyFlag(saveState: "saved" | "saving" | "error", dirty: boolean): boolean {
  return dirty || saveState === "saving";
}

function PanelField({
  label,
  hint,
  children,
  className
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-medium text-[var(--muted)]">{label}</span>
        {hint ? <span className="truncate text-[9px] text-[var(--subtle)]">{hint}</span> : null}
      </div>
      {children}
    </div>
  );
}

function NumericField({
  label,
  value,
  min,
  max,
  disabled = false,
  onCommit,
  onClear,
  className
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  disabled?: boolean;
  onCommit: (value: number) => void;
  onClear?: () => void;
  className?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  const rounded = Math.round(value * 1000) / 1000;
  const display = text ?? String(Number.isFinite(rounded) ? rounded : 0);
  return (
    <label className="block min-w-0">
      <span className="mb-1 block truncate text-[9px] leading-none text-[var(--subtle)]">{label}</span>
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        value={display}
        disabled={disabled}
        title={`${label}，范围 ${min} – ${max}`}
        aria-label={label}
        onChange={(event) => {
          const raw = event.target.value;
          setText(raw);
          if (raw.trim() === "") {
            onClear?.();
            return;
          }
          const parsed = Number(raw.replace(",", "."));
          if (Number.isFinite(parsed)) onCommit(parsed);
        }}
        onBlur={() => setText(null)}
        onKeyDown={(event: ReactKeyboardEvent<HTMLInputElement>) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            setText(null);
            event.currentTarget.blur();
          }
        }}
        className={cn(
          "h-8 w-full min-w-0 rounded-lg border border-white/[0.1] bg-[#0b0d11] px-2 font-mono text-[11px] tabular-nums text-[var(--text)] outline-none transition placeholder:text-[var(--subtle)] hover:border-white/[0.18] focus:border-[var(--accent)]/55 focus:ring-1 focus:ring-[var(--accent)]/15 disabled:cursor-not-allowed disabled:opacity-45",
          className
        )}
      />
    </label>
  );
}

function CheckRow({
  label,
  checked,
  disabled,
  onChange
}: {
  label: React.ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-[10px] text-[var(--muted)]">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="size-3 accent-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
      />
      {label}
    </label>
  );
}

function SmallButton({
  children,
  onClick,
  disabled,
  title,
  className,
  danger,
  testId
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  className?: string;
  danger?: boolean;
  testId?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      data-testid={testId}
      className={cn(
        "flex h-8 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-2 text-[10px] font-medium text-[var(--muted)] outline-none transition hover:border-white/[0.2] hover:bg-white/[0.07] hover:text-white focus-visible:ring-1 focus-visible:ring-[var(--accent)]/50 disabled:cursor-not-allowed disabled:opacity-35",
        danger && "hover:border-red-400/35 hover:bg-red-500/[0.08] hover:text-red-300",
        className
      )}
    >
      {children}
    </button>
  );
}

function Callout({
  children,
  tone = "neutral"
}: {
  children: React.ReactNode;
  tone?: "neutral" | "amber" | "danger" | "green";
}) {
  const toneClass =
    tone === "amber"
      ? "border-amber-400/15 bg-amber-400/[0.045] text-amber-100/75"
      : tone === "danger"
        ? "border-red-400/20 bg-red-500/[0.06] text-red-200/80"
        : tone === "green"
          ? "border-[var(--accent)]/15 bg-[var(--accent)]/[0.045] text-[var(--muted)]"
          : "border-white/[0.06] bg-white/[0.018] text-[var(--subtle)]";
  return <div className={cn("rounded-xl border p-2.5 text-[9px] leading-4", toneClass)}>{children}</div>;
}

function displayAutoSaveState(
  saveState: "saved" | "saving" | "error",
  dirty: boolean
): { label: string; tone: string; icon: React.ReactNode } {
  if (saveState === "saving") {
    return {
      label: "保存中",
      tone: "text-[var(--muted)]",
      icon: <LoaderCircle className="size-3 animate-spin" />
    };
  }
  if (saveState === "error") {
    return {
      label: "保存失败",
      tone: "text-red-300",
      icon: <TriangleAlert className="size-3" />
    };
  }
  if (dirty) {
    return {
      label: "未保存",
      tone: "text-amber-200/80",
      icon: <span className="size-1.5 rounded-full bg-amber-300" />
    };
  }
  return {
    label: "已自动保存",
    tone: "text-[var(--subtle)]",
    icon: <Check className="size-3 text-[var(--success)]" />
  };
}

export function VideoEditWorkbench(props: VideoEditWorkbenchProps) {
  const node = props.workflow.graph.nodes.find((item) => item.id === props.nodeId) ?? null;
  if (!node) {
    return (
      <div className="grid h-[100dvh] place-items-center bg-[#08090b] p-8 text-center">
        <div>
          <Clapperboard className="mx-auto mb-3 size-7 text-[var(--subtle)]" />
          <div className="text-sm font-medium">剪辑节点不存在</div>
          <p className="mt-1 text-[11px] text-[var(--subtle)]">该节点可能已被删除，请返回工作流重新选择。</p>
          <a href={`/studio/${props.workflow.id}`} className="mt-4 inline-flex h-9 items-center rounded-xl border border-white/[0.12] px-3 text-xs text-[var(--muted)]">
            返回工作流
          </a>
        </div>
      </div>
    );
  }
  return <WorkbenchEditor {...props} node={node} />;
}

function WorkbenchEditor({
  workflow,
  nodeId,
  assets,
  canEdit,
  node
}: VideoEditWorkbenchProps & { node: WorkflowNode }) {
  const router = useRouter();
  const backHref = `/studio/${workflow.id}?node=${encodeURIComponent(nodeId)}`;
  const initialConfig = node.data.config || {};
  const [config, setConfig] = useState<Record<string, unknown>>(() => ({ ...initialConfig }));
  const [nodeName, setNodeName] = useState(() => (node.data.label || "视频剪辑").slice(0, 120));
  const configRef = useRef(config);
  const nodeNameRef = useRef(nodeName);
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [saveError, setSaveError] = useState<string | null>(null);
  const versionRef = useRef(workflow.version);
  const revisionRef = useRef(0);
  const savedRevisionRef = useRef(0);
  const savePromiseRef = useRef<Promise<boolean> | null>(null);
  const baseGraphRef = useRef(workflow.graph);
  const historyRef = useRef<WorkbenchSnapshot[]>([]);
  const futureRef = useRef<WorkbenchSnapshot[]>([]);
  const lastHistoryAtRef = useRef(0);
  const [, setHistoryTick] = useState(0);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<WorkbenchTab>("clip");
  const [playhead, setPlayhead] = useState(0);
  const playheadRef = useRef(0);
  const [playing, setPlaying] = useState(false);
  const playingRef = useRef(false);
  const [loop, setLoop] = useState(false);
  const loopRef = useRef(false);
  const [previewMuted, setPreviewMuted] = useState(false);
  const [previewErrors, setPreviewErrors] = useState<Record<string, boolean>>({});
  const videoRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const pendingSeekRef = useRef<number | null>(null);
  const autoSelectedRef = useRef(false);
  const [busyAction, setBusyAction] = useState<"back" | null>(null);

  const studioNodes = useMemo<StudioNode[]>(
    () => workflow.graph.nodes.map(toStudioNode),
    [workflow.graph.nodes]
  );
  const media = useMemo(
    () => buildTimelineMediaForNode(nodeId, studioNodes, workflow.graph.edges, assets),
    [assets, nodeId, studioNodes, workflow.graph.edges]
  );
  const rawClips = Array.isArray(config.clips) ? config.clips : EMPTY_CLIPS;
  const clips = useMemo(() => normalizeWorkbenchClips(rawClips, media), [media, rawClips]);
  const built = useMemo(() => buildWorkbenchTimeline(clips, media), [clips, media]);
  const totalDuration = built.totalDuration;
  const fps = Math.round(clampNumber(Number(config.fps) || 24, 6, 60));
  const width = Math.round(clampNumber(Number(config.width) || 1280, 128, 4096));
  const height = Math.round(clampNumber(Number(config.height) || 720, 128, 4096));
  const transitionValue = String(config.transition || "cut");
  const transitionLabel = XFADE_LABELS[transitionValue] ?? transitionValue;
  const transitionDuration = clampNumber(Number(config.transitionDuration) || 0.4, 0.05, 3);
  const estimatedExportDuration = useMemo(
    () => estimateWorkbenchExportDuration(built, transitionValue, transitionDuration),
    [built, transitionDuration, transitionValue]
  );
  const audioSettings: AudioSettings = {
    audioMode: String(config.audioMode || "concat"),
    audioVolume: clampNumber(Number(config.audioVolume ?? 1), 0, 4),
    musicVolume: clampNumber(Number(config.musicVolume ?? 0.35), 0, 4),
    musicLoop: config.musicLoop !== false
  };
  const audioAssets = useMemo(() => assets.filter((asset) => asset.kind === "audio"), [assets]);
  const musicAsset = audioAssets.find((asset) => asset.id === String(config.musicAssetId || "")) ?? null;

  const selectedClip = clips.find((clip) => clip.id === selectedClipId) ?? null;
  const selectedBuiltClip = built.clips.find((clip) => clip.key === selectedClipId) ?? null;
  const selectedIndex = selectedBuiltClip
    ? built.clips.findIndex((clip) => clip.key === selectedBuiltClip.key)
    : -1;
  const selectedSource = selectedClip
    ? media.find((item) => item.sourceIndex === selectedClip.sourceIndex) ?? null
    : null;
  const activeHit = findWorkbenchClipAtTime(built, playhead);
  const activeClip = activeHit?.clip ?? null;
  const activeIndex = activeHit?.index ?? -1;
  const activeKey = activeClip?.key ?? null;
  const activeSource = activeClip
    ? media.find((item) => item.sourceIndex === activeClip.sourceIndex) ?? null
    : null;
  const activePreviewError = Boolean(activeClip && previewErrors[activeClip.key]);
  const activeHasVideo = Boolean(activeClip?.previewUrl) && !activePreviewError;
  const activeThumbnail =
    typeof activeClip?.thumbnailUrl === "string" ? activeClip.thumbnailUrl.trim() : "";
  const activePreviewKind: "video" | "poster" | "empty" = !activeClip
    ? "empty"
    : activeHasVideo
      ? "video"
      : activeThumbnail
        ? "poster"
        : "empty";
  const selectedInsidePlayhead = Boolean(
    selectedBuiltClip &&
      playhead >= selectedBuiltClip.start - 1e-6 &&
      playhead <= selectedBuiltClip.end + 1e-6
  );
  const canSplitAtPlayhead = useMemo(() => {
    if (!canEdit) return false;
    const hit = findWorkbenchClipAtTime(built, playhead);
    if (!hit) return false;
    return (
      hit.localTime > TIMELINE_MIN_CLIP_DURATION + 1e-6 &&
      hit.clip.normalized.duration - hit.localTime > TIMELINE_MIN_CLIP_DURATION + 1e-6
    );
  }, [built, canEdit, playhead]);
  const usedCountBySource = useMemo(() => {
    const counts = new Map<number, number>();
    for (const clip of clips) counts.set(clip.sourceIndex, (counts.get(clip.sourceIndex) ?? 0) + 1);
    return counts;
  }, [clips]);
  const activeClipLabel = activeClip
    ? activeClip.label || activeSource?.label || `片段 ${activeIndex + 1}`
    : null;

  useEffect(() => {
    loopRef.current = loop;
  }, [loop]);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  // --- history / dirty state -------------------------------------------------
  function markDirty() {
    revisionRef.current += 1;
    dirtyRef.current = true;
    setDirty(true);
    setSaveState((current) => (current === "saving" ? "saving" : "saved"));
  }

  function pushHistory(force = false) {
    const now = Date.now();
    if (!force && now - lastHistoryAtRef.current < 320) {
      futureRef.current = [];
      return;
    }
    lastHistoryAtRef.current = now;
    historyRef.current.push({ config: configRef.current, nodeName: nodeNameRef.current });
    if (historyRef.current.length > 80) historyRef.current.shift();
    futureRef.current = [];
    setHistoryTick((value) => value + 1);
  }

  function applyConfig(next: Record<string, unknown>, options?: ApplyOptions) {
    if (!canEdit) return;
    pushHistory(Boolean(options?.forceHistory));
    configRef.current = next;
    setConfig(next);
    markDirty();
  }

  function patchConfig(patch: Record<string, unknown>, options?: ApplyOptions) {
    applyConfig({ ...configRef.current, ...patch }, options);
  }

  function commitClips(nextClips: WorkbenchClip[], options?: ApplyOptions) {
    const materialized = normalizeWorkbenchClips(nextClips, media);
    applyConfig({ ...configRef.current, clips: materialized }, options);
  }

  function undo() {
    if (!canEdit) return;
    const previous = historyRef.current.pop();
    if (!previous) return;
    futureRef.current.push({ config: configRef.current, nodeName: nodeNameRef.current });
    configRef.current = previous.config;
    nodeNameRef.current = previous.nodeName;
    setConfig(previous.config);
    setNodeName(previous.nodeName);
    markDirty();
    setHistoryTick((value) => value + 1);
  }

  function redo() {
    if (!canEdit) return;
    const next = futureRef.current.pop();
    if (!next) return;
    historyRef.current.push({ config: configRef.current, nodeName: nodeNameRef.current });
    configRef.current = next.config;
    nodeNameRef.current = next.nodeName;
    setConfig(next.config);
    setNodeName(next.nodeName);
    markDirty();
    setHistoryTick((value) => value + 1);
  }

  function handleNodeNameChange(value: string) {
    if (!canEdit) return;
    const next = value.slice(0, 120);
    pushHistory(false);
    nodeNameRef.current = next;
    setNodeName(next);
    markDirty();
  }

  // --- persistence ------------------------------------------------------------
  function currentGraph(): WorkflowGraph {
    const base = baseGraphRef.current;
    const label = nodeNameRef.current.trim().slice(0, 120) || node.data.label || "视频剪辑";
    return {
      ...base,
      nodes: base.nodes.map((item) =>
        item.id === nodeId
          ? { ...item, data: { ...item.data, label, config: configRef.current } }
          : item
      )
    };
  }

  async function saveWorkflow(automatic = false): Promise<boolean> {
    if (!canEdit) return false;
    if (savePromiseRef.current) {
      const previous = await savePromiseRef.current;
      if (!previous) return false;
      if (revisionRef.current === savedRevisionRef.current) return true;
      return saveWorkflow(automatic);
    }
    const revision = revisionRef.current;
    setSaveState("saving");
    setSaveError(null);
    const task = (async () => {
      try {
        const response = await fetch(`/api/workflows/${workflow.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: workflow.name,
            graph: currentGraph(),
            version: versionRef.current
          })
        });
        const data = await response.json().catch(() => ({}));
        if (response.status === 409) {
          const message = data.error || "工作流已被其他窗口修改，请返回工作流重新打开剪辑工作台";
          setSaveError(message);
          setSaveState("error");
          if (!automatic) toast.error(message);
          return false;
        }
        if (!response.ok) throw new Error(data.error || "保存剪辑失败");
        versionRef.current = Number(data.workflow?.version) || versionRef.current + 1;
        savedRevisionRef.current = revision;
        if (revision === revisionRef.current) {
          dirtyRef.current = false;
          setDirty(false);
        }
        setSaveState("saved");
        if (!automatic) toast.success("剪辑已保存");
        return true;
      } catch (error) {
        const message = error instanceof Error ? error.message : "保存剪辑失败";
        setSaveError(message);
        setSaveState("error");
        if (!automatic) toast.error(message);
        return false;
      }
    })();
    savePromiseRef.current = task;
    try {
      return await task;
    } finally {
      if (savePromiseRef.current === task) savePromiseRef.current = null;
    }
  }

  const saveWorkflowRef = useRef(saveWorkflow);
  saveWorkflowRef.current = saveWorkflow;

  useEffect(() => {
    if (!dirty || !canEdit) return;
    const timer = setTimeout(() => void saveWorkflowRef.current(true), 900);
    return () => clearTimeout(timer);
  }, [canEdit, config, dirty, nodeName]);

  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (dirty && canEdit) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [canEdit, dirty]);

  async function handleBack() {
    if (busyAction) return;
    setBusyAction("back");
    try {
      if (canEdit && (dirtyRef.current || savePromiseRef.current)) {
        const saved = await saveWorkflow(false);
        if (!saved) {
          toast.error("保存失败，尚未离开剪辑工作台");
          return;
        }
      }
      router.push(backHref);
    } finally {
      setBusyAction(null);
    }
  }

  // --- preview / playback -----------------------------------------------------
  function pausePlayback() {
    if (playingRef.current) {
      playingRef.current = false;
      setPlaying(false);
    }
  }

  function syncPreview(time: number, shouldPlay: boolean) {
    const hit = findWorkbenchClipAtTime(built, time);
    const activeKeyHere = hit?.clip.key ?? null;
    for (const clip of built.clips) {
      const element = videoRefs.current[clip.key];
      if (!element) continue;
      try {
        element.playbackRate = clampNumber(clip.normalized.speed, TIMELINE_MIN_SPEED, TIMELINE_MAX_SPEED);
        element.muted = previewMuted || clip.normalized.muted || audioSettings.audioMode === "none";
        element.volume = clampNumber(clip.normalized.volume * audioSettings.audioVolume, 0, 1);
      } catch {
        /* setting playbackRate before metadata can throw in some webviews */
      }
      if (clip.key === activeKeyHere && !previewErrors[clip.key]) {
        const local = clampNumber(
          clip.normalized.trimStart + (time - clip.start) * clip.normalized.speed,
          0,
          clip.normalized.sourceDuration
        );
        if (!shouldPlay || Math.abs(element.currentTime - local) > 0.3) {
          try {
            element.currentTime = local;
          } catch {
            /* seeking before metadata is ready is best-effort */
          }
        }
        if (shouldPlay) {
          const promise = element.play();
          if (promise && typeof promise.catch === "function") void promise.catch(() => undefined);
        } else {
          element.pause();
        }
      } else {
        element.pause();
      }
    }

    const audio = audioRef.current;
    if (audio) {
      try {
        audio.volume = clampNumber(audioSettings.musicVolume, 0, 1);
        audio.muted = previewMuted;
      } catch {
        /* ignore */
      }
      if (musicAsset && shouldPlay) {
        const musicDuration = Number(musicAsset.durationSeconds) || 0;
        if (!audioSettings.musicLoop && musicDuration > 0 && time >= musicDuration - 0.02) {
          audio.pause();
        } else {
          const target =
            audioSettings.musicLoop && musicDuration > 0 ? time % musicDuration : time;
          if (!audioSettings.musicLoop || Math.abs(audio.currentTime - target) > 0.35) {
            try {
              audio.currentTime = Math.max(0, target);
            } catch {
              /* ignore */
            }
          }
          const promise = audio.play();
          if (promise && typeof promise.catch === "function") void promise.catch(() => undefined);
        }
      } else {
        audio.pause();
      }
    }
  }

  function handleSeek(time: number) {
    pausePlayback();
    const target = clampWorkbenchPlayhead(time, totalDuration);
    playheadRef.current = target;
    setPlayhead(target);
    syncPreview(target, false);
  }

  function handleSelectClip(key: string | null, seedTime?: number) {
    pausePlayback();
    setSelectedClipId(key);
    if (key) setActiveTab("clip");
    if (seedTime !== undefined) {
      const target = clampWorkbenchPlayhead(seedTime, totalDuration);
      playheadRef.current = target;
      setPlayhead(target);
      syncPreview(target, false);
    } else {
      syncPreview(playheadRef.current, false);
    }
  }

  function handleSeekBy(delta: number) {
    handleSeek(playheadRef.current + delta);
  }

  function jumpClip(direction: -1 | 1) {
    if (!built.clips.length) return;
    const hit = findWorkbenchClipAtTime(built, playheadRef.current);
    let target = 0;
    if (direction < 0) {
      if (hit && playheadRef.current - hit.clip.start > 0.3) {
        target = hit.clip.start;
      } else {
        const index = hit ? hit.index : built.clips.length - 1;
        target = built.clips[Math.max(0, index - 1)]?.start ?? 0;
      }
    } else {
      const index = hit?.index ?? -1;
      target = built.clips[index + 1]?.start ?? totalDuration;
    }
    handleSeek(target);
  }

  function togglePlayback() {
    if (totalDuration <= 0) return;
    if (playingRef.current) {
      playingRef.current = false;
      setPlaying(false);
      syncPreview(playheadRef.current, false);
      return;
    }
    let start = playheadRef.current;
    if (start >= totalDuration - 1e-4) {
      start = 0;
      playheadRef.current = 0;
      setPlayhead(0);
    }
    playingRef.current = true;
    setPlaying(true);
    syncPreview(start, true);
  }

  useEffect(() => {
    const next = clampWorkbenchPlayhead(playheadRef.current, totalDuration);
    if (Math.abs(next - playheadRef.current) > 1e-9) {
      playheadRef.current = next;
      setPlayhead(next);
    }
    if (totalDuration <= 0) {
      if (playingRef.current) {
        playingRef.current = false;
        setPlaying(false);
      }
      if (playheadRef.current !== 0) {
        playheadRef.current = 0;
        setPlayhead(0);
      }
    }
  }, [totalDuration]);

  useEffect(() => {
    if (pendingSeekRef.current === null) return;
    const requested = pendingSeekRef.current;
    pendingSeekRef.current = null;
    if (playingRef.current) {
      playingRef.current = false;
      setPlaying(false);
    }
    const target = clampWorkbenchPlayhead(requested, totalDuration);
    playheadRef.current = target;
    setPlayhead(target);
    syncPreview(target, false);
    // syncPreview reads the freshly laid-out `built` from this render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [built, totalDuration]);

  useEffect(() => {
    syncPreview(playheadRef.current, playing);
    // Preview sync intentionally reacts to layout/source changes, not every
    // playback tick (the active clip changes drive this effect).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    playing,
    activeKey,
    built,
    previewMuted,
    audioSettings.audioMode,
    audioSettings.audioVolume,
    musicAsset?.id,
    audioSettings.musicVolume,
    audioSettings.musicLoop,
    previewErrors
  ]);

  useEffect(() => {
    if (!playing || totalDuration <= 0) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const delta = Math.max(0, (now - last) / 1000);
      last = now;
      let next = playheadRef.current + delta;
      if (next >= totalDuration) {
        if (loopRef.current) {
          next = next % totalDuration;
          playheadRef.current = next;
          setPlayhead(next);
          syncPreview(next, true);
          raf = requestAnimationFrame(tick);
          return;
        }
        playheadRef.current = totalDuration;
        setPlayhead(totalDuration);
        playingRef.current = false;
        setPlaying(false);
        syncPreview(totalDuration, false);
        return;
      }
      playheadRef.current = next;
      setPlayhead(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // `built` restarts the clock if segments are edited mid-playback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, totalDuration, built]);

  useEffect(() => {
    if (autoSelectedRef.current || !clips.length) return;
    autoSelectedRef.current = true;
    setSelectedClipId((current) => current ?? clips[0].id);
  }, [clips]);

  useEffect(() => {
    if (selectedClipId && !clips.some((clip) => clip.id === selectedClipId)) {
      setSelectedClipId(null);
    }
  }, [clips, selectedClipId]);

  // --- editing operations -----------------------------------------------------
  function handleChangeClip(key: string, patch: Record<string, unknown>) {
    if (!canEdit) return;
    const next = updateWorkbenchClip(clips, key, patch, media);
    commitClips(next);
  }

  function handleMoveClip(fromIndex: number, toIndex: number) {
    if (!canEdit || fromIndex === toIndex) return;
    const next = reorderWorkbenchClips(clips, fromIndex, toIndex);
    if (next.every((clip, index) => clip === clips[index])) return;
    commitClips(next, { forceHistory: true });
  }

  function handleSplit() {
    if (!canEdit) return;
    pausePlayback();
    syncPreview(playheadRef.current, false);
    const result = splitWorkbenchClipAtTime(clips, playheadRef.current, media);
    if (!result) {
      toast.info("请把播放头放到片段内部，且距边缘至少 0.05 秒");
      return;
    }
    pendingSeekRef.current = result.timelineTime;
    commitClips(result.clips, { forceHistory: true });
    setSelectedClipId(result.secondId);
    setActiveTab("clip");
    autoSelectedRef.current = true;
  }

  function handleDuplicate() {
    if (!canEdit || !selectedClipId) return;
    pausePlayback();
    syncPreview(playheadRef.current, false);
    const result = duplicateWorkbenchClip(clips, selectedClipId, media);
    if (!result) return;
    const nextBuilt = buildWorkbenchTimeline(result.clips, media);
    const copy = nextBuilt.clips.find((clip) => clip.key === result.duplicatedId);
    pendingSeekRef.current = copy?.start ?? 0;
    commitClips(result.clips, { forceHistory: true });
    setSelectedClipId(result.duplicatedId);
    setActiveTab("clip");
    autoSelectedRef.current = true;
  }

  function handleDelete() {
    if (!canEdit || !selectedClipId) return;
    pausePlayback();
    syncPreview(playheadRef.current, false);
    const index = built.clips.findIndex((clip) => clip.key === selectedClipId);
    const next = removeWorkbenchClip(clips, selectedClipId);
    if (!next.length) {
      pendingSeekRef.current = 0;
      commitClips(next, { forceHistory: true });
      setSelectedClipId(null);
      return;
    }
    const nextBuilt = buildWorkbenchTimeline(next, media);
    const neighbor = nextBuilt.clips[Math.min(Math.max(index, 0), nextBuilt.clips.length - 1)];
    pendingSeekRef.current = neighbor?.start ?? 0;
    commitClips(next, { forceHistory: true });
    setSelectedClipId(neighbor?.key ?? null);
    setActiveTab("clip");
  }

  function handleAddMedia(item: WorkbenchMedia) {
    if (!canEdit) return;
    const result = appendWorkbenchClipFromMedia(clips, item, media);
    if (!result) return;
    const nextBuilt = buildWorkbenchTimeline(result.clips, media);
    const added = nextBuilt.clips.find((clip) => clip.key === result.clipId);
    pendingSeekRef.current = added?.start ?? 0;
    commitClips(result.clips, { forceHistory: true });
    setSelectedClipId(result.clipId);
    setActiveTab("clip");
    autoSelectedRef.current = true;
  }

  function handleMediaClick(item: WorkbenchMedia) {
    const used = built.clips.find((clip) => clip.sourceIndex === item.sourceIndex);
    if (used) {
      pausePlayback();
      syncPreview(playheadRef.current, false);
      setSelectedClipId(used.key);
      setActiveTab("clip");
      const target = clampWorkbenchPlayhead(used.start, totalDuration);
      playheadRef.current = target;
      setPlayhead(target);
      syncPreview(target, false);
      return;
    }
    handleAddMedia(item);
  }

  function handleResetClip() {
    if (!canEdit || !selectedClipId) return;
    commitClips(resetWorkbenchClip(clips, selectedClipId, media), { forceHistory: true });
  }

  function handleTrimAtPlayhead(edge: "start" | "end") {
    if (!canEdit || !selectedClipId) return;
    const next = setWorkbenchClipTrimAtPlayhead(
      clips,
      selectedClipId,
      playheadRef.current,
      edge,
      media
    );
    if (!next) {
      toast.info("播放头需位于所选片段内部，并保留至少 0.05 秒片段");
      return;
    }
    commitClips(next, { forceHistory: true });
  }

  function handleUndo() {
    undo();
  }

  function handleRedo() {
    redo();
  }

  function handleToggleLoop() {
    setLoop((value) => !value);
  }

  function handleToggleMute() {
    setPreviewMuted((value) => !value);
  }

  const actionsRef = useRef({
    save: () => saveWorkflow(false),
    undo: handleUndo,
    redo: handleRedo,
    togglePlayback,
    seekBy: handleSeekBy,
    handleSeek,
    handleSplit,
    handleDuplicate,
    handleDelete,
    canEdit
  });
  actionsRef.current = {
    save: () => saveWorkflow(false),
    undo: handleUndo,
    redo: handleRedo,
    togglePlayback,
    seekBy: handleSeekBy,
    handleSeek,
    handleSplit,
    handleDuplicate,
    handleDelete,
    canEdit
  };

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        Boolean(target) &&
        (["INPUT", "TEXTAREA", "SELECT"].includes(target!.tagName) || Boolean(target!.isContentEditable));
      const actions = actionsRef.current;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void actions.save();
        return;
      }
      if (typing) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) actions.redo();
        else actions.undo();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "y") {
        event.preventDefault();
        actions.redo();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "b") {
        event.preventDefault();
        actions.handleSplit();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "d") {
        event.preventDefault();
        actions.handleDuplicate();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === " ") {
        event.preventDefault();
        actions.togglePlayback();
      } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        const delta = event.shiftKey ? 1 : 1 / fps;
        actions.seekBy(event.key === "ArrowLeft" ? -delta : delta);
      } else if (event.key === "Home") {
        event.preventDefault();
        actions.handleSeek(0);
      } else if (event.key === "End") {
        event.preventDefault();
        actions.handleSeek(totalDuration);
      } else if (event.key === "Delete" || event.key === "Backspace") {
        if (actions.canEdit && selectedClipId) {
          event.preventDefault();
          actions.handleDelete();
        }
      } else if (event.key === "Escape") {
        if (selectedClipId) setSelectedClipId(null);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
    // Actions are read through actionsRef; duration/fps/selection are refreshed
    // in the ref every render.
  }, [fps, selectedClipId, totalDuration]);

  // --- UI helpers -------------------------------------------------------------
  const saveIndicator = displayAutoSaveState(saveState, dirty);
  const isDirtyOrSaving = hasDirtyFlag(saveState, dirty);
  const canUndo = historyRef.current.length > 0;
  const canRedo = futureRef.current.length > 0;
  const canJumpPrevious = built.clips.length > 0 && playhead > 1e-6;
  const canJumpNext = built.clips.length > 0 && playhead < totalDuration - 1e-6;

  return (
    <div
      className="flex h-[100dvh] min-h-[640px] flex-col overflow-hidden bg-[#08090b] text-[var(--text)]"
      data-testid="workbench-root"
    >
      <audio
        ref={audioRef}
        src={musicAsset?.url || undefined}
        loop={audioSettings.musicLoop}
        preload="auto"
        className="hidden"
        data-workbench-music-audio="true"
      />

      {/* Top application bar */}
      <header className="z-40 flex h-[54px] shrink-0 items-center gap-2 border-b border-white/[0.07] bg-[#0b0c0f]/95 px-3 backdrop-blur-xl">
        <button
          type="button"
          onClick={() => void handleBack()}
          disabled={busyAction === "back"}
          title="保存并返回工作流"
          aria-label="返回工作流"
          data-testid="workbench-back"
          className="grid size-8 shrink-0 place-items-center rounded-lg text-[var(--muted)] transition hover:bg-white/[0.06] hover:text-white disabled:opacity-50"
        >
          {busyAction === "back" ? <LoaderCircle className="size-4 animate-spin" /> : <ArrowLeft className="size-4" />}
        </button>
        <div className="hidden sm:block">
          <Logo compact />
        </div>
        <span className="hidden h-5 w-px bg-white/[0.08] sm:block" aria-hidden="true" />
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-xl border border-[#ffb86b]/20 bg-[#ffb86b]/[0.1] text-[#ffb86b]">
            <Clapperboard className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-[8px] font-medium uppercase tracking-[0.14em] text-[var(--subtle)]">
              <span>剪辑工作台</span>
              <span className="text-[var(--subtle)]/50">/</span>
              <span className="truncate normal-case tracking-normal">{workflow.name}</span>
            </div>
            <input
              value={nodeName}
              onChange={(event) => handleNodeNameChange(event.target.value)}
              onBlur={(event) => {
                if (!event.target.value.trim() && canEdit) handleNodeNameChange(node.data.label || "视频剪辑");
              }}
              disabled={!canEdit}
              aria-label="剪辑节点名称"
              data-testid="workbench-node-name"
              className="mt-0.5 h-6 w-full max-w-[260px] rounded-md border border-transparent bg-transparent px-0 text-[13px] font-semibold text-[var(--text)] outline-none transition hover:border-white/[0.08] hover:px-1.5 focus:border-white/[0.14] focus:bg-black/25 focus:px-1.5 disabled:opacity-80"
            />
          </div>
        </div>
        <div className="hidden items-center gap-1.5 md:flex">
          <span className={cn("flex items-center gap-1 text-[9px]", saveIndicator.tone)} data-testid="workbench-save-state">
            {saveIndicator.icon}
            {saveIndicator.label}
          </span>
        </div>
        <span className="mx-0.5 hidden h-5 w-px bg-white/[0.08] md:block" aria-hidden="true" />
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={handleUndo}
            disabled={!canEdit || !canUndo}
            title="撤销（Ctrl/⌘+Z）"
            aria-label="撤销"
            data-testid="workbench-undo"
            className="grid size-8 place-items-center rounded-lg text-[var(--muted)] transition hover:bg-white/[0.06] hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
          >
            <Undo2 className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={!canEdit || !canRedo}
            title="重做（Ctrl/⌘+Shift+Z）"
            aria-label="重做"
            data-testid="workbench-redo"
            className="grid size-8 place-items-center rounded-lg text-[var(--muted)] transition hover:bg-white/[0.06] hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
          >
            <Redo2 className="size-3.5" />
          </button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void saveWorkflow(false)}
            disabled={!canEdit || saveState === "saving"}
            title="保存（Ctrl/⌘+S）"
            data-testid="workbench-save"
          >
            {saveState === "saving" ? <LoaderCircle className="size-3.5 animate-spin" /> : <Save className="size-3.5" />}
            <span className="hidden sm:inline">保存</span>
          </Button>
          <Button
            size="sm"
            onClick={() => void handleBack()}
            disabled={busyAction === "back"}
            title="保存并返回工作流"
            data-testid="workbench-done"
            className="min-w-[86px]"
          >
            {busyAction === "back" ? <LoaderCircle className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
            完成
          </Button>
        </div>
      </header>

      {saveState === "error" && saveError ? (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-red-400/20 bg-red-500/[0.08] px-4 py-1.5 text-[10px] text-red-200">
          <span className="flex min-w-0 items-center gap-2">
            <TriangleAlert className="size-3.5 shrink-0" />
            <span className="truncate">{saveError}</span>
          </span>
          <button
            type="button"
            onClick={() => void saveWorkflow(false)}
            className="shrink-0 rounded-md border border-red-300/25 px-2 py-0.5 text-[9px] text-red-100 transition hover:bg-red-400/[0.12]"
          >
            重试保存
          </button>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1">
        {/* Media bin */}
        <aside
          className="flex w-[196px] shrink-0 flex-col border-r border-white/[0.065] bg-[#0b0d10] lg:w-[228px]"
          aria-label="项目媒体"
          data-testid="workbench-media-bin"
        >
          <div className="flex shrink-0 items-center justify-between gap-2 px-3 pb-2 pt-3">
            <div className="flex items-center gap-2">
              <Film className="size-3.5 text-[#ffb86b]" />
              <span className="text-[11px] font-semibold">项目媒体</span>
            </div>
            <span className="rounded-full border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5 font-mono text-[8px] text-[var(--subtle)]" data-testid="workbench-media-count">
              {media.length}
            </span>
          </div>
          <div className="px-3 pb-2 text-[8px] leading-3.5 text-[var(--subtle)]">
            来自当前剪辑节点的视频连线 · 删除片段后仍保留在这里
          </div>
          <div className="scrollbar-thin min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-3">
            {media.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/[0.1] bg-white/[0.012] p-3 text-center">
                <Film className="mx-auto mb-2 size-4 text-[var(--subtle)]" />
                <div className="text-[10px] font-medium text-[var(--muted)]">还没有连接视频素材</div>
                <p className="mt-1 text-[9px] leading-4 text-[var(--subtle)]">
                  返回工作流，把「视频输入」或「视频生成」节点连接到剪辑节点的 Clips 端口。
                </p>
                <button
                  type="button"
                  onClick={() => void handleBack()}
                  className="mt-2 inline-flex h-7 items-center gap-1 rounded-lg border border-white/[0.1] px-2 text-[9px] text-[var(--muted)] transition hover:border-white/[0.2] hover:text-white"
                >
                  <ArrowLeft className="size-3" /> 返回工作流连接
                </button>
              </div>
            ) : (
              media.map((item) => {
                const used = usedCountBySource.get(item.sourceIndex) ?? 0;
                const sourceLabel =
                  NODE_DEFINITIONS[item.sourceNodeType as keyof typeof NODE_DEFINITIONS]?.label || "视频素材";
                const hasPreview = Boolean(item.previewUrl);
                return (
                  <div
                    key={item.key}
                    className="group overflow-hidden rounded-xl border border-white/[0.065] bg-[#111419] transition hover:border-white/[0.14]"
                    data-testid={`wb-media-card-${item.sourceIndex}`}
                  >
                    <button
                      type="button"
                      onClick={() => handleMediaClick(item)}
                      title={used ? "定位到使用此素材的片段" : canEdit ? "添加此素材到时间线" : "暂无片段"}
                      className="relative block aspect-video w-full overflow-hidden bg-black text-left outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]/60"
                    >
                      {item.thumbnailUrl ? (
                        <img
                          src={item.thumbnailUrl}
                          alt=""
                          draggable={false}
                          className="absolute inset-0 h-full w-full object-cover opacity-75 transition duration-300 group-hover:scale-[1.03] group-hover:opacity-90"
                        />
                      ) : (
                        <span className="absolute inset-0 grid place-items-center bg-[radial-gradient(circle_at_30%_25%,rgba(255,184,107,.14),rgba(10,12,15,.2)_55%,rgba(0,0,0,.85))]">
                          <Film className="size-6 text-white/20" />
                        </span>
                      )}
                      <span className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/20" />
                      <span className="absolute left-2 top-2 rounded bg-black/55 px-1.5 py-0.5 font-mono text-[8px] leading-none text-white/65 backdrop-blur-sm">
                        {String(item.sourceIndex + 1).padStart(2, "0")}
                      </span>
                      <span className={cn(
                        "absolute right-2 top-2 rounded border px-1.5 py-0.5 text-[7px] leading-none backdrop-blur-sm",
                        hasPreview
                          ? "border-[var(--accent)]/25 bg-black/55 text-[var(--accent)]/90"
                          : "border-white/[0.1] bg-black/55 text-white/55"
                      )}>
                        {hasPreview ? "可预览" : "运行后可预览"}
                      </span>
                      <span className="absolute bottom-1.5 right-2 rounded bg-black/65 px-1.5 py-0.5 font-mono text-[8px] leading-none text-white/80">
                        {formatWorkbenchClock(item.durationSeconds)}
                      </span>
                      {used > 0 ? (
                        <span className="absolute bottom-1.5 left-2 flex items-center gap-1 rounded bg-[#ffb86b]/85 px-1.5 py-0.5 text-[7px] font-semibold leading-none text-[#1a1207]">
                          已用 {used} 段
                        </span>
                      ) : null}
                    </button>
                    <div className="p-2">
                      <div className="truncate text-[10px] font-medium text-[var(--text)]" title={item.label}>
                        {item.label}
                      </div>
                      <div className="mt-0.5 truncate text-[8px] text-[var(--subtle)]">
                        {sourceLabel} · 源 {String(item.sourceIndex + 1).padStart(2, "0")}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleAddMedia(item)}
                        disabled={!canEdit}
                        data-testid={`wb-add-media-${item.sourceIndex}`}
                        className="mt-2 flex h-7 w-full items-center justify-center gap-1 rounded-lg border border-white/[0.09] bg-white/[0.035] text-[9px] font-medium text-[var(--muted-strong)] outline-none transition hover:border-[#ffb86b]/35 hover:bg-[#ffb86b]/[0.08] hover:text-[#ffcf9e] focus-visible:ring-1 focus-visible:ring-[var(--accent)]/50 disabled:cursor-not-allowed disabled:opacity-35"
                      >
                        <Plus className="size-3" />
                        {used > 0 ? "再添加一段" : "添加到时间线"}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
          <div className="shrink-0 border-t border-white/[0.055] px-3 py-2.5 text-[8px] leading-3.5 text-[var(--subtle)]">
            时间线编辑不会改动工作流连线。一个源可被拆分、复制或多次使用。
          </div>
        </aside>

        {/* Preview monitor + timeline */}
        <section className="flex min-w-0 flex-1 flex-col bg-[#060709]" aria-label="预览与时间线">
          <div className="relative min-h-0 flex-1 p-2.5 xl:p-3.5" data-testid="workbench-monitor">
            <div className="relative flex h-full min-h-[200px] w-full items-center justify-center overflow-hidden rounded-2xl border border-white/[0.085] bg-black shadow-[0_24px_80px_rgba(0,0,0,.45)]">
              {activePreviewKind === "video"
                ? built.clips.map((clip) => {
                    if (!clip.previewUrl || previewErrors[clip.key]) return null;
                    const isActive = clip.key === activeKey;
                    return (
                      <video
                        key={clip.key}
                        ref={(element) => {
                          videoRefs.current[clip.key] = element;
                        }}
                        src={clip.previewUrl}
                        poster={clip.thumbnailUrl ?? undefined}
                        preload="metadata"
                        playsInline
                        muted={previewMuted || clip.normalized.muted || audioSettings.audioMode === "none"}
                        aria-hidden={!isActive}
                        onError={() => {
                          setPreviewErrors((current) => ({ ...current, [clip.key]: true }));
                        }}
                        onLoadedMetadata={() => {
                          if (clip.key === activeKey) syncPreview(playheadRef.current, playing);
                        }}
                        className={cn(
                          "absolute inset-0 h-full w-full object-contain transition-opacity duration-150",
                          isActive ? "z-10 opacity-100" : "pointer-events-none opacity-0"
                        )}
                        data-testid={isActive ? "workbench-video" : undefined}
                      />
                    );
                  })
                : null}

              {activePreviewKind === "poster" && activeClip ? (
                <div className="absolute inset-0 z-10 flex items-center justify-center bg-black">
                  {activeThumbnail ? (
                    <img
                      src={activeThumbnail}
                      alt=""
                      draggable={false}
                      className="h-full w-full object-contain opacity-65"
                    />
                  ) : null}
                  <div className="absolute inset-x-0 bottom-16 mx-auto w-fit max-w-[80%] rounded-full border border-amber-300/20 bg-black/70 px-3 py-1.5 text-center text-[9px] text-amber-100/80 backdrop-blur-sm">
                    该素材暂无浏览器可播放地址 · 当前显示缩略图；仍可正常剪辑并导出
                  </div>
                </div>
              ) : null}

              {activePreviewKind === "empty" ? (
                <div className="relative z-10 flex max-w-[340px] flex-col items-center px-6 text-center">
                  <div className="grid size-12 place-items-center rounded-2xl border border-white/[0.08] bg-white/[0.025] text-[var(--subtle)]">
                    {activePreviewError ? <TriangleAlert className="size-5 text-amber-300/80" /> : <Clapperboard className="size-5" />}
                  </div>
                  <div className="mt-3 text-[12px] font-medium text-[var(--muted-strong)]">
                    {!activeClip
                      ? totalDuration > 0
                        ? "点击播放查看当前剪辑"
                        : "时间线为空"
                      : activePreviewError
                        ? "浏览器无法播放此视频源"
                        : "正在等待素材画面"}
                  </div>
                  <p className="mt-1.5 text-[10px] leading-4 text-[var(--subtle)]">
                    {!activeClip
                      ? media.length > 0
                        ? "从左侧项目媒体添加片段，或在时间线上点击片段开始编辑。"
                        : "返回工作流，把视频输入或视频生成节点连接到这个剪辑节点。"
                      : activePreviewError
                        ? "不影响时间线剪切与导出；工作流运行时由 ffmpeg 读取源文件。"
                        : "上游生成节点尚未运行，或该素材没有视频源。仍可先完成时间线剪辑。"}
                  </p>
                  {!activeClip && media.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => void handleBack()}
                      className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.12] px-2.5 text-[10px] text-[var(--muted)] transition hover:border-white/[0.22] hover:text-white"
                    >
                      <ArrowLeft className="size-3" /> 返回工作流连接素材
                    </button>
                  ) : null}
                </div>
              ) : null}

              {/* Monitor overlays */}
              <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-2 bg-gradient-to-b from-black/75 via-black/20 to-transparent px-3.5 pb-10 pt-3">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.1] bg-black/50 px-2 py-1 text-[8px] font-semibold uppercase tracking-[0.12em] text-white/80 backdrop-blur">
                    <span className="size-1.5 rounded-full bg-[var(--accent)]" />
                    Program
                  </span>
                  <span className="rounded-md bg-black/45 px-2 py-1 font-mono text-[8px] tabular-nums text-white/60 backdrop-blur">
                    {width}×{height} · {fps} fps
                  </span>
                  {transitionValue !== "cut" && built.clips.length > 1 ? (
                    <span className="rounded-md border border-[var(--accent)]/20 bg-black/50 px-2 py-1 text-[8px] text-[var(--accent)]/90 backdrop-blur">
                      转场 {transitionLabel} · {transitionDuration}s
                    </span>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="rounded-md border border-white/[0.1] bg-black/50 px-2 py-1 text-[8px] text-white/60 backdrop-blur">
                    {activePreviewKind === "video"
                      ? "实时预览"
                      : activePreviewKind === "poster"
                        ? "缩略图预览"
                        : "无实时预览"}
                  </span>
                </div>
              </div>

              <div className="absolute inset-x-0 bottom-0 z-20 flex flex-col gap-2 bg-gradient-to-t from-black/95 via-black/55 to-transparent px-3.5 pb-2.5 pt-16">
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => jumpClip(-1)}
                    disabled={!canJumpPrevious}
                    title="上一片段 / 回到片段开头"
                    aria-label="上一片段"
                    className="grid size-7 place-items-center rounded-lg border border-white/[0.1] bg-white/[0.045] text-white/70 backdrop-blur transition hover:bg-white/[0.12] hover:text-white disabled:opacity-30"
                  >
                    <SkipBack className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSeekBy(-1)}
                    disabled={totalDuration <= 0}
                    title="后退 1 秒（← / → 逐帧）"
                    aria-label="后退 1 秒"
                    className="grid size-7 place-items-center rounded-lg border border-white/[0.1] bg-white/[0.045] text-white/70 backdrop-blur transition hover:bg-white/[0.12] hover:text-white disabled:opacity-30"
                  >
                    <ChevronLeft className="size-4" />
                  </button>
                  <button
                    type="button"
                    onClick={togglePlayback}
                    disabled={totalDuration <= 0}
                    title={playing ? "暂停（空格）" : "播放（空格）"}
                    aria-label={playing ? "暂停预览" : "播放预览"}
                    aria-pressed={playing}
                    data-testid="workbench-play"
                    className="mx-1 grid size-10 place-items-center rounded-full bg-[var(--accent)] text-[#101304] shadow-[0_0_0_1px_rgba(198,255,74,.24),0_8px_26px_rgba(150,210,40,.24)] transition hover:brightness-110 active:scale-95 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    {playing ? <Pause className="size-4" /> : <Play className="size-4 translate-x-[1px]" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSeekBy(1)}
                    disabled={totalDuration <= 0}
                    title="前进 1 秒（← / → 逐帧）"
                    aria-label="前进 1 秒"
                    className="grid size-7 place-items-center rounded-lg border border-white/[0.1] bg-white/[0.045] text-white/70 backdrop-blur transition hover:bg-white/[0.12] hover:text-white disabled:opacity-30"
                  >
                    <ChevronRight className="size-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => jumpClip(1)}
                    disabled={!canJumpNext}
                    title="下一片段 / 跳到片尾"
                    aria-label="下一片段"
                    className="grid size-7 place-items-center rounded-lg border border-white/[0.1] bg-white/[0.045] text-white/70 backdrop-blur transition hover:bg-white/[0.12] hover:text-white disabled:opacity-30"
                  >
                    <SkipForward className="size-3.5" />
                  </button>

                  <span className="mx-1.5 h-5 w-px bg-white/10" aria-hidden="true" />
                  <button
                    type="button"
                    onClick={handleToggleLoop}
                    aria-label={loop ? "关闭循环播放" : "循环播放"}
                    aria-pressed={loop}
                    title={loop ? "循环播放：开" : "循环播放：关"}
                    className={cn(
                      "grid size-7 place-items-center rounded-lg border backdrop-blur transition",
                      loop
                        ? "border-[var(--accent)]/40 bg-[var(--accent)]/[0.12] text-[var(--accent)]"
                        : "border-white/[0.1] bg-white/[0.045] text-white/60 hover:bg-white/[0.12] hover:text-white"
                    )}
                  >
                    <Repeat2 className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleMute}
                    aria-label={previewMuted ? "取消预览静音" : "预览静音"}
                    aria-pressed={previewMuted}
                    title={previewMuted ? "预览已静音" : "预览静音"}
                    className={cn(
                      "grid size-7 place-items-center rounded-lg border backdrop-blur transition",
                      previewMuted
                        ? "border-amber-300/35 bg-amber-300/[0.12] text-amber-200"
                        : "border-white/[0.1] bg-white/[0.045] text-white/60 hover:bg-white/[0.12] hover:text-white"
                    )}
                  >
                    {previewMuted ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
                  </button>
                </div>
                <div className="flex items-center justify-between gap-3 text-[9px] text-white/55">
                  <span className="min-w-0 flex-1 truncate">
                    {activeClip ? `片段 ${String(activeIndex + 1).padStart(2, "0")} · ${activeClipLabel}` : "无活动片段"}
                  </span>
                  <span
                    className="shrink-0 font-mono text-[11px] tabular-nums tracking-[0.03em] text-white/90"
                    data-testid="workbench-timecode"
                  >
                    {formatWorkbenchTimecode(playhead, fps)}
                    <span className="mx-1 text-white/35">/</span>
                    <span className="text-white/55">{formatWorkbenchTimecode(totalDuration, fps)}</span>
                  </span>
                  <span className="hidden min-w-0 flex-1 truncate text-right text-[8px] text-white/40 sm:block">
                    预览为浏览器时间线近似；转场、响度与编码以运行导出为准
                  </span>
                </div>
              </div>
            </div>
          </div>

          <VideoEditTimeline
            built={built}
            fps={fps}
            playhead={playhead}
            playing={playing}
            selectedKey={selectedClipId}
            transitionLabel={transitionValue !== "cut" ? transitionLabel : ""}
            transitionDuration={transitionDuration}
            audioMode={audioSettings.audioMode}
            music={
              musicAsset
                ? {
                    name: musicAsset.name,
                    durationSeconds: Number(musicAsset.durationSeconds) || null,
                    loop: audioSettings.musicLoop
                  }
                : null
            }
            editable={canEdit}
            canSplit={canSplitAtPlayhead}
            onChangeClip={handleChangeClip}
            onSelectClip={handleSelectClip}
            onMoveClip={handleMoveClip}
            onSeek={handleSeek}
            onSplit={handleSplit}
            onDuplicate={handleDuplicate}
            onDelete={handleDelete}
            onOpenAudio={() => setActiveTab("audio")}
          />
        </section>

        {/* Inspector */}
        <aside
          className="flex w-[276px] shrink-0 flex-col border-l border-white/[0.065] bg-[#0b0d10] lg:w-[304px]"
          aria-label="剪辑属性与导出设置"
          data-testid="workbench-inspector"
        >
          <div className="flex shrink-0 items-center gap-0.5 border-b border-white/[0.06] px-2 pt-2" role="tablist" aria-label="属性面板">
            {PANEL_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.id)}
                  data-testid={`wb-tab-${tab.id}`}
                  className={cn(
                    "relative flex h-9 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-t-lg px-1 text-[10px] font-medium outline-none transition focus-visible:ring-1 focus-visible:ring-[var(--accent)]/50",
                    active
                      ? "text-[var(--text)]"
                      : "text-[var(--subtle)] hover:bg-white/[0.025] hover:text-[var(--muted-strong)]"
                  )}
                >
                  <Icon className={cn("size-3", active && "text-[#ffb86b]")} />
                  {tab.label}
                  {active ? <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-[#ffb86b]" /> : null}
                </button>
              );
            })}
          </div>
          <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto p-3.5">
            {!canEdit ? (
              <Callout tone="amber">当前为只读访问：可以浏览、播放和查看设置，修改需由有编辑权限的成员在工作流中打开。</Callout>
            ) : null}

            {activeTab === "clip" ? (
              <div className="space-y-3.5">
                {selectedClip && selectedBuiltClip ? (
                  <>
                    <div className="flex items-start gap-2">
                      <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-[#ffb86b]/[0.1] font-mono text-[10px] font-semibold text-[#ffb86b]">
                        {String(selectedIndex + 1).padStart(2, "0")}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div
                          className="truncate text-[12px] font-semibold text-[var(--text)]"
                          title={selectedBuiltClip.label || selectedSource?.label || `片段 ${selectedIndex + 1}`}
                        >
                          {selectedBuiltClip.label || selectedSource?.label || `片段 ${selectedIndex + 1}`}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[8px] text-[var(--subtle)]">
                          <span>源 {String(selectedClip.sourceIndex + 1).padStart(2, "0")}</span>
                          <span>·</span>
                          <span>时间线 {(selectedBuiltClip.start).toFixed(2)}–{(selectedBuiltClip.end).toFixed(2)}s</span>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      <SmallButton
                        onClick={handleSplit}
                        disabled={!canEdit || !canSplitAtPlayhead}
                        title="在播放头处分割当前片段（Ctrl/⌘+B）"
                        testId="clip-split"
                      >
                        <Scissors className="size-3" /> 分割
                      </SmallButton>
                      <SmallButton
                        onClick={handleDuplicate}
                        disabled={!canEdit}
                        title="复制当前片段（Ctrl/⌘+D）"
                        testId="clip-duplicate"
                      >
                        <Copy className="size-3" /> 复制
                      </SmallButton>
                      <SmallButton
                        onClick={handleDelete}
                        disabled={!canEdit}
                        title="删除当前片段（Delete）"
                        testId="clip-delete"
                        danger
                      >
                        <Trash2 className="size-3" /> 删除
                      </SmallButton>
                    </div>

                    <PanelField
                      label="修剪入点 / 出点"
                      hint={`源 ${formatWorkbenchClock(selectedBuiltClip.normalized.sourceDuration)}`}
                    >
                      <div className="grid grid-cols-2 gap-2">
                        <NumericField
                          key={`${selectedClip.id}-trim-start`}
                          label="入点（秒）"
                          value={selectedBuiltClip.normalized.trimStart}
                          min={0}
                          max={Math.max(0, selectedBuiltClip.normalized.trimEnd - TIMELINE_MIN_CLIP_DURATION)}
                          disabled={!canEdit}
                          onCommit={(value) => handleChangeClip(selectedClip.id, { trimStart: value })}
                          onClear={() => handleChangeClip(selectedClip.id, { trimStart: 0 })}
                        />
                        <NumericField
                          key={`${selectedClip.id}-trim-end`}
                          label="出点（秒）"
                          value={selectedBuiltClip.normalized.trimEnd}
                          min={selectedBuiltClip.normalized.trimStart + TIMELINE_MIN_CLIP_DURATION}
                          max={selectedBuiltClip.normalized.sourceDuration}
                          disabled={!canEdit}
                          onCommit={(value) => handleChangeClip(selectedClip.id, { trimEnd: value })}
                          onClear={() =>
                            handleChangeClip(selectedClip.id, {
                              trimEnd: selectedBuiltClip.normalized.sourceDuration
                            })
                          }
                        />
                      </div>
                      <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                        <SmallButton
                          onClick={() => handleTrimAtPlayhead("start")}
                          disabled={!canEdit || !selectedInsidePlayhead || !canEdit}
                          title="把当前播放头位置设为该片段的入点"
                          testId="clip-set-in"
                        >
                          播放头设为入点
                        </SmallButton>
                        <SmallButton
                          onClick={() => handleTrimAtPlayhead("end")}
                          disabled={!canEdit || !selectedInsidePlayhead}
                          title="把当前播放头位置设为该片段的出点"
                          testId="clip-set-out"
                        >
                          播放头设为出点
                        </SmallButton>
                      </div>
                      <div className="mt-1.5 flex items-center justify-between text-[8px] text-[var(--subtle)]">
                        <span>
                          成片 {selectedBuiltClip.normalized.duration.toFixed(2)}s · 源{" "}
                          {selectedBuiltClip.normalized.trimStart.toFixed(2)}–{selectedBuiltClip.normalized.trimEnd.toFixed(2)}s
                        </span>
                        <button
                          type="button"
                          onClick={handleResetClip}
                          disabled={!canEdit}
                          title="恢复完整源长度、1× 速度与原音量"
                          className="inline-flex shrink-0 items-center gap-1 text-[8px] text-[var(--subtle)] transition hover:text-white disabled:opacity-35"
                        >
                          <RotateCcw className="size-2.5" /> 重置
                        </button>
                      </div>
                    </PanelField>

                    <PanelField label="播放速度" hint={`${Number(selectedBuiltClip.normalized.speed.toFixed(2))}×`}>
                      <input
                        type="range"
                        min={TIMELINE_MIN_SPEED}
                        max={TIMELINE_MAX_SPEED}
                        step={0.05}
                        value={selectedBuiltClip.normalized.speed}
                        disabled={!canEdit}
                        aria-label="播放速度"
                        onChange={(event) =>
                          handleChangeClip(selectedClip.id, { speed: Number(event.target.value) })
                        }
                        className="h-5 w-full accent-[var(--accent)] disabled:opacity-45"
                      />
                      <div className="mt-1 grid grid-cols-5 gap-1">
                        {SPEED_PRESETS.map((speed) => (
                          <button
                            key={speed}
                            type="button"
                            disabled={!canEdit}
                            onClick={() => handleChangeClip(selectedClip.id, { speed })}
                            className={cn(
                              "h-6 rounded-md border text-[9px] font-mono outline-none transition focus-visible:ring-1 focus-visible:ring-[var(--accent)]/50 disabled:cursor-not-allowed disabled:opacity-35",
                              Math.abs(selectedBuiltClip.normalized.speed - speed) < 0.001
                                ? "border-[var(--accent)]/45 bg-[var(--accent)]/[0.1] text-[var(--accent)]"
                                : "border-white/[0.08] bg-white/[0.025] text-[var(--muted)] hover:border-white/[0.18] hover:text-white"
                            )}
                          >
                            {speed}×
                          </button>
                        ))}
                        <span className="grid h-6 place-items-center rounded-md border border-transparent font-mono text-[9px] text-[var(--subtle)]">
                          {selectedBuiltClip.normalized.speed.toFixed(2)}×
                        </span>
                      </div>
                      <div className="mt-1 text-[8px] leading-3.5 text-[var(--subtle)]">
                        变速会同步影响画面与片段原声（0.25×–4×）。
                      </div>
                    </PanelField>

                    <PanelField label="片段音量" hint={`${Number(selectedBuiltClip.normalized.volume.toFixed(2))}×`}>
                      <div className="grid grid-cols-[1fr_78px] items-center gap-2">
                        <input
                          type="range"
                          min={0}
                          max={2}
                          step={0.05}
                          value={Math.min(2, selectedBuiltClip.normalized.volume)}
                          disabled={!canEdit || selectedBuiltClip.normalized.muted}
                          aria-label="片段音量"
                          onChange={(event) =>
                            handleChangeClip(selectedClip.id, { volume: Number(event.target.value) })
                          }
                          className="h-5 w-full accent-[var(--accent)] disabled:opacity-35"
                        />
                        <NumericField
                          key={`${selectedClip.id}-volume`}
                          label="音量 ×"
                          value={selectedBuiltClip.normalized.volume}
                          min={0}
                          max={TIMELINE_MAX_VOLUME}
                          disabled={!canEdit}
                          onCommit={(value) => handleChangeClip(selectedClip.id, { volume: value })}
                          onClear={() => handleChangeClip(selectedClip.id, { volume: 0 })}
                        />
                      </div>
                      <div className="mt-1.5">
                        <CheckRow
                          checked={selectedBuiltClip.normalized.muted}
                          disabled={!canEdit}
                          onChange={(checked) => handleChangeClip(selectedClip.id, { muted: checked })}
                          label={
                            <>
                              静音本段
                              {selectedBuiltClip.normalized.muted ? (
                                <span className="text-amber-300/80">（导出时忽略片段原声）</span>
                              ) : null}
                            </>
                          }
                        />
                      </div>
                    </PanelField>

                    <Callout tone="amber">
                      拖动时间线片段左右边缘可连续修剪；方向键 ±0.05s（Shift ±0.5s）。播放头在片段内时，可一键把播放头设为入点或出点。
                    </Callout>
                  </>
                ) : (
                  <div className="rounded-xl border border-dashed border-white/[0.1] bg-white/[0.012] px-4 py-7 text-center">
                    <Scissors className="mx-auto mb-2 size-4 text-[var(--subtle)]" />
                    <div className="text-[11px] font-medium text-[var(--muted)]">选择一个时间线片段</div>
                    <p className="mt-1.5 text-[9px] leading-4 text-[var(--subtle)]">
                      点击时间线上的片段，调整入点/出点、速度、音量与静音；播放头位于片段内部时可分割或把播放头设为入点/出点。
                    </p>
                  </div>
                )}
              </div>
            ) : null}

            {activeTab === "sequence" ? (
              <div className="space-y-3.5">
                <div>
                  <div className="mb-1.5 text-[10px] font-medium text-[var(--muted)]">画幅预设</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {SIZE_PRESETS.map((preset) => {
                      const active = width === preset.width && height === preset.height;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          disabled={!canEdit}
                          onClick={() => patchConfig({ width: preset.width, height: preset.height })}
                          className={cn(
                            "h-8 rounded-lg border px-2 text-left text-[9px] font-medium outline-none transition focus-visible:ring-1 focus-visible:ring-[var(--accent)]/50 disabled:cursor-not-allowed disabled:opacity-35",
                            active
                              ? "border-[var(--accent)]/40 bg-[var(--accent)]/[0.08] text-[var(--accent)]"
                              : "border-white/[0.08] bg-white/[0.025] text-[var(--muted)] hover:border-white/[0.18] hover:text-white"
                          )}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <NumericField
                    label="画布宽度"
                    value={width}
                    min={128}
                    max={4096}
                    disabled={!canEdit}
                    onCommit={(value) => patchConfig({ width: Math.round(clampNumber(value, 128, 4096)) })}
                  />
                  <NumericField
                    label="画布高度"
                    value={height}
                    min={128}
                    max={4096}
                    disabled={!canEdit}
                    onCommit={(value) => patchConfig({ height: Math.round(clampNumber(value, 128, 4096)) })}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <PanelField label="帧率">
                    <Select
                      value={fps}
                      disabled={!canEdit}
                      aria-label="帧率"
                      className={DENSE_SELECT}
                      onChange={(event) => patchConfig({ fps: Number(event.target.value) })}
                    >
                      {[12, 24, 25, 30, 50, 60].map((value) => (
                        <option key={value} value={value}>
                          {value} fps
                        </option>
                      ))}
                    </Select>
                  </PanelField>
                  <PanelField label="适配方式">
                    <Select
                      value={String(config.fit || "contain")}
                      disabled={!canEdit}
                      aria-label="适配方式"
                      className={DENSE_SELECT}
                      onChange={(event) => patchConfig({ fit: event.target.value })}
                    >
                      <option value="contain">完整显示 + 补边</option>
                      <option value="blur">完整显示 + 柔化背景</option>
                      <option value="cover">铺满 + 裁切</option>
                      <option value="stretch">拉伸铺满</option>
                    </Select>
                  </PanelField>
                </div>
                <FinishingFields config={config} onChange={patchConfig} disabled={!canEdit} />
                <PanelField label="画布背景色" hint={String(config.background || "#000000")}>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      aria-label="画布背景色"
                      value={/^#[0-9a-fA-F]{6}$/.test(String(config.background || "")) ? String(config.background) : "#000000"}
                      disabled={!canEdit}
                      onChange={(event) => patchConfig({ background: event.target.value })}
                      className="h-8 w-9 shrink-0 cursor-pointer rounded-lg border border-white/[0.1] bg-transparent p-0.5 disabled:cursor-not-allowed disabled:opacity-45"
                    />
                    <Input
                      value={String(config.background || "#000000")}
                      disabled={!canEdit}
                      aria-label="画布背景色十六进制值"
                      className={DENSE_INPUT}
                      onChange={(event) => patchConfig({ background: event.target.value })}
                      placeholder="#000000"
                    />
                  </div>
                </PanelField>

                <div className="rounded-xl border border-white/[0.06] bg-white/[0.018] p-2.5">
                  <div className="mb-2 flex items-center gap-2 text-[10px] font-medium text-[var(--muted-strong)]">
                    <Scissors className="size-3 text-[#ffb86b]" /> 全局转场
                  </div>
                  <PanelField label="转场类型">
                    <Select
                      value={transitionValue}
                      disabled={!canEdit}
                      aria-label="转场类型"
                      className={DENSE_SELECT}
                      onChange={(event) => patchConfig({ transition: event.target.value })}
                    >
                      {XFADE_OPTIONS.map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </Select>
                  </PanelField>
                  <NumericField
                    label="转场时长（秒）"
                    value={transitionDuration}
                    min={0.05}
                    max={3}
                    disabled={!canEdit}
                    onCommit={(value) => patchConfig({ transitionDuration: clampNumber(value, 0.05, 3) })}
                    className="mt-2"
                  />
                  <div className="mt-2 text-[8px] leading-3.5 text-[var(--subtle)]">
                    当前 {built.clips.length} 段；转场作用于相邻片段之间。选择「硬切」不产生重叠，时间线总长 {formatWorkbenchClock(totalDuration)}；含转场重叠预计成片约 {formatWorkbenchClock(estimatedExportDuration)}。
                  </div>
                </div>
                <Callout>
                  画布/帧率/编码在运行工作流时生效。左下方时间线预览按片段修剪、速度实时显示成片时长，不叠加转场重叠。
                </Callout>
              </div>
            ) : null}

            {activeTab === "audio" ? (
              <div className="space-y-3.5">
                <PanelField label="片段原声处理" hint="来自各片段音轨">
                  <Select
                    value={audioSettings.audioMode}
                    disabled={!canEdit}
                    aria-label="片段原声处理"
                    className={DENSE_SELECT}
                    onChange={(event) => patchConfig({ audioMode: event.target.value })}
                  >
                    {AUDIO_MODE_OPTIONS.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                </PanelField>
                <PanelField label="片段原声总音量" hint={`${audioSettings.audioVolume}×`}>
                  <div className="grid grid-cols-[1fr_86px] items-center gap-2">
                    <input
                      type="range"
                      min={0}
                      max={2}
                      step={0.05}
                      value={Math.min(2, audioSettings.audioVolume)}
                      disabled={!canEdit}
                      aria-label="片段原声总音量"
                      onChange={(event) => patchConfig({ audioVolume: Number(event.target.value) })}
                      className="h-5 w-full accent-[var(--accent)] disabled:opacity-45"
                    />
                    <NumericField
                      label="总音量 ×"
                      value={audioSettings.audioVolume}
                      min={0}
                      max={4}
                      disabled={!canEdit}
                      onCommit={(value) => patchConfig({ audioVolume: clampNumber(value, 0, 4) })}
                      onClear={() => patchConfig({ audioVolume: 0 })}
                    />
                  </div>
                </PanelField>
                <CheckRow
                  label="响度标准化（-16 LUFS，导出时生效）"
                  checked={config.normalizeAudio !== false}
                  disabled={!canEdit}
                  onChange={(checked) => patchConfig({ normalizeAudio: checked })}
                />

                <div className="rounded-xl border border-white/[0.06] bg-white/[0.018] p-2.5">
                  <div className="mb-2 flex items-center gap-2 text-[10px] font-medium text-[var(--muted-strong)]">
                    <Music2 className="size-3 text-violet-300" /> 背景音乐
                  </div>
                  <PanelField label="音乐资产" hint={musicAsset ? musicAsset.name : "未选择"}>
                    <Select
                      value={musicAsset ? musicAsset.id : ""}
                      disabled={!canEdit}
                      aria-label="背景音乐资产"
                      className={DENSE_SELECT}
                      data-testid="wb-music-select"
                      onChange={(event) => patchConfig({ musicAssetId: event.target.value })}
                    >
                      <option value="">不使用背景音乐</option>
                      {audioAssets.map((asset) => (
                        <option key={asset.id} value={asset.id}>
                          {asset.name}
                        </option>
                      ))}
                    </Select>
                  </PanelField>
                  {audioAssets.length === 0 ? (
                    <div className="mt-2 text-[8px] leading-3.5 text-[var(--subtle)]">
                      资产库暂无音频资产。可在资产库上传音频，或连接音频输入节点后在当前位置选择。
                    </div>
                  ) : (
                    <div className="mt-1 text-[8px] leading-3.5 text-[var(--subtle)]">
                      可直接选择资产库中的音频；若工作流还连接了音频输入，则优先使用连线音频。
                    </div>
                  )}
                  <div className="mt-2.5 grid grid-cols-2 gap-2">
                    <NumericField
                      label="音乐音量 ×"
                      value={audioSettings.musicVolume}
                      min={0}
                      max={4}
                      disabled={!canEdit || !musicAsset}
                      onCommit={(value) => patchConfig({ musicVolume: clampNumber(value, 0, 4) })}
                      onClear={() => patchConfig({ musicVolume: 0 })}
                    />
                    <PanelField label="循环方式">
                      <Select
                        value={audioSettings.musicLoop ? "true" : "false"}
                        disabled={!canEdit || !musicAsset}
                        aria-label="音乐循环方式"
                        className={DENSE_SELECT}
                        onChange={(event) => patchConfig({ musicLoop: event.target.value === "true" })}
                      >
                        <option value="true">循环到片尾</option>
                        <option value="false">只播放一次</option>
                      </Select>
                    </PanelField>
                    <NumericField
                      label="音频淡入（秒）"
                      value={Number(config.fadeIn) || 0}
                      min={0}
                      max={60}
                      disabled={!canEdit}
                      onCommit={(value) => patchConfig({ fadeIn: clampNumber(value, 0, 60) })}
                      onClear={() => patchConfig({ fadeIn: 0 })}
                    />
                    <NumericField
                      label="音频淡出（秒）"
                      value={Number(config.fadeOut) || 0}
                      min={0}
                      max={60}
                      disabled={!canEdit}
                      onCommit={(value) => patchConfig({ fadeOut: clampNumber(value, 0, 60) })}
                      onClear={() => patchConfig({ fadeOut: 0 })}
                    />
                  </div>
                </div>
                <Callout>
                  浏览器预览会播放片段原声与所选背景音乐，但不模拟响度标准化、淡入淡出与音频混合；最终音频以 ffmpeg 运行导出为准。
                </Callout>
              </div>
            ) : null}

            {activeTab === "export" ? (
              <div className="space-y-3.5">
                <Callout tone="green">
                  剪辑工作台负责时间线与导出配置，不启动浏览器内转码。保存并返回工作流后点击「运行」，由 ffmpeg 生成最终成片并登记到资产库。
                </Callout>
                <div className="grid grid-cols-2 gap-2 rounded-xl border border-white/[0.06] bg-white/[0.018] p-2.5 text-[9px]">
                  <div>
                    <div className="text-[var(--subtle)]">成片画布</div>
                    <div className="mt-1 font-mono text-[11px] text-[var(--muted-strong)]">
                      {width} × {height}
                    </div>
                  </div>
                  <div>
                    <div className="text-[var(--subtle)]">帧率 / 预计成片</div>
                    <div className="mt-1 font-mono text-[11px] text-[var(--muted-strong)]">
                      {fps} fps · {formatWorkbenchClock(estimatedExportDuration)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[var(--subtle)]">视频片段</div>
                    <div className="mt-1 font-mono text-[11px] text-[var(--muted-strong)]">{built.clips.length} 段</div>
                  </div>
                  <div>
                    <div className="text-[var(--subtle)]">转场</div>
                    <div className="mt-1 font-mono text-[11px] text-[var(--muted-strong)]">
                      {transitionValue === "cut" ? "硬切" : `${transitionLabel} ${transitionDuration}s`}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <PanelField label="视频编码">
                    <Select
                      value={String(config.videoCodec || "libx264")}
                      disabled={!canEdit}
                      aria-label="视频编码"
                      className={DENSE_SELECT}
                      onChange={(event) => patchConfig({ videoCodec: event.target.value })}
                    >
                      <option value="libx264">H.264 / libx264</option>
                      <option value="libx265">H.265 / libx265</option>
                    </Select>
                  </PanelField>
                  <PanelField label="编码预设">
                    <Select
                      value={String(config.preset || "medium")}
                      disabled={!canEdit}
                      aria-label="编码预设"
                      className={DENSE_SELECT}
                      onChange={(event) => patchConfig({ preset: event.target.value })}
                    >
                      {["ultrafast", "fast", "medium", "slow", "veryslow"].map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </Select>
                  </PanelField>
                  <NumericField
                    label="CRF 质量（0–51）"
                    value={Number(config.crf) || 18}
                    min={0}
                    max={51}
                    disabled={!canEdit}
                    onCommit={(value) => patchConfig({ crf: Math.round(clampNumber(value, 0, 51)) })}
                  />
                  <PanelField label="像素格式">
                    <Select
                      value={String(config.pixelFormat || "yuv420p")}
                      disabled={!canEdit}
                      aria-label="像素格式"
                      className={DENSE_SELECT}
                      onChange={(event) => patchConfig({ pixelFormat: event.target.value })}
                    >
                      <option value="yuv420p">yuv420p</option>
                      <option value="yuv422p">yuv422p</option>
                      <option value="yuv444p">yuv444p</option>
                    </Select>
                  </PanelField>
                  <PanelField label="音频编码">
                    <Select
                      value={String(config.audioCodec || "aac")}
                      disabled={!canEdit}
                      aria-label="音频编码"
                      className={DENSE_SELECT}
                      onChange={(event) => patchConfig({ audioCodec: event.target.value })}
                    >
                      <option value="aac">AAC</option>
                      <option value="libmp3lame">MP3</option>
                    </Select>
                  </PanelField>
                  <PanelField label="音频码率">
                    <Select
                      value={String(config.audioBitrate || "192k")}
                      disabled={!canEdit}
                      aria-label="音频码率"
                      className={DENSE_SELECT}
                      onChange={(event) => patchConfig({ audioBitrate: event.target.value })}
                    >
                      {["96k", "128k", "192k", "256k", "320k"].map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </Select>
                  </PanelField>
                  <PanelField label="采样率">
                    <Select
                      value={Number(config.sampleRate) || 48000}
                      disabled={!canEdit}
                      aria-label="采样率"
                      className={DENSE_SELECT}
                      onChange={(event) => patchConfig({ sampleRate: Number(event.target.value) })}
                    >
                      {[44100, 48000, 96000].map((value) => (
                        <option key={value} value={value}>
                          {value} Hz
                        </option>
                      ))}
                    </Select>
                  </PanelField>
                  <PanelField label="声道">
                    <Select
                      value={Number(config.channels) || 2}
                      disabled={!canEdit}
                      aria-label="声道"
                      className={DENSE_SELECT}
                      onChange={(event) => patchConfig({ channels: Number(event.target.value) })}
                    >
                      <option value={1}>单声道</option>
                      <option value={2}>立体声</option>
                    </Select>
                  </PanelField>
                </div>
                <CheckRow
                  label="Web Faststart（便于在线播放）"
                  checked={config.faststart !== false}
                  disabled={!canEdit}
                  onChange={(checked) => patchConfig({ faststart: checked })}
                />
                <Button
                  className="w-full"
                  size="sm"
                  onClick={() => void handleBack()}
                  disabled={busyAction === "back"}
                  data-testid="export-save-return"
                >
                  {busyAction === "back" ? <LoaderCircle className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
                  保存并返回工作流去导出
                </Button>
                <div className="text-center text-[8px] leading-3.5 text-[var(--subtle)]">
                  预计成片已按当前全局转场扣除相邻片段重叠；实际时长与画面以运行导出为准。也可在返回工作流后点击右上角「运行」。
                </div>
              </div>
            ) : null}
          </div>

          {/* Compact status footer */}
          <div className="flex shrink-0 items-center justify-between border-t border-white/[0.055] px-3 py-2 text-[8px] text-[var(--subtle)]">
            <span className="truncate">
              {canEdit ? "自动保存已开启 · 关闭前会提示未保存" : "只读模式"}
            </span>
            <span className="shrink-0 font-mono tabular-nums">
              {built.clips.length} 段 · {formatTimelineTime(totalDuration)}
            </span>
          </div>
        </aside>
      </div>

      {/* Hidden helper to keep browser find-in-page from landing on stale states */}
      <div className="sr-only" aria-live="polite">
        {playing ? "正在播放剪辑预览" : isDirtyOrSaving ? "剪辑有未保存更改" : "剪辑已保存"}
      </div>
    </div>
  );
}
