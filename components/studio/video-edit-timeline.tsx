"use client";

import {
  Copy,
  GripVertical,
  Music2,
  Scissors,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent
} from "react";
import {
  formatTimelineTime,
  TIMELINE_MIN_CLIP_DURATION,
  type BuiltTimeline,
  type TimelineClip
} from "@/lib/timeline";
import { formatWorkbenchClock, formatWorkbenchTimecode } from "@/lib/video-workbench";
import { cn } from "@/lib/utils";

const BLOCK_TINTS = [
  "linear-gradient(135deg, rgba(255,184,107,0.16), rgba(255,184,107,0.035))",
  "linear-gradient(135deg, rgba(125,211,252,0.14), rgba(125,211,252,0.035))",
  "linear-gradient(135deg, rgba(196,181,253,0.14), rgba(196,181,253,0.035))",
  "linear-gradient(135deg, rgba(117,230,164,0.13), rgba(117,230,164,0.03))"
];

const MIN_ZOOM = 1;
const MAX_ZOOM = 8;
const ZOOM_STEP = 0.25;
const TRIM_COMMIT_INTERVAL_MS = 60;
const RULER_STEPS = [0.05, 0.1, 0.25, 0.5, 1, 2, 2.5, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

type TrimEdge = "start" | "end";

type TrimDraft = {
  key: string;
  edge: TrimEdge;
  value: number;
};

type TrimSession = {
  pointerId: number;
  key: string;
  edge: TrimEdge;
  startX: number;
  startTrimStart: number;
  startTrimEnd: number;
  speed: number;
  sourceDuration: number;
  pxPerSecond: number;
  lastValue: number;
  pendingPatch: Record<string, unknown> | null;
  commitTimer: ReturnType<typeof setTimeout> | null;
  lastCommitAt: number;
  detach: (() => void) | null;
};

type MoveSession = {
  pointerId: number;
  key: string;
  fromIndex: number;
  startX: number;
  targetIndex: number;
  moved: boolean;
  previewShown: boolean;
  totalDuration: number;
  ends: number[];
  detach: (() => void) | null;
};

type SeekSession = {
  pointerId: number;
  detach: (() => void) | null;
};

type MovePreview = {
  key: string;
  fromIndex: number;
  targetIndex: number;
};

export type VideoEditTimelineProps = {
  built: BuiltTimeline;
  fps: number;
  playhead: number;
  playing: boolean;
  selectedKey: string | null;
  transitionLabel?: string;
  transitionDuration?: number;
  audioMode?: string;
  music?: { name: string; durationSeconds?: number | null; loop?: boolean } | null;
  editable?: boolean;
  canSplit?: boolean;
  onChangeClip?: (key: string, patch: Record<string, unknown>) => void;
  onSelectClip?: (key: string | null, seekTo?: number) => void;
  onMoveClip?: (fromIndex: number, toIndex: number) => void;
  onSeek?: (time: number) => void;
  onSplit?: () => void;
  onDuplicate?: () => void;
  onDelete?: () => void;
  onOpenAudio?: () => void;
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function roundMilliseconds(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function formatTickLabel(time: number, step: number, total: number): string {
  if (total >= 60) return formatTimelineTime(time);
  const digits = step < 0.1 ? 2 : step < 1 ? 1 : 0;
  return `${time.toFixed(digits)}s`;
}

function buildTicks(total: number, zoom: number): { time: number; step: number }[] {
  if (!Number.isFinite(total) || total <= 0) return [];
  const desired = Math.max(6, Math.min(60, Math.round(5 + zoom * 3)));
  const target = total / desired;
  const step = RULER_STEPS.find((candidate) => candidate >= target) ?? Math.ceil(target / 3600) * 3600;
  const ticks: { time: number; step: number }[] = [];
  for (let time = 0; time <= total + 1e-9 && ticks.length < 90; time += step) {
    ticks.push({ time: Math.min(time, total), step });
  }
  const last = ticks[ticks.length - 1];
  if (last && total - last.time > step * 0.45 && ticks.length < 90) {
    ticks.push({ time: total, step });
  }
  return ticks;
}

function blurEditableFocus(): void {
  if (typeof document === "undefined") return;
  const active = document.activeElement;
  if (
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement ||
    active instanceof HTMLSelectElement
  ) {
    active.blur();
  }
}

function TransportIconButton({
  label,
  onClick,
  disabled,
  className,
  children
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "grid size-6 shrink-0 place-items-center rounded-md border border-white/[0.1] bg-white/[0.03] text-[var(--muted)] outline-none transition hover:border-white/[0.2] hover:bg-white/[0.07] hover:text-white focus-visible:ring-1 focus-visible:ring-[var(--accent)]/50 disabled:cursor-not-allowed disabled:opacity-30",
        className
      )}
    >
      {children}
    </button>
  );
}

function timeFromClientX(clientX: number, content: HTMLElement | null, total: number): number | null {
  if (!content || total <= 0) return null;
  const rect = content.getBoundingClientRect();
  if (rect.width <= 0) return null;
  return clamp((clientX - rect.left) / rect.width, 0, 1) * total;
}

/**
 * Dedicated video-editing timeline for the full-screen workbench.
 *
 * Unlike the legacy inspector timeline this surface is driven by an external
 * playhead and real source preview, supports segment split/duplicate/delete,
 * drag-to-move clips, trim handles, an original-audio lane and a music lane.
 */
export function VideoEditTimeline({
  built,
  fps,
  playhead,
  playing,
  selectedKey,
  transitionLabel = "",
  transitionDuration = 0.4,
  audioMode = "concat",
  music = null,
  editable = true,
  canSplit = false,
  onChangeClip,
  onSelectClip,
  onMoveClip,
  onSeek,
  onSplit,
  onDuplicate,
  onDelete,
  onOpenAudio
}: VideoEditTimelineProps) {
  const { clips, totalDuration } = built;
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const [trimDraft, setTrimDraft] = useState<TrimDraft | null>(null);
  const [moveDrag, setMoveDrag] = useState<MovePreview | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const trimSessionRef = useRef<TrimSession | null>(null);
  const moveSessionRef = useRef<MoveSession | null>(null);
  const seekSessionRef = useRef<SeekSession | null>(null);
  const suppressClickRef = useRef(false);
  const callbacksRef = useRef({ onChangeClip, onMoveClip });

  useEffect(() => {
    callbacksRef.current = { onChangeClip, onMoveClip };
  }, [onChangeClip, onMoveClip]);

  useEffect(
    () => () => {
      const session = trimSessionRef.current;
      if (session?.commitTimer != null) clearTimeout(session.commitTimer);
      session?.detach?.();
      moveSessionRef.current?.detach?.();
      seekSessionRef.current?.detach?.();
      trimSessionRef.current = null;
      moveSessionRef.current = null;
      seekSessionRef.current = null;
    },
    []
  );

  const effectiveClips = useMemo(() => {
    if (!trimDraft) return clips;
    return clips.map((clip) => {
      if (clip.key !== trimDraft.key) return clip;
      return {
        ...clip,
        config: {
          ...clip.config,
          [trimDraft.edge === "start" ? "trimStart" : "trimEnd"]: trimDraft.value
        }
      };
    });
  }, [clips, trimDraft]);
  const viewBuilt = useMemo(
    () => (trimDraft ? { ...built, clips: effectiveClips } : built),
    [built, effectiveClips, trimDraft]
  );
  const renderedClips = viewBuilt.clips;
  const renderedTotal = viewBuilt.totalDuration;
  const ticks = useMemo(() => buildTicks(renderedTotal, zoom), [renderedTotal, zoom]);
  const playheadClamped = renderedTotal > 0 ? clamp(playhead, 0, renderedTotal) : 0;
  const playheadRatio = renderedTotal > 0 ? playheadClamped / renderedTotal : 0;
  const selectedIndex = selectedKey ? renderedClips.findIndex((clip) => clip.key === selectedKey) : -1;
  const transitionActive = Boolean(transitionLabel) && renderedClips.length > 1;
  const activeDragKind = trimDraft ? "trim" : moveDrag ? "move" : null;

  useEffect(() => {
    if (selectedKey && !clips.some((clip) => clip.key === selectedKey) && trimDraft) {
      setTrimDraft(null);
    }
  }, [clips, selectedKey, trimDraft]);

  useEffect(() => {
    if (!activeDragKind) return;
    const previousCursor = document.body.style.cursor;
    const previousSelect = document.body.style.userSelect;
    document.body.style.cursor = activeDragKind === "trim" ? "ew-resize" : "grabbing";
    document.body.style.userSelect = "none";
    return () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousSelect;
    };
  }, [activeDragKind]);

  function seekFromClient(clientX: number) {
    const next = timeFromClientX(clientX, contentRef.current, renderedTotal);
    if (next !== null) onSeek?.(next);
  }

  // Pointer capture can be dropped when a React re-render replaces a control
  // under an active pointer (or in some embedded webviews). Listening on the
  // window for the lifetime of a trim / move / seek gesture keeps editing
  // reliable even if the pointer leaves the narrow handle.
  function handleSeekPointerDown(event: ReactPointerEvent<HTMLElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (renderedTotal <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    blurEditableFocus();
    seekSessionRef.current?.detach?.();
    const pointerId = event.pointerId;
    const move = (native: PointerEvent) => {
      if (native.pointerId !== pointerId) return;
      native.preventDefault();
      seekFromClient(native.clientX);
    };
    const end = (native: PointerEvent) => {
      if (native.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      seekSessionRef.current = null;
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    seekSessionRef.current = {
      pointerId,
      detach: () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", end);
      }
    };
    seekFromClient(event.clientX);
  }

  function computeTrimValue(session: TrimSession, clientX: number): number {
    const dx = clientX - session.startX;
    const deltaSource = (dx / session.pxPerSecond) * session.speed;
    if (session.edge === "start") {
      return clamp(
        roundMilliseconds(session.startTrimStart + deltaSource),
        0,
        session.startTrimEnd - TIMELINE_MIN_CLIP_DURATION
      );
    }
    return clamp(
      roundMilliseconds(session.startTrimEnd + deltaSource),
      session.startTrimStart + TIMELINE_MIN_CLIP_DURATION,
      session.sourceDuration
    );
  }

  function commitTrimPending(session: TrimSession) {
    if (session.commitTimer !== null) {
      clearTimeout(session.commitTimer);
      session.commitTimer = null;
    }
    const patch = session.pendingPatch;
    session.pendingPatch = null;
    if (!patch) return;
    const callback = callbacksRef.current.onChangeClip ?? onChangeClip;
    callback?.(session.key, patch);
    session.lastCommitAt = Date.now();
  }

  function scheduleTrimCommit(session: TrimSession) {
    if (session.pendingPatch === null) return;
    const now = Date.now();
    const elapsed = now - session.lastCommitAt;
    if (elapsed >= TRIM_COMMIT_INTERVAL_MS) {
      commitTrimPending(session);
      return;
    }
    if (session.commitTimer !== null) return;
    session.commitTimer = setTimeout(
      () => {
        const current = trimSessionRef.current;
        if (!current || current !== session) return;
        current.commitTimer = null;
        commitTrimPending(current);
      },
      Math.max(0, TRIM_COMMIT_INTERVAL_MS - elapsed)
    );
  }

  function beginTrim(event: ReactPointerEvent<HTMLElement>, clip: TimelineClip, edge: TrimEdge) {
    if (!editable || !onChangeClip) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (moveSessionRef.current) return;
    const content = contentRef.current;
    const rect = content?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || totalDuration <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    blurEditableFocus();
    const { normalized } = clip;
    const session: TrimSession = {
      pointerId: event.pointerId,
      key: clip.key,
      edge,
      startX: event.clientX,
      startTrimStart: normalized.trimStart,
      startTrimEnd: normalized.trimEnd,
      speed: normalized.speed,
      sourceDuration: normalized.sourceDuration,
      pxPerSecond: rect.width / totalDuration,
      lastValue: edge === "start" ? normalized.trimStart : normalized.trimEnd,
      pendingPatch: null,
      commitTimer: null,
      lastCommitAt: 0,
      detach: null
    };
    const pointerId = event.pointerId;
    const move = (native: PointerEvent) => {
      if (native.pointerId !== pointerId || trimSessionRef.current !== session) return;
      native.preventDefault();
      const nextValue = computeTrimValue(session, native.clientX);
      if (Math.abs(nextValue - session.lastValue) < 1e-9) return;
      session.lastValue = nextValue;
      session.pendingPatch = session.edge === "start" ? { trimStart: nextValue } : { trimEnd: nextValue };
      setTrimDraft({ key: session.key, edge: session.edge, value: nextValue });
      scheduleTrimCommit(session);
    };
    const finish = (native: PointerEvent) => {
      if (native.pointerId !== pointerId) return;
      native.preventDefault();
      finishTrim(session);
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    session.detach = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
    trimSessionRef.current = session;
    onSelectClip?.(clip.key);
    setTrimDraft({ key: clip.key, edge, value: session.lastValue });
  }

  function finishTrim(session: TrimSession) {
    if (trimSessionRef.current !== session) return;
    commitTrimPending(session);
    trimSessionRef.current = null;
    session.detach?.();
    session.detach = null;
    setTrimDraft(null);
  }

  function beginMove(event: ReactPointerEvent<HTMLElement>, clip: TimelineClip, index: number) {
    if (!editable || !onMoveClip || clips.length <= 1) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (trimSessionRef.current) return;
    blurEditableFocus();
    onSelectClip?.(clip.key);
    const session: MoveSession = {
      pointerId: event.pointerId,
      key: clip.key,
      fromIndex: index,
      startX: event.clientX,
      targetIndex: index,
      moved: false,
      previewShown: false,
      totalDuration,
      ends: clips.map((item) => item.end),
      detach: null
    };
    const pointerId = event.pointerId;
    const move = (native: PointerEvent) => {
      if (native.pointerId !== pointerId || moveSessionRef.current !== session) return;
      const dx = native.clientX - session.startX;
      if (!session.moved && Math.abs(dx) < 4) return;
      session.moved = true;
      native.preventDefault();
      const content = contentRef.current;
      if (!content) return;
      const rect = content.getBoundingClientRect();
      if (rect.width <= 0 || session.totalDuration <= 0) return;
      const time = clamp((native.clientX - rect.left) / rect.width, 0, 1) * session.totalDuration;
      let target = session.ends.length - 1;
      for (let cursor = 0; cursor < session.ends.length; cursor += 1) {
        if (time < session.ends[cursor] - 1e-9) {
          target = cursor;
          break;
        }
      }
      if (!session.previewShown || target !== session.targetIndex) {
        session.previewShown = true;
        session.targetIndex = target;
        setMoveDrag({ key: session.key, fromIndex: session.fromIndex, targetIndex: target });
      }
    };
    const finish = (native: PointerEvent) => {
      if (native.pointerId !== pointerId) return;
      finishMove(session, true);
    };
    const cancel = (native: PointerEvent) => {
      if (native.pointerId !== pointerId) return;
      finishMove(session, false);
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", cancel);
    session.detach = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", cancel);
    };
    moveSessionRef.current = session;
    onSelectClip?.(clip.key);
  }

  function finishMove(session: MoveSession, commit: boolean) {
    if (moveSessionRef.current !== session) return;
    moveSessionRef.current = null;
    session.detach?.();
    session.detach = null;
    setMoveDrag(null);
    if (!session.moved) return;
    suppressClickRef.current = true;
    window.setTimeout(() => {
      suppressClickRef.current = false;
    }, 80);
    if (commit && session.targetIndex !== session.fromIndex) {
      callbacksRef.current.onMoveClip?.(session.fromIndex, session.targetIndex);
    }
  }

  function handleClipClick(clip: TimelineClip) {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    onSelectClip?.(clip.key, clip.start);
  }

  const musicRatio =
    music && music.loop === false && Number(music.durationSeconds) > 0 && renderedTotal > 0
      ? Math.min(1, Number(music.durationSeconds) / renderedTotal)
      : 1;
  const dropRatio = (() => {
    if (!moveDrag) return 0;
    const target = renderedClips[moveDrag.targetIndex];
    return target && renderedTotal > 0 ? target.start / renderedTotal : 1;
  })();

  return (
    <section
      className="flex h-[288px] shrink-0 flex-col border-t border-white/[0.07] bg-[#0a0c0f]"
      aria-label="剪辑时间线"
      data-testid="workbench-timeline"
    >
      {/* Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-white/[0.055] px-3 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text)]">
            <Scissors className="size-3.5 text-[#ffb86b]" aria-hidden="true" />
            时间线
          </span>
          <span className="font-mono text-[9px] tabular-nums text-[var(--subtle)]">
            {clips.length} 段 · {formatWorkbenchClock(totalDuration)}
          </span>
          {transitionActive ? (
            <span
              className="inline-flex items-center gap-1 rounded-full border border-[var(--accent)]/20 bg-[var(--accent)]/[0.06] px-1.5 py-0.5 text-[8px] leading-none text-[var(--accent)]"
              title={`全局转场：${transitionLabel} ${transitionDuration}s`}
            >
              <Sparkles className="size-2.5" aria-hidden="true" />
              {transitionLabel} · {transitionDuration}s
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={!editable || !canSplit || !onSplit}
            onClick={onSplit}
            title="在播放头处分割片段（Ctrl/⌘+B）"
            data-testid="wb-split"
            className="flex h-6 items-center gap-1 rounded-md border border-white/[0.09] bg-white/[0.03] px-1.5 text-[9px] text-[var(--muted)] outline-none transition hover:border-[#ffb86b]/40 hover:text-[#ffcf9e] focus-visible:ring-1 focus-visible:ring-[var(--accent)]/50 disabled:cursor-not-allowed disabled:opacity-30"
          >
            <Scissors className="size-3" aria-hidden="true" />
            分割
          </button>
          <button
            type="button"
            disabled={!editable || selectedIndex < 0 || !onDuplicate}
            onClick={onDuplicate}
            title="复制选中片段（Ctrl/⌘+D）"
            data-testid="wb-duplicate"
            className="flex h-6 items-center gap-1 rounded-md border border-white/[0.09] bg-white/[0.03] px-1.5 text-[9px] text-[var(--muted)] outline-none transition hover:border-white/[0.2] hover:text-white focus-visible:ring-1 focus-visible:ring-[var(--accent)]/50 disabled:cursor-not-allowed disabled:opacity-30"
          >
            <Copy className="size-3" aria-hidden="true" />
            复制
          </button>
          <button
            type="button"
            disabled={!editable || selectedIndex < 0 || !onDelete}
            onClick={onDelete}
            title="删除选中片段（Delete）"
            aria-label="删除选中片段"
            data-testid="wb-delete-clip"
            className="grid size-6 place-items-center rounded-md border border-white/[0.09] bg-white/[0.03] text-[var(--muted)] outline-none transition hover:border-red-400/35 hover:bg-red-500/[0.08] hover:text-red-300 focus-visible:ring-1 focus-visible:ring-red-400/40 disabled:cursor-not-allowed disabled:opacity-30"
          >
            <Trash2 className="size-3" aria-hidden="true" />
          </button>
          <span className="mx-0.5 h-4 w-px bg-white/[0.08]" aria-hidden="true" />
          <div
            className="inline-flex items-center gap-0.5 rounded-md border border-white/[0.08] bg-white/[0.02] p-0.5"
            role="group"
            aria-label="时间线缩放"
            title="放大后可横向滚动，精确修剪片段"
          >
            <button
              type="button"
              aria-label="缩小时间线"
              title="缩小时间线"
              disabled={zoom <= MIN_ZOOM}
              onClick={() => setZoom((value) => Math.max(MIN_ZOOM, Math.round((value - ZOOM_STEP) * 100) / 100))}
              className="grid size-5 place-items-center rounded text-[var(--muted)] transition hover:bg-white/[0.06] hover:text-white disabled:opacity-30"
              data-testid="wb-zoom-out"
            >
              <ZoomOut className="size-3" aria-hidden="true" />
            </button>
            <button
              type="button"
              title="重置时间线缩放"
              onClick={() => setZoom(MIN_ZOOM)}
              className="min-w-9 rounded px-1 py-0.5 text-center font-mono text-[9px] tabular-nums text-[var(--muted)] transition hover:bg-white/[0.06] hover:text-white"
              data-testid="wb-zoom-reset"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              aria-label="放大时间线"
              title="放大时间线"
              disabled={zoom >= MAX_ZOOM}
              onClick={() => setZoom((value) => Math.min(MAX_ZOOM, Math.round((value + ZOOM_STEP) * 100) / 100))}
              className="grid size-5 place-items-center rounded text-[var(--muted)] transition hover:bg-white/[0.06] hover:text-white disabled:opacity-30"
              data-testid="wb-zoom-in"
            >
              <ZoomIn className="size-3" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Fixed track headers + horizontally scrollable timeline */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="w-[96px] shrink-0 border-r border-white/[0.055] bg-[#0c0e12]" aria-hidden="true">
          <div className="flex h-7 items-center px-3 text-[8px] font-medium uppercase tracking-[0.1em] text-[var(--subtle)]">
            轨道
          </div>
          <div className="flex h-[84px] items-center gap-2 border-t border-white/[0.045] px-3">
            <span className="grid h-4 min-w-4 place-items-center rounded bg-[#ffb86b]/15 px-1 font-mono text-[8px] font-semibold text-[#ffb86b]">V1</span>
            <span className="text-[10px] font-medium text-[var(--muted-strong)]">视频</span>
          </div>
          <div className="flex h-10 items-center gap-2 border-t border-white/[0.045] px-3">
            <span className="grid h-4 min-w-4 place-items-center rounded bg-sky-400/15 px-1 font-mono text-[8px] font-semibold text-sky-300">A1</span>
            <span className="whitespace-nowrap text-[10px] font-medium text-[var(--muted-strong)]">原声</span>
            {audioMode === "none" ? <VolumeX className="ml-auto size-3 text-amber-300/80" /> : <Volume2 className="ml-auto size-3 text-[var(--subtle)]" />}
          </div>
          <div className="flex h-10 items-center gap-2 border-t border-white/[0.045] px-3">
            <span className="grid h-4 min-w-4 place-items-center rounded bg-violet-400/15 px-1 font-mono text-[8px] font-semibold text-violet-300">A2</span>
            <span className="whitespace-nowrap text-[10px] font-medium text-[var(--muted-strong)]">音乐</span>
            {music ? <Music2 className="ml-auto size-3 text-violet-300/80" /> : null}
          </div>
        </div>

        <div className="scrollbar-thin min-w-0 flex-1 overflow-x-auto overflow-y-hidden" data-workbench-timeline-scroll="true">
          <div
            ref={contentRef}
            className="relative select-none"
            style={{ width: `${zoom * 100}%`, minWidth: "100%" }}
            data-workbench-timeline-content="true"
          >
            {/* Ruler */}
            <div
              role="slider"
              tabIndex={0}
              aria-label="时间标尺，点击或拖动定位播放头"
              aria-valuemin={0}
              aria-valuemax={Math.round(renderedTotal * 100) / 100}
              aria-valuenow={Math.round(playheadClamped * 100) / 100}
              aria-valuetext={`${formatWorkbenchTimecode(playheadClamped, fps)} / ${formatWorkbenchTimecode(renderedTotal, fps)}`}
              title="点击或拖动定位播放头"
              onPointerDown={handleSeekPointerDown}
              className="relative h-7 cursor-pointer touch-none outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]/30"
              data-timeline-ruler="true"
            >
              {ticks.map((tick, index) => {
                const pct = renderedTotal > 0 ? (tick.time / renderedTotal) * 100 : 0;
                const alignClass =
                  index === 0
                    ? ""
                    : Math.abs(tick.time - renderedTotal) < 1e-6
                      ? "-translate-x-full"
                      : "-translate-x-1/2";
                return (
                  <div
                    key={`${tick.time}-${index}`}
                    className={cn("pointer-events-none absolute top-0 flex flex-col", alignClass)}
                    style={{ left: `${pct}%` }}
                  >
                    <span className="mx-auto h-1.5 w-px bg-white/20" aria-hidden="true" />
                    <span className="mt-0.5 whitespace-nowrap font-mono text-[8px] leading-none tabular-nums text-[var(--subtle)]">
                      {formatTickLabel(tick.time, tick.step, renderedTotal)}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Video track */}
            <div
              className="relative h-[84px] border-t border-white/[0.045] py-1.5"
              onPointerDown={(event) => {
                if (event.target === event.currentTarget) onSelectClip?.(null);
              }}
            >
              {clips.length === 0 ? (
                <div className="mx-2 flex h-full items-center justify-center rounded-lg border border-dashed border-white/[0.1] bg-white/[0.012] text-[10px] text-[var(--subtle)]">
                  时间线为空 · 从左侧项目媒体添加片段
                </div>
              ) : (
                <div className="relative flex h-full w-full items-stretch" data-timeline-row="true">
                  {renderedClips.map((clip, index) => {
                    const isSelected = clip.key === selectedKey;
                    const isMoving = moveDrag?.key === clip.key;
                    const isTrimmed = trimDraft?.key === clip.key;
                    const thumbnail = typeof clip.thumbnailUrl === "string" ? clip.thumbnailUrl.trim() : "";
                    const displayLabel = clip.label || `片段 ${index + 1}`;
                    const showSpeed = Math.abs(clip.normalized.speed - 1) > 0.001;
                    const muted = clip.normalized.muted || audioMode === "none";
                    return (
                      <div
                        key={clip.key}
                        data-clip-key={clip.key}
                        data-clip-index={index}
                        className={cn("relative min-w-0 shrink-0 px-[2px]", isMoving && "z-20 opacity-40")}
                        style={{ flexGrow: clip.normalized.duration, flexBasis: 0 }}
                      >
                        <button
                          type="button"
                          aria-label={`选择片段 ${index + 1}：${displayLabel}`}
                          aria-pressed={isSelected}
                          title={`片段 ${index + 1} · ${displayLabel} · 成片 ${clip.normalized.duration.toFixed(2)}s\n拖动片段调整顺序，拖动左右边缘修剪入点 / 出点`}
                          onPointerDown={(event) => beginMove(event, clip, index)}
                          onClick={() => handleClipClick(clip)}
                          className={cn(
                            "group/clip relative block h-full w-full min-w-0 cursor-grab overflow-hidden rounded-lg border text-left outline-none transition-[border-color,box-shadow] duration-150 active:cursor-grabbing focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50",
                            isSelected
                              ? "border-[#ffb86b]/80 shadow-[inset_0_0_0_1px_rgba(255,184,107,.16),0_0_18px_rgba(255,184,107,.1)]"
                              : "border-white/[0.09] hover:border-white/[0.24]",
                            isTrimmed && "border-[var(--accent)]/75"
                          )}
                          style={{ background: BLOCK_TINTS[index % BLOCK_TINTS.length] }}
                        >
                          {thumbnail ? (
                            <img
                              src={thumbnail}
                              alt=""
                              aria-hidden="true"
                              draggable={false}
                              onDragStart={(event) => event.preventDefault()}
                              onError={(event) => {
                                event.currentTarget.style.display = "none";
                              }}
                              className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover opacity-55"
                            />
                          ) : (
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_24%_35%,rgba(255,255,255,.08),transparent_46%)]"
                            />
                          )}
                          <span
                            aria-hidden="true"
                            className={cn(
                              "pointer-events-none absolute inset-0 bg-gradient-to-t",
                              thumbnail ? "from-black/90 via-black/35 to-black/15" : "from-black/45 via-transparent to-transparent"
                            )}
                          />
                          <span className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-1 px-2 pt-1.5">
                            <span
                              className={cn(
                                "shrink-0 rounded px-1 py-px font-mono text-[8px] font-semibold leading-none",
                                isSelected ? "bg-[#ffb86b] text-[#1a1207]" : "bg-black/45 text-[#ffcf9e]/90"
                              )}
                            >
                              {String(index + 1).padStart(2, "0")}
                            </span>
                            <span className="min-w-0 flex-1 truncate text-[10px] font-medium leading-none text-white/90 drop-shadow-[0_1px_2px_rgba(0,0,0,.8)]">
                              {displayLabel}
                            </span>
                          </span>
                          <span className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 px-2 pb-1.5 font-mono text-[8px] leading-none text-white/75">
                            <span className="shrink-0 tabular-nums" title={`成片时长 ${clip.normalized.duration.toFixed(2)}s`}>
                              {formatWorkbenchClock(clip.normalized.duration)}
                            </span>
                            <span className="flex shrink-0 items-center gap-1">
                              {muted ? <VolumeX className="size-2.5 text-amber-300/90" aria-hidden="true" /> : null}
                              {showSpeed ? (
                                <span className="rounded bg-black/45 px-1 py-px text-[7px] tabular-nums text-white/80">
                                  {Number(clip.normalized.speed.toFixed(2))}×
                                </span>
                              ) : null}
                              {showSpeed || muted ? null : (
                                <GripVertical className="size-2.5 text-white/30" aria-hidden="true" />
                              )}
                            </span>
                          </span>
                        </button>

                        <span
                          className={cn(
                            "pointer-events-none absolute left-1/2 top-0 z-40 -translate-x-1/2 -translate-y-1 whitespace-nowrap rounded border border-[var(--accent)]/40 bg-[#0c0e12]/95 px-1.5 py-0.5 font-mono text-[8px] leading-none text-[var(--accent)] shadow-[0_4px_14px_rgba(0,0,0,.5)]",
                            !(isTrimmed && trimDraft) && "hidden"
                          )}
                        >
                          {trimDraft ? `${trimDraft.edge === "start" ? "入 " : "出 "}${trimDraft.value.toFixed(2)}s` : ""}
                        </span>

                        {editable ? (
                          <>
                            <div
                              key="trim-start-handle"
                              role="slider"
                              tabIndex={0}
                              data-trim-handle="start"
                              aria-label={`片段 ${index + 1} 入点修剪`}
                              aria-orientation="horizontal"
                              aria-valuemin={0}
                              aria-valuemax={Math.round(Math.max(0, clip.normalized.trimEnd - TIMELINE_MIN_CLIP_DURATION) * 1000) / 1000}
                              aria-valuenow={Math.round(clip.normalized.trimStart * 1000) / 1000}
                              aria-valuetext={`入点 ${clip.normalized.trimStart.toFixed(2)}s`}
                              title={`拖动修剪片段 ${index + 1} 入点（方向键微调）`}
                              onPointerDown={(event) => beginTrim(event, clip, "start")}
                              onKeyDown={(event) => {
                                const step = event.shiftKey ? 0.5 : 0.1;
                                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                                event.preventDefault();
                                event.stopPropagation();
                                const delta = event.key === "ArrowLeft" ? -step : step;
                                const next = roundMilliseconds(
                                  clamp(
                                    clip.normalized.trimStart + delta,
                                    0,
                                    clip.normalized.trimEnd - TIMELINE_MIN_CLIP_DURATION
                                  )
                                );
                                onChangeClip?.(clip.key, { trimStart: next });
                              }}
                              onClick={(event) => event.stopPropagation()}
                              style={{ width: "min(14px, 28%)" }}
                              className={cn(
                                "group/trim absolute inset-y-1.5 left-0 z-20 flex cursor-ew-resize touch-none items-center justify-center rounded-l-lg outline-none",
                                isSelected ? "bg-[#ffb86b]/15" : "bg-transparent hover:bg-white/[0.08]",
                                "focus-visible:bg-[var(--accent)]/[0.16]"
                              )}
                            >
                              <span
                                aria-hidden="true"
                                className={cn(
                                  "block h-8 w-[4px] rounded-full transition-colors",
                                  isSelected ? "bg-[#ffb86b] shadow-[0_0_6px_rgba(255,184,107,.55)]" : "bg-white/30 group-hover/trim:bg-white/70"
                                )}
                              />
                            </div>
                            <div
                              key="trim-end-handle"
                              role="slider"
                              tabIndex={0}
                              data-trim-handle="end"
                              aria-label={`片段 ${index + 1} 出点修剪`}
                              aria-orientation="horizontal"
                              aria-valuemin={Math.round((clip.normalized.trimStart + TIMELINE_MIN_CLIP_DURATION) * 1000) / 1000}
                              aria-valuemax={Math.round(clip.normalized.sourceDuration * 1000) / 1000}
                              aria-valuenow={Math.round(clip.normalized.trimEnd * 1000) / 1000}
                              aria-valuetext={`出点 ${clip.normalized.trimEnd.toFixed(2)}s`}
                              title={`拖动修剪片段 ${index + 1} 出点（方向键微调）`}
                              onPointerDown={(event) => beginTrim(event, clip, "end")}
                              onKeyDown={(event) => {
                                const step = event.shiftKey ? 0.5 : 0.1;
                                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                                event.preventDefault();
                                event.stopPropagation();
                                const delta = event.key === "ArrowLeft" ? -step : step;
                                const next = roundMilliseconds(
                                  clamp(
                                    clip.normalized.trimEnd + delta,
                                    clip.normalized.trimStart + TIMELINE_MIN_CLIP_DURATION,
                                    clip.normalized.sourceDuration
                                  )
                                );
                                onChangeClip?.(clip.key, { trimEnd: next });
                              }}
                              onClick={(event) => event.stopPropagation()}
                              style={{ width: "min(14px, 28%)" }}
                              className={cn(
                                "group/trim absolute inset-y-1.5 right-0 z-20 flex cursor-ew-resize touch-none items-center justify-center rounded-r-lg outline-none",
                                isSelected ? "bg-[#ffb86b]/15" : "bg-transparent hover:bg-white/[0.08]",
                                "focus-visible:bg-[var(--accent)]/[0.16]"
                              )}
                            >
                              <span
                                aria-hidden="true"
                                className={cn(
                                  "block h-8 w-[4px] rounded-full transition-colors",
                                  isSelected ? "bg-[#ffb86b] shadow-[0_0_6px_rgba(255,184,107,.55)]" : "bg-white/30 group-hover/trim:bg-white/70"
                                )}
                              />
                            </div>
                          </>
                        ) : null}
                      </div>
                    );
                  })}

                  {transitionActive
                    ? clips.slice(0, -1).map((clip, index) => {
                        const pct = renderedTotal > 0 ? (clip.end / renderedTotal) * 100 : 0;
                        return (
                          <span
                            key={`transition-${clip.key}`}
                            role="img"
                            aria-label={`片段 ${index + 1} 与 ${index + 2} 之间转场：${transitionLabel}`}
                            title={`转场：${transitionLabel} ${transitionDuration}s`}
                            className="pointer-events-none absolute top-0 z-30 grid size-4 -translate-x-1/2 -translate-y-1 place-items-center rounded-full border border-[var(--accent)]/45 bg-[#0d0f13] text-[var(--accent)] shadow-[0_2px_8px_rgba(0,0,0,.45)]"
                            style={{ left: `${pct}%` }}
                          >
                            <Sparkles className="size-2.5" aria-hidden="true" />
                          </span>
                        );
                      })
                    : null}

                  {moveDrag ? (
                    <div
                      className="pointer-events-none absolute inset-y-0 z-40 w-[2px] -translate-x-1/2 rounded-full bg-[var(--accent)] shadow-[0_0_10px_rgba(198,255,74,.65)]"
                      style={{ left: `${dropRatio * 100}%` }}
                      data-reorder-indicator="true"
                    >
                      <span className="absolute -top-1 left-1/2 size-2 -translate-x-1/2 rotate-45 rounded-[1px] bg-[var(--accent)]" />
                    </div>
                  ) : null}
                </div>
              )}
            </div>

            {/* Original audio lane */}
            <div className="relative flex h-10 items-stretch gap-0 border-t border-white/[0.045] px-[2px] py-1" aria-hidden="true">
              {renderedClips.map((clip, index) => {
                const muted = clip.normalized.muted || audioMode === "none";
                const barCount = Math.max(5, Math.min(56, Math.round(clip.normalized.duration * 7)));
                return (
                  <div
                    key={`audio-${clip.key}`}
                    className={cn(
                      "relative min-w-0 shrink-0 overflow-hidden rounded-md border border-sky-400/[0.12] bg-sky-400/[0.045] px-1.5",
                      muted && "opacity-35"
                    )}
                    style={{ flexGrow: clip.normalized.duration, flexBasis: 0 }}
                  >
                    <div className="flex h-full items-center gap-[2px]">
                      {Array.from({ length: barCount }, (_, bar) => {
                        const height = 22 + Math.round(Math.abs(Math.sin((bar + 1) * 1.37 + index * 0.71)) * 58);
                        return (
                          <span
                            key={bar}
                            className="w-[2px] shrink-0 rounded-full bg-sky-300/50"
                            style={{ height: `${height}%` }}
                          />
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Music lane */}
            <div className="relative h-10 border-t border-white/[0.045] px-[2px] py-1">
              {music ? (
                <div
                  className="relative flex h-full items-center gap-2 overflow-hidden rounded-md border border-violet-400/20 bg-violet-400/[0.075] px-2"
                  style={{ width: `${musicRatio * 100}%`, minWidth: "72px" }}
                  title={`背景音乐：${music.name}${music.loop === false ? "（只播放一次）" : "（循环到片尾）"}`}
                  data-testid="wb-music-track"
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 opacity-40"
                    style={{
                      backgroundImage:
                        "repeating-linear-gradient(90deg, rgba(196,181,253,.35) 0 2px, transparent 2px 5px)"
                    }}
                  />
                  <Music2 className="relative size-3 shrink-0 text-violet-300" aria-hidden="true" />
                  <span className="relative min-w-0 flex-1 truncate text-[9px] font-medium text-violet-100/85">
                    {music.name}
                  </span>
                  <span className="relative shrink-0 rounded bg-black/30 px-1 py-px font-mono text-[7px] text-violet-200/70">
                    {music.loop === false ? "单次" : "循环"}
                  </span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={onOpenAudio}
                  className="flex h-full w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-white/[0.08] bg-white/[0.012] text-[9px] text-[var(--subtle)] transition hover:border-violet-400/25 hover:bg-violet-400/[0.04] hover:text-violet-200/80"
                  data-testid="wb-music-empty"
                >
                  <Music2 className="size-3" aria-hidden="true" />
                  未添加背景音乐 · 点击选择
                </button>
              )}
            </div>

            {/* Playhead spans ruler + all lanes */}
            <div
              className="pointer-events-none absolute top-0 bottom-0 z-30"
              style={{ left: `${playheadRatio * 100}%` }}
              aria-hidden="true"
            >
              <span className="absolute inset-y-0 -left-px w-0.5 rounded-full bg-[var(--accent)] shadow-[0_0_10px_rgba(198,255,74,.6)]" />
              <button
                type="button"
                data-playhead="true"
                aria-label="播放头，拖动以定位"
                title="拖动播放头"
                tabIndex={-1}
                onPointerDown={handleSeekPointerDown}
                className="pointer-events-auto absolute -top-0.5 left-1/2 grid size-4 -translate-x-1/2 cursor-ew-resize touch-none place-items-center rounded-full border border-[var(--accent)]/70 bg-[#10130c] text-[var(--accent)] shadow-[0_0_0_2px_rgba(10,12,8,.8)] outline-none transition hover:bg-[var(--accent)]/15 focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40"
              >
                <span className="block size-1.5 rotate-45 rounded-[1px] bg-[var(--accent)]" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Footer hints */}
      <div className="flex h-7 shrink-0 items-center justify-between gap-2 border-t border-white/[0.045] px-3 text-[8px] leading-none text-[var(--subtle)]">
        <span className="truncate">
          {playing ? (
            <span className="text-[var(--accent)]/85">正在播放 · </span>
          ) : null}
          {editable
            ? "拖动片段排序 · 拖动左右边缘修剪 · 点击标尺或播放头定位 · 空格播放 / 暂停"
            : "只读模式 · 可查看与播放，返回工作流并开启编辑权限后可修改"}
        </span>
        <span className="hidden shrink-0 font-mono tabular-nums text-[var(--subtle)]/80 sm:inline">
          {formatWorkbenchTimecode(playheadClamped, fps)} / {formatWorkbenchTimecode(renderedTotal, fps)}
        </span>
      </div>
    </section>
  );
}
