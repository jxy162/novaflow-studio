"use client";

import {
  ArrowDown,
  ArrowUp,
  Film,
  GripVertical,
  Pause,
  Play,
  Scissors,
  Sparkles,
  VolumeX,
  ZoomIn,
  ZoomOut,
  X
} from "lucide-react";
import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent
} from "react";
import {
  buildTimeline,
  formatTimelineTime,
  TIMELINE_MAX_SPEED,
  TIMELINE_MAX_VOLUME,
  TIMELINE_MIN_CLIP_DURATION,
  TIMELINE_MIN_SPEED,
  type TimelineClip,
  type TimelineClipItem
} from "@/lib/timeline";
import { cn } from "@/lib/utils";

export type ClipTimelineProps = {
  clips: TimelineClipItem[];
  transition?: string;
  onChangeClip?: (index: number, patch: Record<string, unknown>) => void;
  onReorder?: (fromIndex: number, toIndex: number) => void;
  compact?: boolean;
  className?: string;
};

type TrimEdge = "start" | "end";
type ClipField = "trimStart" | "trimEnd" | "speed" | "volume";

type TrimDraft = {
  key: string;
  edge: TrimEdge;
  value: number;
};

type TrimSession = {
  pointerId: number;
  key: string;
  index: number;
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
  fallbackOnChange: (index: number, patch: Record<string, unknown>) => void;
};

type ReorderSession = {
  pointerId: number;
  key: string;
  fromIndex: number;
  targetIndex: number;
  totalDuration: number;
  ends: number[];
};

type ReorderPreview = {
  key: string;
  fromIndex: number;
  targetIndex: number;
};

/** Coalesce parent state updates during trims while keeping the local draft at pointer rate. */
const TRIM_COMMIT_INTERVAL_MS = 60;
const PLAYBACK_EPSILON = 1e-4;
const TIMELINE_MIN_ZOOM = 1;
const TIMELINE_MAX_ZOOM = 6;
const TIMELINE_ZOOM_STEP = 0.5;

const TRANSITION_LABELS: Record<string, string> = {
  cut: "硬切",
  fade: "淡入淡出",
  dissolve: "溶解",
  wipeleft: "左擦除",
  slideright: "右滑动",
  circleopen: "圆形展开"
};

/** Subtle dark-glass tints so neighbouring clips stay distinguishable without thumbnails. */
const BLOCK_TINTS = [
  "linear-gradient(135deg, rgba(198,255,74,0.14), rgba(198,255,74,0.035))",
  "linear-gradient(135deg, rgba(125,211,252,0.13), rgba(125,211,252,0.035))",
  "linear-gradient(135deg, rgba(196,181,253,0.14), rgba(196,181,253,0.035))",
  "linear-gradient(135deg, rgba(253,186,116,0.12), rgba(253,186,116,0.03))"
];

const MINI_BUTTON_CLASS =
  "grid size-5 shrink-0 place-items-center rounded-md border border-white/[0.08] bg-white/[0.025] text-[var(--muted)] outline-none transition hover:border-white/[0.18] hover:text-[var(--muted-strong)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]/50 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:border-white/[0.08] disabled:hover:text-[var(--muted)]";

function clampValue(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function roundToMilliseconds(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function formatEditableNumber(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return Number.isFinite(rounded) ? String(rounded) : "0";
}

function formatSecondsShort(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const digits = safe > 0 && safe < 10 ? 2 : 1;
  return `${Number(safe.toFixed(digits))}s`;
}

function formatFineSeconds(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  return `${safe.toFixed(2)}s`;
}

function formatClock(seconds: number, total: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  // Short timelines read more naturally in seconds; longer ones use mm:ss.
  if (total > 0 && total < 60) return `${safe.toFixed(1)}s`;
  return formatTimelineTime(safe);
}

function chooseTickStep(total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 1;
  const target = total / 5;
  const candidates = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  return candidates.find((candidate) => candidate >= target) ?? Math.ceil(target / 3600) * 3600;
}

type RulerTick = { time: number; step: number };

function buildRulerTicks(total: number): RulerTick[] {
  if (!Number.isFinite(total) || total <= 0) return [];
  const step = chooseTickStep(total);
  const times: number[] = [];
  for (let time = 0; time <= total + 1e-9 && times.length < 64; time += step) {
    times.push(Math.min(time, total));
  }
  const last = times[times.length - 1];
  if (last !== undefined && total - last > step * 0.45) times.push(total);
  return times.map((time) => ({ time, step }));
}

function formatRulerLabel(time: number, step: number, total: number): string {
  if (total >= 60) return formatTimelineTime(time);
  return `${time.toFixed(step < 1 ? 1 : 0)}s`;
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

function PlayPauseButton({ playing, onToggle }: { playing: boolean; onToggle: () => void }) {
  const label = playing ? "暂停预览" : "播放预览";
  return (
    <button
      type="button"
      onClick={onToggle}
      title={label}
      aria-label={label}
      aria-pressed={playing}
      className="nodrag grid size-6 shrink-0 place-items-center rounded-md border border-white/[0.1] bg-white/[0.04] text-[var(--muted-strong)] outline-none transition hover:border-[var(--accent)]/45 hover:bg-[var(--accent)]/[0.06] hover:text-[var(--accent)] focus-visible:border-[var(--accent)]/60 focus-visible:ring-1 focus-visible:ring-[var(--accent)]/50 active:scale-[0.96]"
    >
      {playing ? (
        <Pause className="size-3" aria-hidden="true" />
      ) : (
        <Play className="size-3 translate-x-[1px]" aria-hidden="true" />
      )}
    </button>
  );
}

function ClipNumberField({
  label,
  value,
  min,
  max,
  step,
  disabled = false,
  onCommit,
  onClear
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  disabled?: boolean;
  onCommit: (value: number) => void;
  onClear?: () => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const display = text ?? formatEditableNumber(value);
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
        title={`${label}，范围 ${formatEditableNumber(min)} – ${formatEditableNumber(max)}`}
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
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            setText(null);
            event.currentTarget.blur();
          }
        }}
        className="h-7 w-full min-w-0 rounded-md border border-white/[0.09] bg-[#0b0d11] px-1.5 font-mono text-[10px] tabular-nums text-[var(--text)] outline-none transition placeholder:text-[var(--subtle)] hover:border-white/[0.16] focus:border-[var(--accent)]/55 focus:ring-1 focus:ring-[var(--accent)]/15 disabled:cursor-not-allowed disabled:opacity-45"
      />
    </label>
  );
}

/**
 * Clip timeline used by both the node inspector and the node-card preview.
 *
 * - Full mode: ruler, proportional clip blocks, selection, drag trimming,
 *   drag / button reordering, playback playhead and per-clip property fields.
 * - Compact mode: thumbnail strip + play/pause + seekable progress only.
 *
 * The component is fully controlled: it never mutates `clips`; every edit is
 * reported through `onChangeClip(index, patch)` / `onReorder(from, to)`.
 * Trims use a local draft while dragging so the preview stays smooth even if
 * the parent commits asynchronously.
 */
export const ClipTimeline = memo(function ClipTimeline({
  clips,
  transition,
  onChangeClip,
  onReorder,
  compact = false,
  className
}: ClipTimelineProps) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [playhead, setPlayhead] = useState(0);
  const [trimDraft, setTrimDraft] = useState<TrimDraft | null>(null);
  const [reorderDrag, setReorderDrag] = useState<ReorderPreview | null>(null);
  const [zoom, setZoom] = useState(TIMELINE_MIN_ZOOM);

  const playheadRef = useRef(0);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const trimSessionRef = useRef<TrimSession | null>(null);
  const reorderSessionRef = useRef<ReorderSession | null>(null);
  const seekSessionRef = useRef<{ pointerId: number } | null>(null);
  const callbacksRef = useRef<{
    onChangeClip?: (index: number, patch: Record<string, unknown>) => void;
    onReorder?: (fromIndex: number, toIndex: number) => void;
  }>({ onChangeClip, onReorder });

  useEffect(() => {
    callbacksRef.current = { onChangeClip, onReorder };
  }, [onChangeClip, onReorder]);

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

  const timeline = useMemo(() => buildTimeline(effectiveClips), [effectiveClips]);
  const totalDuration = timeline.totalDuration;
  const clipCount = timeline.clips.length;
  const isEmpty = clipCount === 0;
  const selectedIndex =
    selectedKey === null ? -1 : timeline.clips.findIndex((clip) => clip.key === selectedKey);
  const selected: TimelineClip | null = selectedIndex >= 0 ? timeline.clips[selectedIndex] : null;
  const editable = Boolean(onChangeClip);

  const transitionName = typeof transition === "string" ? transition.trim() : "";
  const transitionLabel =
    transitionName && transitionName !== "cut"
      ? TRANSITION_LABELS[transitionName] ?? transitionName
      : "";
  const showTransition = clipCount > 1 && Boolean(transitionLabel);
  const playheadRatio = totalDuration > 0 ? clampValue(playhead / totalDuration, 0, 1) : 0;
  const ticks = useMemo(() => buildRulerTicks(totalDuration), [totalDuration]);
  const activeDragKind = trimDraft ? "trim" : reorderDrag ? "reorder" : null;

  // --- Playback loop: pure UI preview that advances (and loops) the playhead.
  useEffect(() => {
    if (!playing || totalDuration <= 0) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const delta = Math.max(0, (now - last) / 1000);
      last = now;
      let next = playheadRef.current + delta;
      if (next >= totalDuration) next = next % totalDuration;
      playheadRef.current = next;
      setPlayhead(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, totalDuration]);

  // Keep the playhead inside the timeline when clips are trimmed or removed.
  useEffect(() => {
    if (totalDuration <= 0) {
      if (playing) setPlaying(false);
      if (playheadRef.current !== 0) {
        playheadRef.current = 0;
        setPlayhead(0);
      }
      return;
    }
    if (playheadRef.current > totalDuration) {
      playheadRef.current = totalDuration;
      setPlayhead(totalDuration);
    }
  }, [totalDuration, playing]);

  // Drop a stale selection when its clip (or every clip) disappears.
  useEffect(() => {
    if (selectedKey !== null && !clips.some((clip) => clip.key === selectedKey)) {
      setSelectedKey(null);
    }
  }, [clips, selectedKey]);

  // If the clip being dragged disappears (e.g. an incoming edge is removed),
  // cancel the session instead of leaving a dangling capture/cursor.
  useEffect(() => {
    if (trimDraft && !clips.some((clip) => clip.key === trimDraft.key)) {
      const session = trimSessionRef.current;
      if (session?.commitTimer != null) clearTimeout(session.commitTimer);
      trimSessionRef.current = null;
      setTrimDraft(null);
    }
    if (reorderDrag && !clips.some((clip) => clip.key === reorderDrag.key)) {
      reorderSessionRef.current = null;
      setReorderDrag(null);
    }
  }, [clips, trimDraft, reorderDrag]);

  // Make it obvious that dragging is in progress, even when the pointer leaves the strip.
  useEffect(() => {
    if (!activeDragKind) return;
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = activeDragKind === "trim" ? "ew-resize" : "grabbing";
    document.body.style.userSelect = "none";
    return () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
    };
  }, [activeDragKind]);

  // Clear pending trim timers if the component unmounts mid-drag.
  useEffect(
    () => () => {
      const session = trimSessionRef.current;
      if (session?.commitTimer != null) clearTimeout(session.commitTimer);
      trimSessionRef.current = null;
      reorderSessionRef.current = null;
      seekSessionRef.current = null;
    },
    []
  );

  function movePlayhead(next: number) {
    const clamped = totalDuration > 0 ? clampValue(next, 0, totalDuration) : 0;
    playheadRef.current = clamped;
    setPlayhead(clamped);
  }

  function togglePlayback() {
    if (totalDuration <= 0) return;
    if (playing) {
      setPlaying(false);
      return;
    }
    if (playheadRef.current >= totalDuration - PLAYBACK_EPSILON) {
      playheadRef.current = 0;
      setPlayhead(0);
    }
    setPlaying(true);
  }

  function seekFromClientX(clientX: number) {
    const track = trackRef.current;
    if (!track || totalDuration <= 0) return;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = clampValue((clientX - rect.left) / rect.width, 0, 1);
    const next = ratio * totalDuration;
    playheadRef.current = next;
    setPlayhead(next);
  }

  function handleSeekPointerDown(event: ReactPointerEvent<HTMLElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (totalDuration <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    blurEditableFocus();
    setPlaying(false);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* pointer capture is a best-effort enhancement; direct pointer events still work */
    }
    seekSessionRef.current = { pointerId: event.pointerId };
    seekFromClientX(event.clientX);
  }

  function handleSeekPointerMove(event: ReactPointerEvent<HTMLElement>) {
    const session = seekSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    event.preventDefault();
    seekFromClientX(event.clientX);
  }

  function handleSeekPointerEnd(event: ReactPointerEvent<HTMLElement>) {
    const session = seekSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    seekSessionRef.current = null;
  }

  function handleSeekKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (totalDuration <= 0) return;
    const step = event.shiftKey ? 5 : 1;
    let next: number | null = null;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = playheadRef.current - step;
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") next = playheadRef.current + step;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = totalDuration;
    if (next === null) return;
    event.preventDefault();
    setPlaying(false);
    movePlayhead(next);
  }

  // --- Trimming -------------------------------------------------------------
  function computeTrimValue(session: TrimSession, clientX: number): number {
    const dx = clientX - session.startX;
    // Dragging maps output-timeline pixels to source seconds (speed-aware).
    const deltaSource = (dx / session.pxPerSecond) * session.speed;
    if (session.edge === "start") {
      return clampValue(
        roundToMilliseconds(session.startTrimStart + deltaSource),
        0,
        session.startTrimEnd - TIMELINE_MIN_CLIP_DURATION
      );
    }
    return clampValue(
      roundToMilliseconds(session.startTrimEnd + deltaSource),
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
    const callback = callbacksRef.current.onChangeClip ?? session.fallbackOnChange;
    callback(session.index, patch);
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

  function beginTrim(
    event: ReactPointerEvent<HTMLElement>,
    index: number,
    clip: TimelineClip,
    edge: TrimEdge
  ) {
    if (!onChangeClip || reorderSessionRef.current) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const track = trackRef.current;
    const rect = track?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || totalDuration <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    blurEditableFocus();
    setPlaying(false);
    setSelectedKey(clip.key);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* see handleSeekPointerDown */
    }
    const { normalized } = clip;
    const session: TrimSession = {
      pointerId: event.pointerId,
      key: clip.key,
      index,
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
      fallbackOnChange: onChangeClip
    };
    trimSessionRef.current = session;
    setTrimDraft({ key: clip.key, edge, value: session.lastValue });
  }

  function handleTrimPointerMove(event: ReactPointerEvent<HTMLElement>) {
    const session = trimSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    event.preventDefault();
    const nextValue = computeTrimValue(session, event.clientX);
    if (Math.abs(nextValue - session.lastValue) < 1e-9) return;
    session.lastValue = nextValue;
    session.pendingPatch = session.edge === "start" ? { trimStart: nextValue } : { trimEnd: nextValue };
    setTrimDraft({ key: session.key, edge: session.edge, value: nextValue });
    scheduleTrimCommit(session);
  }

  function handleTrimPointerEnd(event: ReactPointerEvent<HTMLElement>) {
    const session = trimSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    // Always flush the final value so the parent ends exactly where the UI shows it.
    commitTrimPending(session);
    trimSessionRef.current = null;
    setTrimDraft(null);
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      /* the browser may already have released capture */
    }
  }

  function handleTrimKeyDown(
    event: KeyboardEvent<HTMLElement>,
    index: number,
    clip: TimelineClip,
    edge: TrimEdge
  ) {
    if (!onChangeClip) return;
    const { normalized } = clip;
    const step = event.shiftKey ? 0.5 : 0.1;
    const current = edge === "start" ? normalized.trimStart : normalized.trimEnd;
    let next: number | null = null;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = current - step;
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") next = current + step;
    else if (event.key === "Home") {
      next = edge === "start" ? 0 : normalized.trimStart + TIMELINE_MIN_CLIP_DURATION;
    } else if (event.key === "End") {
      next = edge === "start" ? normalized.trimEnd - TIMELINE_MIN_CLIP_DURATION : normalized.sourceDuration;
    }
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    setPlaying(false);
    const rounded = roundToMilliseconds(next);
    const clamped =
      edge === "start"
        ? clampValue(rounded, 0, normalized.trimEnd - TIMELINE_MIN_CLIP_DURATION)
        : clampValue(
            rounded,
            normalized.trimStart + TIMELINE_MIN_CLIP_DURATION,
            normalized.sourceDuration
          );
    onChangeClip(index, edge === "start" ? { trimStart: clamped } : { trimEnd: clamped });
  }

  // --- Reordering -----------------------------------------------------------
  function computeReorderTarget(clientX: number, session: ReorderSession): number {
    const row = rowRef.current;
    if (!row) return session.targetIndex;
    const rect = row.getBoundingClientRect();
    if (rect.width <= 0 || session.totalDuration <= 0) return session.targetIndex;
    const ratio = clampValue((clientX - rect.left) / rect.width, 0, 1);
    const time = ratio * session.totalDuration;
    for (let index = 0; index < session.ends.length; index += 1) {
      if (time < session.ends[index] - 1e-9) return index;
    }
    return Math.max(0, session.ends.length - 1);
  }

  function beginReorder(event: ReactPointerEvent<HTMLButtonElement>, index: number, key: string) {
    if (!onReorder || trimSessionRef.current) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    blurEditableFocus();
    setPlaying(false);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* see handleSeekPointerDown */
    }
    const session: ReorderSession = {
      pointerId: event.pointerId,
      key,
      fromIndex: index,
      targetIndex: index,
      totalDuration,
      ends: timeline.clips.map((clip) => clip.end)
    };
    reorderSessionRef.current = session;
    setReorderDrag({ key, fromIndex: index, targetIndex: index });
  }

  function handleReorderPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const session = reorderSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    event.preventDefault();
    const target = computeReorderTarget(event.clientX, session);
    if (target === session.targetIndex) return;
    session.targetIndex = target;
    setReorderDrag({ key: session.key, fromIndex: session.fromIndex, targetIndex: target });
  }

  function handleReorderPointerEnd(event: ReactPointerEvent<HTMLButtonElement>, commit: boolean) {
    const session = reorderSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    reorderSessionRef.current = null;
    setReorderDrag(null);
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      /* the browser may already have released capture */
    }
    if (commit && session.targetIndex !== session.fromIndex) {
      const callback = callbacksRef.current.onReorder ?? onReorder;
      callback?.(session.fromIndex, session.targetIndex);
    }
  }

  // --- Property fields ------------------------------------------------------
  function commitClipField(index: number, field: ClipField, raw: number) {
    if (!onChangeClip || !Number.isFinite(raw)) return;
    const target = timeline.clips[index];
    if (!target) return;
    const { normalized } = target;
    let value: number;
    if (field === "trimStart") {
      value = clampValue(
        roundToMilliseconds(raw),
        0,
        normalized.trimEnd - TIMELINE_MIN_CLIP_DURATION
      );
    } else if (field === "trimEnd") {
      value = clampValue(
        roundToMilliseconds(raw),
        normalized.trimStart + TIMELINE_MIN_CLIP_DURATION,
        normalized.sourceDuration
      );
    } else if (field === "speed") {
      value = clampValue(roundToMilliseconds(raw), TIMELINE_MIN_SPEED, TIMELINE_MAX_SPEED);
    } else {
      value = clampValue(roundToMilliseconds(raw), 0, TIMELINE_MAX_VOLUME);
    }
    onChangeClip(index, { [field]: value });
  }

  // --- Empty state ----------------------------------------------------------
  if (isEmpty) {
    return (
      <div
        className={cn(
          compact
            ? "rounded-lg border border-dashed border-white/[0.08] bg-white/[0.012] px-2.5 py-3 text-center text-[9px] leading-4 text-[var(--subtle)]"
            : "rounded-xl border border-dashed border-white/[0.08] bg-white/[0.012] px-4 py-6 text-center",
          className
        )}
        aria-label="视频剪辑时间轴为空"
      >
        {compact ? null : (
          <Film className="mx-auto mb-2 size-4 text-[var(--subtle)]" aria-hidden="true" />
        )}
        <div className={compact ? "text-[9px]" : "text-[11px] text-[var(--muted)]"}>
          暂无视频片段，请先连接视频输入
        </div>
        {compact ? null : (
          <div className="mt-1 text-[9px] leading-4 text-[var(--subtle)]">
            连接视频节点后，可在此修剪入点、出点、速度与音量。
          </div>
        )}
      </div>
    );
  }

  // --- Compact preview (node card) ------------------------------------------
  if (compact) {
    return (
      <div
        className={cn(
          "nokey select-none rounded-lg border border-white/[0.065] bg-[#0d0f13]/70 p-2",
          className
        )}
        role="group"
        aria-label="视频剪辑时间轴预览"
        data-clip-timeline="compact"
      >
        <div className="flex items-center gap-1.5">
          <PlayPauseButton playing={playing} onToggle={togglePlayback} />
          <span className="min-w-0 flex-1 truncate text-[9px] font-medium text-[var(--muted-strong)]">
            剪辑预览
          </span>
          <span className="shrink-0 font-mono text-[8px] tabular-nums text-[var(--subtle)]">
            {formatClock(playhead, totalDuration)} / {formatClock(totalDuration, totalDuration)}
          </span>
        </div>
        <div
          ref={trackRef}
          role="slider"
          tabIndex={0}
          aria-label="时间轴播放进度，点击或拖动定位"
          aria-valuemin={0}
          aria-valuemax={Math.round(totalDuration * 100) / 100}
          aria-valuenow={Math.round(playhead * 100) / 100}
          aria-valuetext={`${formatClock(playhead, totalDuration)} / ${formatClock(totalDuration, totalDuration)}`}
          title="点击或拖动定位播放位置"
          onPointerDown={handleSeekPointerDown}
          onPointerMove={handleSeekPointerMove}
          onPointerUp={handleSeekPointerEnd}
          onPointerCancel={handleSeekPointerEnd}
          onLostPointerCapture={handleSeekPointerEnd}
          onKeyDown={handleSeekKeyDown}
          className="nodrag nowheel relative mt-1.5 flex h-6 w-full cursor-pointer touch-none overflow-hidden rounded-md border border-white/[0.07] bg-black/30 outline-none focus-visible:border-[var(--accent)]/50 focus-visible:ring-1 focus-visible:ring-[var(--accent)]/25"
        >
          {timeline.clips.map((clip, index) => {
            const thumbnail = typeof clip.thumbnailUrl === "string" ? clip.thumbnailUrl.trim() : "";
            return (
              <div
                key={clip.key}
                data-clip-key={clip.key}
                title={`片段 ${index + 1} · ${clip.label || `视频 ${index + 1}`} · ${formatSecondsShort(clip.normalized.duration)}`}
                className="relative h-full min-w-0 shrink-0 overflow-hidden"
                style={{
                  flexGrow: clip.normalized.duration,
                  flexBasis: 0,
                  background: BLOCK_TINTS[index % BLOCK_TINTS.length]
                }}
              >
                {thumbnail ? (
                  <img
                    src={thumbnail}
                    alt=""
                    aria-hidden="true"
                    draggable={false}
                    className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover opacity-60"
                  />
                ) : null}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/55 to-transparent"
                />
                <span className="pointer-events-none relative block truncate px-1 pt-0.5 font-mono text-[7px] leading-none text-white/75">
                  {index + 1}
                </span>
                {index < clipCount - 1 ? (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 right-0 w-px bg-black/60"
                  />
                ) : null}
              </div>
            );
          })}
          {showTransition
            ? timeline.clips.slice(0, -1).map((clip, index) => {
                const pct = totalDuration > 0 ? (clip.end / totalDuration) * 100 : 0;
                return (
                  <span
                    key={`compact-transition-${clip.key}`}
                    role="img"
                    aria-label={`片段 ${index + 1} 与 ${index + 2} 之间转场：${transitionLabel}`}
                    title={`转场：${transitionLabel}`}
                    className="pointer-events-none absolute top-1/2 z-10 size-1.5 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[1px] border border-[#0e1013] bg-[var(--accent)] shadow-[0_0_6px_rgba(198,255,74,.5)]"
                    style={{ left: `${pct}%` }}
                  />
                );
              })
            : null}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 z-20 w-px bg-[var(--accent)] shadow-[0_0_6px_rgba(198,255,74,.55)]"
            style={{ left: `${playheadRatio * 100}%` }}
          >
            <span className="absolute left-1/2 top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[1px] bg-[var(--accent)]" />
          </div>
        </div>
      </div>
    );
  }

  // --- Full editor ----------------------------------------------------------
  const roundedTotal = Math.round(totalDuration * 100) / 100;
  const roundedPlayhead = Math.round(playhead * 100) / 100;
  const ariaValueText = `${formatClock(playhead, totalDuration)} / ${formatClock(totalDuration, totalDuration)}`;

  return (
    <section
      className={cn(
        "nokey rounded-xl border border-white/[0.07] bg-white/[0.018] p-3 text-[var(--text)]",
        activeDragKind && "select-none",
        className
      )}
      aria-label="视频剪辑时间轴"
      data-clip-timeline="full"
    >
      {/* Header: title, clip count, transition hint, time readout, play/pause */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
          <span className="grid size-5 shrink-0 place-items-center rounded-md bg-[var(--accent)]/[0.08] text-[var(--accent)]">
            <Scissors className="size-3" aria-hidden="true" />
          </span>
          <span className="text-[10px] font-medium text-[var(--muted-strong)]">剪辑时间轴</span>
          <span className="font-mono text-[9px] tabular-nums text-[var(--subtle)]">
            {clipCount} 段 · {formatTimelineTime(totalDuration)}
          </span>
          {showTransition ? (
            <span
              className="inline-flex items-center gap-1 rounded-full border border-[var(--accent)]/20 bg-[var(--accent)]/[0.05] px-1.5 py-0.5 text-[8px] leading-none text-[var(--accent)]"
              title={`片段间转场：${transitionLabel}（由节点配置控制）`}
            >
              <Sparkles className="size-2" aria-hidden="true" />
              {transitionLabel}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="font-mono text-[9px] tabular-nums text-[var(--muted)]">
            {formatClock(playhead, totalDuration)} / {formatClock(totalDuration, totalDuration)}
          </span>
          <div
            className="inline-flex items-center gap-0.5 rounded-md border border-white/[0.07] bg-white/[0.02] p-0.5"
            role="group"
            aria-label="时间线缩放"
            title="放大后可横向滚动，精确修剪与排序片段"
          >
            <button
              type="button"
              title="缩小时间线"
              aria-label="缩小时间线"
              disabled={zoom <= TIMELINE_MIN_ZOOM}
              onClick={() => setZoom((value) => Math.max(TIMELINE_MIN_ZOOM, Math.round((value - TIMELINE_ZOOM_STEP) * 100) / 100))}
              className={MINI_BUTTON_CLASS}
              data-testid="timeline-zoom-out"
            >
              <ZoomOut className="size-3" aria-hidden="true" />
            </button>
            <button
              type="button"
              title="重置时间线缩放"
              aria-label="重置时间线缩放"
              onClick={() => setZoom(TIMELINE_MIN_ZOOM)}
              className="min-w-9 rounded px-1 py-0.5 text-center font-mono text-[9px] tabular-nums text-[var(--muted)] outline-none transition hover:bg-white/[0.06] hover:text-white focus-visible:ring-1 focus-visible:ring-[var(--accent)]/50"
              data-testid="timeline-zoom-reset"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              title="放大时间线"
              aria-label="放大时间线"
              disabled={zoom >= TIMELINE_MAX_ZOOM}
              onClick={() => setZoom((value) => Math.min(TIMELINE_MAX_ZOOM, Math.round((value + TIMELINE_ZOOM_STEP) * 100) / 100))}
              className={MINI_BUTTON_CLASS}
              data-testid="timeline-zoom-in"
            >
              <ZoomIn className="size-3" aria-hidden="true" />
            </button>
          </div>
          <PlayPauseButton playing={playing} onToggle={togglePlayback} />
        </div>
      </div>

      {/* Timeline: ruler + proportional clip blocks + overlay playhead */}
      <div className="scrollbar-thin mt-2 overflow-x-auto overflow-y-hidden pb-1.5" data-timeline-scroll="true">
      <div
        className="relative select-none"
        style={{ width: `${zoom * 100}%`, minWidth: "100%" }}
        data-timeline-content="true"
      >
      <div ref={trackRef} className="relative h-6 select-none">
        <div
          role="slider"
          tabIndex={0}
          aria-label="时间标尺，点击或拖动定位播放头"
          aria-valuemin={0}
          aria-valuemax={roundedTotal}
          aria-valuenow={roundedPlayhead}
          aria-valuetext={ariaValueText}
          title="点击或拖动定位播放头"
          onPointerDown={handleSeekPointerDown}
          onPointerMove={handleSeekPointerMove}
          onPointerUp={handleSeekPointerEnd}
          onPointerCancel={handleSeekPointerEnd}
          onLostPointerCapture={handleSeekPointerEnd}
          onKeyDown={handleSeekKeyDown}
          className="relative h-6 cursor-pointer touch-none rounded-sm outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]/30"
          data-timeline-ruler="true"
        >
          {ticks.map((tick, tickIndex) => {
            const pct = totalDuration > 0 ? (tick.time / totalDuration) * 100 : 0;
            const alignClass =
              tickIndex === 0
                ? ""
                : Math.abs(tick.time - totalDuration) < 1e-6
                  ? "-translate-x-full"
                  : "-translate-x-1/2";
            return (
              <div
                key={`${tick.time}-${tickIndex}`}
                className={cn("pointer-events-none absolute top-0 flex flex-col", alignClass)}
                style={{ left: `${pct}%` }}
              >
                <span className="h-1.5 w-px bg-white/20" aria-hidden="true" />
                <span className="mt-0.5 whitespace-nowrap font-mono text-[8px] leading-none tabular-nums text-[var(--subtle)]">
                  {formatRulerLabel(tick.time, tick.step, totalDuration)}
                </span>
              </div>
            );
          })}
        </div>

        <div
          ref={rowRef}
          className="relative mt-1.5 flex h-[72px] w-full items-stretch"
          data-timeline-row="true"
        >
          {timeline.clips.map((clip, index) => {
            const { normalized } = clip;
            const isSelected = clip.key === selectedKey;
            const isTrimming = trimDraft?.key === clip.key;
            const isDragging = reorderDrag?.key === clip.key;
            const isDropTarget =
              reorderDrag !== null &&
              reorderDrag.key !== clip.key &&
              reorderDrag.targetIndex === index &&
              reorderDrag.targetIndex !== reorderDrag.fromIndex;
            const thumbnail = typeof clip.thumbnailUrl === "string" ? clip.thumbnailUrl.trim() : "";
            const displayLabel = clip.label || `视频 ${index + 1}`;
            const durationLabel = formatSecondsShort(normalized.duration);
            const showSpeed = Math.abs(normalized.speed - 1) > 0.001;

            return (
              <div
                key={clip.key}
                data-clip-key={clip.key}
                data-clip-index={index}
                className={cn(
                  "relative min-w-0 shrink-0",
                  isDragging && "opacity-45",
                  isDropTarget && "z-10"
                )}
                style={{ flexGrow: normalized.duration, flexBasis: 0 }}
              >
                <button
                  type="button"
                  onClick={() => setSelectedKey(clip.key)}
                  aria-label={`选择片段 ${index + 1}：${displayLabel}`}
                  aria-pressed={isSelected}
                  title={`片段 ${index + 1} · ${displayLabel} · 成片 ${durationLabel}${isSelected ? "" : "（点击编辑）"}`}
                  className={cn(
                    "group/clip relative block h-[72px] w-full min-w-0 cursor-pointer overflow-hidden rounded-md border text-left outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50",
                    isSelected
                      ? "border-[var(--accent)]/65 shadow-[inset_0_0_0_1px_rgba(198,255,74,.16),0_0_18px_rgba(198,255,74,.08)]"
                      : "border-white/[0.08] hover:border-white/[0.22]",
                    isDropTarget && "border-[var(--accent)]/80 ring-1 ring-inset ring-[var(--accent)]/60",
                    isDragging && "border-dashed border-[var(--accent)]/60"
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
                      className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover opacity-60"
                    />
                  ) : null}
                  <span
                    aria-hidden="true"
                    className={cn(
                      "pointer-events-none absolute inset-0 bg-gradient-to-t",
                      thumbnail ? "from-black/85 via-black/35 to-black/10" : "from-black/40 via-transparent to-transparent"
                    )}
                  />
                  <span
                    className={cn(
                      "pointer-events-none absolute inset-x-0 top-0 flex items-center gap-1 px-2 pt-1.5",
                      onReorder && "pr-7"
                    )}
                  >
                    <span
                      className={cn(
                        "shrink-0 rounded px-1 py-px font-mono text-[8px] font-semibold leading-none",
                        isSelected
                          ? "bg-[var(--accent)] text-[#10130c]"
                          : "bg-black/45 text-[var(--accent)]/90"
                      )}
                    >
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[10px] font-medium leading-none text-white/90 drop-shadow-[0_1px_2px_rgba(0,0,0,.8)]">
                      {displayLabel}
                    </span>
                  </span>
                  <span className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 px-2 pb-1.5 font-mono text-[8px] leading-none text-white/75">
                    <span className="shrink-0 tabular-nums" title={`成片时长 ${formatFineSeconds(normalized.duration)}`}>
                      {durationLabel}
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      {normalized.muted ? (
                        <VolumeX
                          className="size-2.5 text-amber-300/90"
                          aria-hidden="true"
                        />
                      ) : null}
                      {showSpeed ? (
                        <span className="rounded bg-black/40 px-1 py-px text-[7px] tabular-nums text-white/80">
                          {Number(normalized.speed.toFixed(2))}×
                        </span>
                      ) : null}
                    </span>
                  </span>
                </button>

                {isTrimming && trimDraft ? (
                  <span className="pointer-events-none absolute left-1/2 top-1.5 z-40 -translate-x-1/2 whitespace-nowrap rounded border border-[var(--accent)]/40 bg-[#0c0e12]/95 px-1.5 py-0.5 font-mono text-[8px] leading-none text-[var(--accent)] shadow-[0_4px_14px_rgba(0,0,0,.5)]">
                    {trimDraft.edge === "start" ? "入 " : "出 "}
                    {formatFineSeconds(trimDraft.value)}
                  </span>
                ) : null}

                {editable ? (
                  <>
                    <div
                      role="slider"
                      tabIndex={0}
                      data-trim-handle="start"
                      aria-label={`片段 ${index + 1} 入点修剪`}
                      aria-orientation="horizontal"
                      aria-valuemin={0}
                      aria-valuemax={
                        Math.round(
                          Math.max(0, normalized.trimEnd - TIMELINE_MIN_CLIP_DURATION) * 1000
                        ) / 1000
                      }
                      aria-valuenow={Math.round(normalized.trimStart * 1000) / 1000}
                      aria-valuetext={`入点 ${formatFineSeconds(normalized.trimStart)}`}
                      title={`拖动修剪片段 ${index + 1} 入点（方向键微调）`}
                      onPointerDown={(event) => beginTrim(event, index, clip, "start")}
                      onPointerMove={handleTrimPointerMove}
                      onPointerUp={handleTrimPointerEnd}
                      onPointerCancel={handleTrimPointerEnd}
                      onLostPointerCapture={handleTrimPointerEnd}
                      onKeyDown={(event) => handleTrimKeyDown(event, index, clip, "start")}
                      onClick={(event) => event.stopPropagation()}
                      className={cn(
                        "group/trim absolute inset-y-0 left-0 z-20 flex w-3.5 cursor-ew-resize touch-none items-center justify-center outline-none",
                        isSelected || isTrimming
                          ? "bg-[var(--accent)]/[0.12]"
                          : "bg-transparent hover:bg-white/[0.08]",
                        "focus-visible:bg-[var(--accent)]/[0.16]"
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "block h-7 w-[4px] rounded-full transition-colors",
                          isSelected || isTrimming
                            ? "bg-[var(--accent)] shadow-[0_0_6px_rgba(198,255,74,.55)]"
                            : "bg-white/25 group-hover/trim:bg-white/60"
                        )}
                      />
                    </div>

                    <div
                      role="slider"
                      tabIndex={0}
                      data-trim-handle="end"
                      aria-label={`片段 ${index + 1} 出点修剪`}
                      aria-orientation="horizontal"
                      aria-valuemin={
                        Math.round((normalized.trimStart + TIMELINE_MIN_CLIP_DURATION) * 1000) / 1000
                      }
                      aria-valuemax={Math.round(normalized.sourceDuration * 1000) / 1000}
                      aria-valuenow={Math.round(normalized.trimEnd * 1000) / 1000}
                      aria-valuetext={`出点 ${formatFineSeconds(normalized.trimEnd)}`}
                      title={`拖动修剪片段 ${index + 1} 出点（方向键微调）`}
                      onPointerDown={(event) => beginTrim(event, index, clip, "end")}
                      onPointerMove={handleTrimPointerMove}
                      onPointerUp={handleTrimPointerEnd}
                      onPointerCancel={handleTrimPointerEnd}
                      onLostPointerCapture={handleTrimPointerEnd}
                      onKeyDown={(event) => handleTrimKeyDown(event, index, clip, "end")}
                      onClick={(event) => event.stopPropagation()}
                      className={cn(
                        "group/trim absolute inset-y-0 right-0 z-20 flex w-3.5 cursor-ew-resize touch-none items-center justify-center outline-none",
                        isSelected || isTrimming
                          ? "bg-[var(--accent)]/[0.12]"
                          : "bg-transparent hover:bg-white/[0.08]",
                        "focus-visible:bg-[var(--accent)]/[0.16]"
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "block h-7 w-[4px] rounded-full transition-colors",
                          isSelected || isTrimming
                            ? "bg-[var(--accent)] shadow-[0_0_6px_rgba(198,255,74,.55)]"
                            : "bg-white/25 group-hover/trim:bg-white/60"
                        )}
                      />
                    </div>
                  </>
                ) : null}

                {onReorder ? (
                  <button
                    type="button"
                    data-reorder-handle="true"
                    aria-label={`拖动排序片段 ${index + 1}`}
                    title={`按住拖动排序片段 ${index + 1}`}
                    onPointerDown={(event) => beginReorder(event, index, clip.key)}
                    onPointerMove={handleReorderPointerMove}
                    onPointerUp={(event) => handleReorderPointerEnd(event, true)}
                    onPointerCancel={(event) => handleReorderPointerEnd(event, false)}
                    onLostPointerCapture={(event) => handleReorderPointerEnd(event, true)}
                    onClick={(event) => event.stopPropagation()}
                    onDragStart={(event) => event.preventDefault()}
                    className="absolute right-3 top-1 z-30 grid size-5 cursor-grab touch-none place-items-center rounded border border-white/[0.08] bg-black/45 text-white/55 outline-none backdrop-blur-sm transition hover:border-[var(--accent)]/35 hover:text-[var(--accent)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]/50 active:cursor-grabbing"
                  >
                    <GripVertical className="size-2.5" aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            );
          })}

          {showTransition ? (
            <div className="pointer-events-none absolute inset-0 z-20">
              {timeline.clips.slice(0, -1).map((clip, index) => {
                const pct = totalDuration > 0 ? (clip.end / totalDuration) * 100 : 0;
                return (
                  <span
                    key={`transition-${clip.key}`}
                    role="img"
                    aria-label={`片段 ${index + 1} 与 ${index + 2} 之间转场：${transitionLabel}`}
                    title={`转场：${transitionLabel}`}
                    className="absolute top-1 grid size-4 -translate-x-1/2 place-items-center rounded-full border border-[var(--accent)]/45 bg-[#0d0f13] text-[var(--accent)] shadow-[0_2px_8px_rgba(0,0,0,.45)]"
                    style={{ left: `${pct}%` }}
                  >
                    <Sparkles className="size-2.5" aria-hidden="true" />
                  </span>
                );
              })}
            </div>
          ) : null}
        </div>

        {/* Playhead: spans ruler + blocks; only the knob receives pointer events. */}
        <div
          className="pointer-events-none absolute top-0 bottom-0 z-30"
          style={{ left: `${playheadRatio * 100}%` }}
        >
          <span
            aria-hidden="true"
            className="absolute inset-y-0 -left-px w-0.5 rounded-full bg-[var(--accent)] shadow-[0_0_10px_rgba(198,255,74,.6)]"
          />
          <button
            type="button"
            data-playhead="true"
            aria-label="播放头，拖动以定位"
            title="拖动播放头"
            onPointerDown={handleSeekPointerDown}
            onPointerMove={handleSeekPointerMove}
            onPointerUp={handleSeekPointerEnd}
            onPointerCancel={handleSeekPointerEnd}
            onLostPointerCapture={handleSeekPointerEnd}
            className="pointer-events-auto absolute -top-1 left-1/2 grid size-4 -translate-x-1/2 cursor-ew-resize touch-none place-items-center rounded-full border border-[var(--accent)]/70 bg-[#10130c] text-[var(--accent)] shadow-[0_0_0_2px_rgba(10,12,8,.8)] outline-none transition hover:bg-[var(--accent)]/15 focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40"
          >
            <span aria-hidden="true" className="block size-1.5 rotate-45 rounded-[1px] bg-[var(--accent)]" />
          </button>
        </div>
      </div>
      </div>
      </div>

      {/* Usage hint / live reorder status */}
      <div className="mt-2 flex min-h-[14px] flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[9px] leading-4 text-[var(--subtle)]">
        {reorderDrag ? (
          <span className="text-[var(--accent)]" role="status" aria-live="polite">
            {reorderDrag.targetIndex === reorderDrag.fromIndex
              ? "拖动到其他片段位置以调整顺序"
              : `松开以移动到第 ${reorderDrag.targetIndex + 1} 段`}
          </span>
        ) : (
          <span>
            {editable
              ? "拖动片段左右边缘修剪入点 / 出点，方向键可微调"
              : "只读预览 · 传入 onChangeClip 后可修剪片段"}
          </span>
        )}
        {onReorder && clipCount > 1 && !reorderDrag ? (
          <span className="shrink-0">拖动片段右上角把手排序，或选中后上移 / 下移</span>
        ) : null}
      </div>

      {/* Selected clip properties */}
      {selected ? (
        <div
          className="mt-2.5 rounded-lg border border-white/[0.065] bg-black/20 p-2.5"
          aria-label={`片段 ${selectedIndex + 1} 属性`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="grid h-4 min-w-4 shrink-0 place-items-center rounded bg-[var(--accent)]/10 px-1 font-mono text-[8px] font-semibold leading-none text-[var(--accent)]">
                {String(selectedIndex + 1).padStart(2, "0")}
              </span>
              <span className="truncate text-[10px] font-medium text-[var(--muted-strong)]">
                {selected.label || `视频 ${selectedIndex + 1}`}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {onReorder && clipCount > 1 ? (
                <>
                  <button
                    type="button"
                    title="上移片段"
                    aria-label="上移片段"
                    disabled={selectedIndex <= 0}
                    onClick={() => onReorder(selectedIndex, selectedIndex - 1)}
                    className={MINI_BUTTON_CLASS}
                  >
                    <ArrowUp className="size-3" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    title="下移片段"
                    aria-label="下移片段"
                    disabled={selectedIndex >= clipCount - 1}
                    onClick={() => onReorder(selectedIndex, selectedIndex + 1)}
                    className={MINI_BUTTON_CLASS}
                  >
                    <ArrowDown className="size-3" aria-hidden="true" />
                  </button>
                </>
              ) : null}
              <button
                type="button"
                title="取消选中片段"
                aria-label="取消选中片段"
                onClick={() => setSelectedKey(null)}
                className={MINI_BUTTON_CLASS}
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="mt-2 grid grid-cols-4 gap-1.5">
            <ClipNumberField
              key={`${selected.key}-trimStart`}
              label="入点 s"
              value={selected.normalized.trimStart}
              min={0}
              max={Math.max(0, selected.normalized.trimEnd - TIMELINE_MIN_CLIP_DURATION)}
              step={0.1}
              disabled={!editable}
              onCommit={(value) => commitClipField(selectedIndex, "trimStart", value)}
              onClear={() => commitClipField(selectedIndex, "trimStart", 0)}
            />
            <ClipNumberField
              key={`${selected.key}-trimEnd`}
              label="出点 s"
              value={selected.normalized.trimEnd}
              min={selected.normalized.trimStart + TIMELINE_MIN_CLIP_DURATION}
              max={selected.normalized.sourceDuration}
              step={0.1}
              disabled={!editable}
              onCommit={(value) => commitClipField(selectedIndex, "trimEnd", value)}
              onClear={() => commitClipField(selectedIndex, "trimEnd", selected.normalized.sourceDuration)}
            />
            <ClipNumberField
              key={`${selected.key}-speed`}
              label="速度 ×"
              value={selected.normalized.speed}
              min={TIMELINE_MIN_SPEED}
              max={TIMELINE_MAX_SPEED}
              step={0.05}
              disabled={!editable}
              onCommit={(value) => commitClipField(selectedIndex, "speed", value)}
            />
            <ClipNumberField
              key={`${selected.key}-volume`}
              label="音量 ×"
              value={selected.normalized.volume}
              min={0}
              max={TIMELINE_MAX_VOLUME}
              step={0.05}
              disabled={!editable}
              onCommit={(value) => commitClipField(selectedIndex, "volume", value)}
            />
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <label className="inline-flex items-center gap-1.5 text-[9px] text-[var(--muted)]">
              <input
                type="checkbox"
                checked={selected.normalized.muted}
                disabled={!editable}
                title="静音本段音轨"
                aria-label="静音本段"
                onChange={(event) => onChangeClip?.(selectedIndex, { muted: event.target.checked })}
                className="size-3 accent-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
              />
              静音本段
              {selected.normalized.muted ? (
                <span className="text-amber-300/85">（导出时将忽略本段音轨）</span>
              ) : null}
            </label>
            <span className="shrink-0 font-mono text-[8px] tabular-nums text-[var(--subtle)]">
              源 {formatSecondsShort(selected.normalized.sourceDuration)} · 成片{" "}
              {formatSecondsShort(selected.normalized.duration)}
            </span>
          </div>

          {!editable ? (
            <div className="mt-1.5 text-[8px] leading-4 text-[var(--subtle)]">
              当前为只读预览，接入 onChangeClip 后可编辑片段参数。
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
});
