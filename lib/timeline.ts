/**
 * Pure timeline helpers for the clip timeline editor.
 *
 * The normalization rules intentionally mirror `renderTimeline()` in
 * `worker/engine.ts` so that what the UI previews is what the worker renders:
 * - trimStart is clamped to [0, sourceDuration - 0.05]
 * - trimEnd is clamped to [trimStart + 0.05, sourceDuration] (defaults to sourceDuration)
 * - speed is clamped to [0.25, 4] (default 1)
 * - volume is clamped to [0, 4] (default 1)
 * - muted defaults to false
 * - output duration is (trimEnd - trimStart) / speed
 */

export type TimelineClipItem = {
  /** Incoming edge id, unique within one timeline. */
  key: string;
  label: string;
  /** Source media duration in seconds, > 0. */
  sourceDuration: number;
  thumbnailUrl?: string | null;
  /** Browser-playable source URL when the upstream media is already available. */
  previewUrl?: string | null;
  /** Expanded incoming media index for explicit timeline segments. */
  sourceIndex?: number;
  /** Per-clip worker config: trimStart / trimEnd / speed / volume / muted etc. */
  config: Record<string, unknown>;
};

export type NormalizedClip = {
  trimStart: number;
  trimEnd: number;
  speed: number;
  volume: number;
  muted: boolean;
  sourceDuration: number;
  duration: number;
};

export type TimelineClip = TimelineClipItem & {
  normalized: NormalizedClip;
  start: number;
  end: number;
};

export type BuiltTimeline = {
  clips: TimelineClip[];
  totalDuration: number;
};

export const TIMELINE_MIN_CLIP_DURATION = 0.05;
export const TIMELINE_MIN_SPEED = 0.25;
export const TIMELINE_MAX_SPEED = 4;
export const TIMELINE_MAX_VOLUME = 4;
export const TIMELINE_DEFAULT_SOURCE_DURATION = 5;

export type ResolvedClipSource = {
  /** Index in the persisted `config.clips` array. */
  clipIndex: number;
  /** Index in the expanded list of incoming video media. */
  sourceIndex: number;
};

function parseSourceIndex(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

/**
 * True when a timeline config uses explicit segment-to-source mapping.
 *
 * Legacy configs are positional: clip `i` belongs to incoming video `i`, and
 * adding/removing clips would shift every later source. New workbench configs
 * store an explicit `sourceIndex` on every segment, so the same source can be
 * split, duplicated, reordered or omitted without changing the graph.
 */
export function hasExplicitClipSources(clips: unknown): boolean {
  if (!Array.isArray(clips) || clips.length === 0) return false;
  // All-or-nothing: a partially indexed config stays on the legacy positional
  // path instead of silently dropping the clips that lack a sourceIndex.
  for (const clip of clips) {
    if (!clip || typeof clip !== "object" || Array.isArray(clip)) return false;
    if (parseSourceIndex((clip as Record<string, unknown>).sourceIndex) === null) return false;
  }
  return true;
}

/**
 * Resolve the persisted clip configs to incoming media indices.
 *
 * - Legacy mode (no valid `sourceIndex`): one clip per incoming video, in
 *   order, exactly matching the historical renderer.
 * - Explicit mode: every config entry is a segment; invalid or out-of-range
 *   segments are ignored. The same `sourceIndex` may appear multiple times.
 *
 * The worker and the editor both call this helper so their sequencing agrees.
 */
export function resolveClipSourceIndices(clips: unknown, mediaCount: number): ResolvedClipSource[] {
  const count = Number.isFinite(mediaCount) ? Math.max(0, Math.floor(mediaCount)) : 0;
  if (count === 0) return [];
  const configs = Array.isArray(clips) ? clips : [];
  if (!hasExplicitClipSources(configs)) {
    return Array.from({ length: count }, (_, index) => ({
      clipIndex: index,
      sourceIndex: index
    }));
  }
  const resolved: ResolvedClipSource[] = [];
  for (let clipIndex = 0; clipIndex < configs.length; clipIndex += 1) {
    const raw = configs[clipIndex];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const sourceIndex = parseSourceIndex((raw as Record<string, unknown>).sourceIndex);
    if (sourceIndex === null || sourceIndex >= count) continue;
    resolved.push({ clipIndex, sourceIndex });
  }
  return resolved;
}

const DEFAULT_SPEED = 1;
const DEFAULT_VOLUME = 1;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function toFiniteNumber(value: unknown, fallback: number): number {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "number") return Number.isFinite(value) ? value : fallback;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return fallback;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

function toBoolean(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    return normalized === "true" || normalized === "1" || normalized === "yes" || normalized === "on";
  }
  return false;
}

/** Normalize one clip config without mutating the source item. */
export function normalizeClip(item: TimelineClipItem): NormalizedClip {
  const config: Record<string, unknown> =
    item.config && typeof item.config === "object" ? item.config : {};
  const rawSourceDuration = toFiniteNumber(item.sourceDuration, Number.NaN);
  // The UI needs at least one 0.05s frame to stay interactive. Invalid or
  // non-positive durations fall back to the worker's 5s default.
  const sourceDuration =
    Number.isFinite(rawSourceDuration) && rawSourceDuration > 0
      ? Math.max(rawSourceDuration, TIMELINE_MIN_CLIP_DURATION)
      : TIMELINE_DEFAULT_SOURCE_DURATION;

  const trimStart = clamp(
    toFiniteNumber(config.trimStart, 0),
    0,
    Math.max(0, sourceDuration - TIMELINE_MIN_CLIP_DURATION)
  );

  const rawTrimEnd = config.trimEnd;
  const trimEnd =
    rawTrimEnd === undefined || rawTrimEnd === null || rawTrimEnd === ""
      ? sourceDuration
      : clamp(
          toFiniteNumber(rawTrimEnd, sourceDuration),
          trimStart + TIMELINE_MIN_CLIP_DURATION,
          sourceDuration
        );

  const speed = clamp(
    toFiniteNumber(config.speed, DEFAULT_SPEED),
    TIMELINE_MIN_SPEED,
    TIMELINE_MAX_SPEED
  );
  const volume = clamp(toFiniteNumber(config.volume, DEFAULT_VOLUME), 0, TIMELINE_MAX_VOLUME);
  const muted = toBoolean(config.muted);
  const duration = (trimEnd - trimStart) / speed;

  return { trimStart, trimEnd, speed, volume, muted, sourceDuration, duration };
}

/**
 * Normalize every clip and lay the resulting durations end-to-end.
 * `start`/`end` are output-timeline positions in seconds; `totalDuration` is
 * the sum of every clip's normalized duration.
 */
export function buildTimeline(clips: TimelineClipItem[]): BuiltTimeline {
  let cursor = 0;
  const built = clips.map((item) => {
    const normalized = normalizeClip(item);
    const start = cursor;
    const end = start + normalized.duration;
    cursor = end;
    return { ...item, normalized, start, end };
  });
  return { clips: built, totalDuration: cursor };
}

/**
 * Return a new array with the item at `from` moved to `to`.
 * Invalid, non-integer or no-op indices return an unchanged shallow copy.
 */
export function reorderList<T>(items: T[], from: number, to: number): T[] {
  const length = items.length;
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    from >= length ||
    to < 0 ||
    to >= length ||
    from === to
  ) {
    return items.slice();
  }
  const next = items.slice();
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/**
 * Format seconds as `mm:ss` (minutes are not wrapped at 60, e.g. 3600 -> 60:00).
 * Negative, NaN and infinite inputs are treated as zero. Fractional seconds are
 * floored for elapsed-time semantics; an epsilon avoids float dust such as
 * 59.999999999 becoming 00:59.
 */
export function formatTimelineTime(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const wholeSeconds = Math.floor(safe + 1e-6);
  const minutes = Math.floor(wholeSeconds / 60);
  const remainder = wholeSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}
