/**
 * Pure editing operations for the full-screen video workbench.
 *
 * Workbench clips are persisted in `node.data.config.clips` with an explicit
 * `sourceIndex` per segment. That lets one incoming video be split or
 * duplicated into multiple timeline segments, reordered, or temporarily
 * omitted from the cut without rewriting the workflow graph. `worker/engine.ts`
 * resolves the same source indices through `resolveClipSourceIndices()`.
 */
import {
  buildTimeline,
  hasExplicitClipSources,
  normalizeClip,
  reorderList,
  TIMELINE_DEFAULT_SOURCE_DURATION,
  TIMELINE_MAX_SPEED,
  TIMELINE_MAX_VOLUME,
  TIMELINE_MIN_CLIP_DURATION,
  TIMELINE_MIN_SPEED,
  type BuiltTimeline,
  type TimelineClip,
  type TimelineClipItem
} from "./timeline";

export type WorkbenchMedia = {
  key: string;
  sourceIndex: number;
  label: string;
  durationSeconds: number;
  thumbnailUrl?: string | null;
  previewUrl?: string | null;
  edgeId?: string;
  sourceId?: string;
  sourceNodeType?: string;
  variantIndex?: number;
  variantCount?: number;
};

export type WorkbenchClip = Record<string, unknown> & {
  id: string;
  sourceIndex: number;
  trimStart: number;
  trimEnd: number;
  speed: number;
  volume: number;
  muted: boolean;
};

export type SplitWorkbenchClipResult = {
  clips: WorkbenchClip[];
  firstId: string;
  secondId: string;
  splitAtSource: number;
  timelineTime: number;
};

export type DuplicateWorkbenchClipResult = {
  clips: WorkbenchClip[];
  duplicatedId: string;
};

export type AppendMediaClipResult = {
  clips: WorkbenchClip[];
  clipId: string;
};

let clipIdCounter = 0;

/** Stable-enough unique id for a new timeline segment (browser + node). */
export function createWorkbenchClipId(): string {
  clipIdCounter += 1;
  return `clip-${Date.now().toString(36)}-${clipIdCounter.toString(36)}`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function roundMilliseconds(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function safeSourceIndex(value: unknown, mediaCount: number): number | null {
  const parsed = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof parsed !== "number" || !Number.isInteger(parsed) || parsed < 0 || parsed >= mediaCount) return null;
  return parsed;
}

function uniqueId(base: string, used: Set<string>): string {
  const safeBase = base.trim() || "clip";
  let candidate = safeBase;
  let suffix = 2;
  while (used.has(candidate)) {
    candidate = `${safeBase}-${suffix}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

function normalizeSegment(
  raw: Record<string, unknown>,
  id: string,
  sourceIndex: number,
  sourceDuration: number
): WorkbenchClip {
  const normalized = normalizeClip({
    key: id,
    label: "",
    sourceDuration,
    config: raw
  });
  return {
    ...raw,
    id,
    sourceIndex,
    trimStart: normalized.trimStart,
    trimEnd: normalized.trimEnd,
    speed: normalized.speed,
    volume: normalized.volume,
    muted: normalized.muted
  };
}

/**
 * Turn raw persisted clips into edit-ready explicit segments.
 *
 * Legacy positional clips are materialized to cover every incoming video by
 * default (matching the historical inspector). Explicit clips keep their
 * ordering/source mapping and skip malformed/out-of-range entries.
 */
export function normalizeWorkbenchClips(rawClips: unknown, media: WorkbenchMedia[]): WorkbenchClip[] {
  const list = Array.isArray(rawClips) ? rawClips : [];
  if (!media.length) return [];
  const byIndex = new Map(media.map((item) => [item.sourceIndex, item]));
  const used = new Set<string>();
  const result: WorkbenchClip[] = [];

  if (!hasExplicitClipSources(list)) {
    for (let index = 0; index < media.length; index += 1) {
      const item = media[index];
      const raw = isRecord(list[index]) ? list[index] : {};
      const baseId = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : `clip-${item.key}`;
      const id = uniqueId(baseId, used);
      result.push(normalizeSegment(raw, id, item.sourceIndex, item.durationSeconds));
    }
    return result;
  }

  for (let index = 0; index < list.length; index += 1) {
    const raw = list[index];
    if (!isRecord(raw)) continue;
    const sourceIndex = safeSourceIndex(raw.sourceIndex, media.length);
    if (sourceIndex === null) continue;
    const item = byIndex.get(sourceIndex);
    if (!item) continue;
    const baseId = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : `clip-${sourceIndex}-${index}`;
    const id = uniqueId(baseId, used);
    result.push(normalizeSegment(raw, id, sourceIndex, item.durationSeconds));
  }
  return result;
}

/** Build the laid-out timeline consumed by the preview, timeline UI and tests. */
export function buildWorkbenchTimeline(clips: WorkbenchClip[], media: WorkbenchMedia[]): BuiltTimeline {
  const byIndex = new Map(media.map((item) => [item.sourceIndex, item]));
  const items: TimelineClipItem[] = clips.map((clip) => {
    const source = byIndex.get(clip.sourceIndex);
    return {
      key: clip.id,
      label: source?.label ?? `素材 ${clip.sourceIndex + 1}`,
      sourceDuration: source?.durationSeconds ?? TIMELINE_DEFAULT_SOURCE_DURATION,
      thumbnailUrl: source?.thumbnailUrl ?? null,
      previewUrl: source?.previewUrl ?? null,
      sourceIndex: clip.sourceIndex,
      config: clip
    };
  });
  return buildTimeline(items);
}

/**
 * Estimate the rendered duration for the global transition setting.
 *
 * The browser timeline lays clips end-to-end so trimming and the playhead stay
 * simple; the ffmpeg renderer overlaps adjacent clips for non-cut transitions.
 * Mirrors `worker/engine.ts` so the workbench can show the effective export
 * duration instead of silently over-reporting by the overlap total.
 */
export function estimateWorkbenchExportDuration(
  built: BuiltTimeline,
  transition: string | undefined,
  transitionDuration: number
): number {
  if (!built.clips.length) return 0;
  if (!transition || transition === "cut" || built.clips.length < 2) return built.totalDuration;
  // Match the worker's `clamp(Number(clip.transitionDuration) || 0.4, .05, 3)`:
  // a missing or zero value falls back to 0.4s rather than 0.05s.
  const requested = clamp(
    Number.isFinite(transitionDuration) && transitionDuration ? transitionDuration : 0.4,
    0.05,
    3
  );
  let overlap = 0;
  for (let index = 1; index < built.clips.length; index += 1) {
    overlap += Math.min(
      requested,
      built.clips[index - 1].normalized.duration / 2,
      built.clips[index].normalized.duration / 2
    );
  }
  return Math.max(0, built.totalDuration - overlap);
}

/** Return the active clip for a playhead time; exact boundaries belong to the next clip. */
export function findWorkbenchClipAtTime(
  built: BuiltTimeline,
  time: number
): { clip: TimelineClip; index: number; localTime: number } | null {
  if (!built.clips.length) return null;
  const safeTime = clamp(Number.isFinite(time) ? time : 0, 0, built.totalDuration);
  for (let index = 0; index < built.clips.length; index += 1) {
    const clip = built.clips[index];
    if (safeTime < clip.end - 1e-9 || index === built.clips.length - 1) {
      return { clip, index, localTime: clamp(safeTime - clip.start, 0, clip.normalized.duration) };
    }
  }
  return null;
}

function mediaDurationForClip(clip: WorkbenchClip, media: WorkbenchMedia[]): number {
  return media.find((item) => item.sourceIndex === clip.sourceIndex)?.durationSeconds ?? clip.trimEnd ?? TIMELINE_DEFAULT_SOURCE_DURATION;
}

/** Apply a patch to one clip and re-clamp all timing values. */
export function updateWorkbenchClip(
  clips: WorkbenchClip[],
  clipId: string,
  patch: Record<string, unknown>,
  media: WorkbenchMedia[]
): WorkbenchClip[] {
  const index = clips.findIndex((clip) => clip.id === clipId);
  if (index < 0) return clips.slice();
  const current = clips[index];
  const merged: Record<string, unknown> = {
    ...current,
    ...patch,
    id: current.id,
    sourceIndex: current.sourceIndex
  };
  const updated = normalizeSegment(merged, current.id, current.sourceIndex, mediaDurationForClip(current, media));
  const next = clips.slice();
  next[index] = updated;
  return next;
}

/**
 * Split the clip under the playhead into two segments sharing one source.
 * Refuses cuts within one minimum frame of either edge.
 */
export function splitWorkbenchClipAtTime(
  clips: WorkbenchClip[],
  time: number,
  media: WorkbenchMedia[],
  idFactory: () => string = createWorkbenchClipId
): SplitWorkbenchClipResult | null {
  const built = buildWorkbenchTimeline(clips, media);
  const hit = findWorkbenchClipAtTime(built, time);
  if (!hit) return null;
  const { normalized } = hit.clip;
  if (hit.localTime <= TIMELINE_MIN_CLIP_DURATION + 1e-6) return null;
  if (normalized.duration - hit.localTime <= TIMELINE_MIN_CLIP_DURATION + 1e-6) return null;
  const sourceSplit = roundMilliseconds(normalized.trimStart + hit.localTime * normalized.speed);
  if (sourceSplit < normalized.trimStart + TIMELINE_MIN_CLIP_DURATION - 1e-6) return null;
  if (sourceSplit > normalized.trimEnd - TIMELINE_MIN_CLIP_DURATION + 1e-6) return null;
  if (Math.abs(sourceSplit - normalized.trimStart) < TIMELINE_MIN_CLIP_DURATION - 1e-6) return null;
  if (Math.abs(normalized.trimEnd - sourceSplit) < TIMELINE_MIN_CLIP_DURATION - 1e-6) return null;

  const source = media.find((item) => item.sourceIndex === hit.clip.sourceIndex);
  const sourceDuration = source?.durationSeconds ?? normalized.sourceDuration;
  const original = clips[hit.index];
  const secondId = idFactory();
  if (!secondId || secondId === original.id) return null;
  const first = normalizeSegment({ ...original, trimEnd: sourceSplit }, original.id, original.sourceIndex, sourceDuration);
  const second = normalizeSegment({ ...original, trimStart: sourceSplit, id: secondId }, secondId, original.sourceIndex, sourceDuration);
  if (first.trimEnd - first.trimStart < TIMELINE_MIN_CLIP_DURATION - 1e-6) return null;
  if (second.trimEnd - second.trimStart < TIMELINE_MIN_CLIP_DURATION - 1e-6) return null;
  const next = clips.slice();
  next.splice(hit.index, 1, first, second);
  return {
    clips: next,
    firstId: first.id,
    secondId: second.id,
    splitAtSource: sourceSplit,
    timelineTime: hit.clip.start + (first.trimEnd - first.trimStart) / first.speed
  };
}

/** Insert a copy of a clip directly after itself and return the new id. */
export function duplicateWorkbenchClip(
  clips: WorkbenchClip[],
  clipId: string,
  media: WorkbenchMedia[],
  idFactory: () => string = createWorkbenchClipId
): DuplicateWorkbenchClipResult | null {
  const index = clips.findIndex((clip) => clip.id === clipId);
  if (index < 0) return null;
  const original = clips[index];
  let duplicatedId = idFactory();
  let guard = 0;
  while ((!duplicatedId || clips.some((clip) => clip.id === duplicatedId)) && guard < 5) {
    duplicatedId = idFactory();
    guard += 1;
  }
  if (!duplicatedId || clips.some((clip) => clip.id === duplicatedId)) return null;
  const duplicated = normalizeSegment(
    { ...original, id: duplicatedId },
    duplicatedId,
    original.sourceIndex,
    mediaDurationForClip(original, media)
  );
  const next = clips.slice();
  next.splice(index + 1, 0, duplicated);
  return { clips: next, duplicatedId };
}

/** Remove one segment; the following clips close the gap (the renderer concatenates clips). */
export function removeWorkbenchClip(clips: WorkbenchClip[], clipId: string): WorkbenchClip[] {
  if (!clips.some((clip) => clip.id === clipId)) return clips.slice();
  return clips.filter((clip) => clip.id !== clipId);
}

/** Reorder clips left/right without touching incoming graph edges. */
export function reorderWorkbenchClips(clips: WorkbenchClip[], fromIndex: number, toIndex: number): WorkbenchClip[] {
  return reorderList(clips, fromIndex, toIndex);
}

/** Move a clip to a new index, by id. */
export function moveWorkbenchClip(clips: WorkbenchClip[], clipId: string, toIndex: number): WorkbenchClip[] {
  const fromIndex = clips.findIndex((clip) => clip.id === clipId);
  if (fromIndex < 0) return clips.slice();
  return reorderList(clips, fromIndex, toIndex);
}

/** Add one incoming media source as a fresh segment at the end of the sequence. */
export function appendWorkbenchClipFromMedia(
  clips: WorkbenchClip[],
  mediaItem: WorkbenchMedia,
  media: WorkbenchMedia[],
  idFactory: () => string = createWorkbenchClipId
): AppendMediaClipResult | null {
  const source = media.find((item) => item.sourceIndex === mediaItem.sourceIndex);
  if (!source) return null;
  const clipId = idFactory();
  if (!clipId || clips.some((clip) => clip.id === clipId)) return null;
  const sourceDuration = Math.max(TIMELINE_MIN_CLIP_DURATION, Number(source.durationSeconds) || TIMELINE_DEFAULT_SOURCE_DURATION);
  const clip = normalizeSegment(
    {
      id: clipId,
      sourceIndex: source.sourceIndex,
      trimStart: 0,
      trimEnd: sourceDuration,
      speed: 1,
      volume: 1,
      muted: false
    },
    clipId,
    source.sourceIndex,
    sourceDuration
  );
  return { clips: [...clips, clip], clipId };
}

/**
 * Set a clip's in/out point to the current playhead (must be inside that clip).
 * Useful for J/K/L-style rough cutting in the workbench.
 */
export function setWorkbenchClipTrimAtPlayhead(
  clips: WorkbenchClip[],
  clipId: string,
  playhead: number,
  edge: "start" | "end",
  media: WorkbenchMedia[]
): WorkbenchClip[] | null {
  const built = buildWorkbenchTimeline(clips, media);
  const hit = built.clips.find((clip) => clip.key === clipId);
  if (!hit) return null;
  if (playhead < hit.start - 1e-6 || playhead > hit.end + 1e-6) return null;
  const sourceTime = roundMilliseconds(
    hit.normalized.trimStart + clamp(playhead - hit.start, 0, hit.normalized.duration) * hit.normalized.speed
  );
  if (edge === "start") {
    if (sourceTime > hit.normalized.trimEnd - TIMELINE_MIN_CLIP_DURATION + 1e-6) return null;
    if (Math.abs(sourceTime - hit.normalized.trimStart) < 1e-9) return null;
    return updateWorkbenchClip(clips, clipId, { trimStart: sourceTime }, media);
  }
  if (sourceTime < hit.normalized.trimStart + TIMELINE_MIN_CLIP_DURATION - 1e-6) return null;
  if (Math.abs(sourceTime - hit.normalized.trimEnd) < 1e-9) return null;
  return updateWorkbenchClip(clips, clipId, { trimEnd: sourceTime }, media);
}

/** Restore a clip's timing/audio defaults while keeping custom fields. */
export function resetWorkbenchClip(clips: WorkbenchClip[], clipId: string, media: WorkbenchMedia[]): WorkbenchClip[] {
  const clip = clips.find((item) => item.id === clipId);
  if (!clip) return clips.slice();
  return updateWorkbenchClip(
    clips,
    clipId,
    {
      trimStart: 0,
      trimEnd: mediaDurationForClip(clip, media),
      speed: 1,
      volume: 1,
      muted: false
    },
    media
  );
}

export function clampWorkbenchPlayhead(value: number, totalDuration: number): number {
  const total = Number.isFinite(totalDuration) ? Math.max(0, totalDuration) : 0;
  return clamp(Number.isFinite(value) ? value : 0, 0, total);
}

/**
 * Frame-accurate `HH:MM:SS:FF` clock for the monitor. Frame numbers are floored
 * so a playhead just before a boundary never displays the next frame early.
 */
export function formatWorkbenchTimecode(seconds: number, fps = 24): string {
  const rate = Number.isFinite(fps) && fps > 0 ? Math.round(fps) : 24;
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const totalFrames = Math.floor(safe * rate + 1e-6);
  const frames = totalFrames % rate;
  const totalSeconds = Math.floor(totalFrames / rate);
  const secs = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(secs)}:${pad(frames)}`;
}

/** Human-readable short duration used on media cards and clip labels. */
export function formatWorkbenchClock(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  if (safe < 60) return `${safe.toFixed(1)}s`;
  return formatClockMinutes(safe);
}

function formatClockMinutes(seconds: number): string {
  const whole = Math.floor(seconds + 1e-6);
  return `${String(Math.floor(whole / 60)).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`;
}

export const WORKBENCH_LIMITS = {
  minClipDuration: TIMELINE_MIN_CLIP_DURATION,
  minSpeed: TIMELINE_MIN_SPEED,
  maxSpeed: TIMELINE_MAX_SPEED,
  maxVolume: TIMELINE_MAX_VOLUME
} as const;
