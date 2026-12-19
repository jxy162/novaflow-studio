import { describe, expect, it } from "vitest";
import {
  buildTimeline,
  formatTimelineTime,
  hasExplicitClipSources,
  normalizeClip,
  reorderList,
  resolveClipSourceIndices,
  type TimelineClipItem
} from "@/lib/timeline";

function makeClip(
  config: Record<string, unknown> = {},
  overrides: Partial<TimelineClipItem> = {}
): TimelineClipItem {
  return {
    key: "edge-1",
    label: "片段 1",
    sourceDuration: 10,
    config,
    ...overrides
  };
}

describe("normalizeClip", () => {
  it("uses worker defaults when config is empty", () => {
    expect(normalizeClip(makeClip())).toEqual({
      trimStart: 0,
      trimEnd: 10,
      speed: 1,
      volume: 1,
      muted: false,
      sourceDuration: 10,
      duration: 10
    });
  });

  it("applies trim, speed, volume and mute values and derives duration", () => {
    const normalized = normalizeClip(
      makeClip(
        { trimStart: 2, trimEnd: 8, speed: 2, volume: 0.5, muted: true },
        { sourceDuration: 12 }
      )
    );
    expect(normalized).toEqual({
      trimStart: 2,
      trimEnd: 8,
      speed: 2,
      volume: 0.5,
      muted: true,
      sourceDuration: 12,
      duration: 3
    });
  });

  it("defaults trimEnd to the full source duration", () => {
    const normalized = normalizeClip(makeClip({ trimStart: 1.5 }, { sourceDuration: 7.25 }));
    expect(normalized.trimStart).toBe(1.5);
    expect(normalized.trimEnd).toBe(7.25);
    expect(normalized.duration).toBeCloseTo(5.75, 10);
  });

  it("clamps trimStart into [0, sourceDuration - 0.05]", () => {
    expect(normalizeClip(makeClip({ trimStart: -4 })).trimStart).toBe(0);
    expect(normalizeClip(makeClip({ trimStart: 99 })).trimStart).toBe(9.95);
    expect(normalizeClip(makeClip({ trimStart: 99 })).trimEnd).toBe(10);
    expect(normalizeClip(makeClip({ trimStart: 99 })).duration).toBeCloseTo(0.05, 10);
    // Like the worker, an out-of-range trimStart is clamped first and then the
    // out point is pushed forward so the minimum 0.05s gap always survives.
    const relative = normalizeClip(makeClip({ trimStart: 99, trimEnd: 6 }));
    expect(relative.trimStart).toBe(9.95);
    expect(relative.trimEnd).toBe(10);
    expect(relative.duration).toBeCloseTo(0.05, 10);
  });

  it("clamps trimEnd into [trimStart + 0.05, sourceDuration]", () => {
    expect(normalizeClip(makeClip({ trimEnd: 99 })).trimEnd).toBe(10);
    expect(normalizeClip(makeClip({ trimEnd: -3 })).trimEnd).toBe(0.05);
    expect(normalizeClip(makeClip({ trimStart: 4, trimEnd: 0 })).trimEnd).toBe(4.05);
    expect(normalizeClip(makeClip({ trimStart: 4, trimEnd: 4 })).trimEnd).toBe(4.05);

    const small = normalizeClip(makeClip({ trimStart: 4, trimEnd: 4.05 }));
    expect(small.trimEnd).toBe(4.05);
    expect(small.duration).toBeCloseTo(0.05, 10);
    // Minimum gap with maximum speed: duration follows (trimEnd - trimStart) / speed.
    expect(normalizeClip(makeClip({ trimStart: 0, trimEnd: 0.05, speed: 4 })).duration).toBeCloseTo(
      0.0125,
      10
    );
  });

  it("clamps speed into [0.25, 4] and defaults invalid values to 1", () => {
    expect(normalizeClip(makeClip({ speed: 0.01 })).speed).toBe(0.25);
    expect(normalizeClip(makeClip({ speed: -2 })).speed).toBe(0.25);
    expect(normalizeClip(makeClip({ speed: 0 })).speed).toBe(0.25);
    expect(normalizeClip(makeClip({ speed: 99 })).speed).toBe(4);
    expect(normalizeClip(makeClip({ speed: Number.NaN })).speed).toBe(1);
    expect(normalizeClip(makeClip({ speed: "fast" })).speed).toBe(1);
    expect(normalizeClip(makeClip({ trimStart: 2, trimEnd: 8, speed: 4 })).duration).toBe(1.5);
    expect(normalizeClip(makeClip({ trimStart: 2, trimEnd: 8, speed: 0.25 })).duration).toBe(24);
  });

  it("clamps volume into [0, 4] and defaults missing/invalid values to 1", () => {
    expect(normalizeClip(makeClip({ volume: -2 })).volume).toBe(0);
    expect(normalizeClip(makeClip({ volume: 0 })).volume).toBe(0);
    expect(normalizeClip(makeClip({ volume: 9 })).volume).toBe(4);
    expect(normalizeClip(makeClip({ volume: 2.5 })).volume).toBe(2.5);
    expect(normalizeClip(makeClip({ volume: "loud" })).volume).toBe(1);
    expect(normalizeClip(makeClip({ volume: Number.POSITIVE_INFINITY })).volume).toBe(1);
    // Volume defaults to 1 even when muted; muted is an independent flag.
    expect(normalizeClip(makeClip({ muted: true })).volume).toBe(1);
  });

  it("defaults muted to false and accepts boolean-like values", () => {
    expect(normalizeClip(makeClip()).muted).toBe(false);
    expect(normalizeClip(makeClip({ muted: false })).muted).toBe(false);
    expect(normalizeClip(makeClip({ muted: true })).muted).toBe(true);
    expect(normalizeClip(makeClip({ muted: "true" })).muted).toBe(true);
    expect(normalizeClip(makeClip({ muted: 1 })).muted).toBe(true);
    expect(normalizeClip(makeClip({ muted: "false" })).muted).toBe(false);
  });

  it("parses numeric strings from imported configs", () => {
    const normalized = normalizeClip(
      makeClip(
        { trimStart: "1.5", trimEnd: "4.5", speed: "2", volume: "0.5", muted: "true" },
        { sourceDuration: 10 }
      )
    );
    expect(normalized).toEqual({
      trimStart: 1.5,
      trimEnd: 4.5,
      speed: 2,
      volume: 0.5,
      muted: true,
      sourceDuration: 10,
      duration: 1.5
    });
  });

  it("keeps a usable source duration for invalid or tiny values", () => {
    expect(normalizeClip(makeClip({}, { sourceDuration: 0 })).sourceDuration).toBe(5);
    expect(normalizeClip(makeClip({}, { sourceDuration: -3 })).sourceDuration).toBe(5);
    expect(normalizeClip(makeClip({}, { sourceDuration: Number.NaN })).sourceDuration).toBe(5);

    const tiny = normalizeClip(makeClip({}, { sourceDuration: 0.02 }));
    expect(tiny.sourceDuration).toBe(0.05);
    expect(tiny.trimStart).toBe(0);
    expect(tiny.trimEnd).toBe(0.05);
    expect(tiny.duration).toBeCloseTo(0.05, 10);
  });

  it("does not mutate the input item or its config", () => {
    const config = { trimStart: 2, trimEnd: 8, speed: 2, volume: 0.5, muted: true };
    const item = makeClip(config);
    const snapshot = JSON.stringify(item);
    normalizeClip(item);
    expect(JSON.stringify(item)).toBe(snapshot);
    expect(config).toEqual({ trimStart: 2, trimEnd: 8, speed: 2, volume: 0.5, muted: true });
  });
});

describe("buildTimeline", () => {
  it("returns an empty timeline for no clips", () => {
    expect(buildTimeline([])).toEqual({ clips: [], totalDuration: 0 });
  });

  it("places clips end-to-end using normalized output durations", () => {
    const items: TimelineClipItem[] = [
      makeClip({}, { key: "a", label: "开场", sourceDuration: 10, thumbnailUrl: "https://example.test/a.jpg" }),
      makeClip(
        { trimStart: 2, trimEnd: 8, speed: 2 },
        { key: "b", label: "主体", sourceDuration: 12 }
      ),
      makeClip(
        { trimStart: 4, trimEnd: 4.5, speed: 2, muted: true },
        { key: "c", label: "收尾", sourceDuration: 5 }
      )
    ];

    const timeline = buildTimeline(items);

    expect(timeline.clips.map((clip) => clip.key)).toEqual(["a", "b", "c"]);
    expect(timeline.clips.map((clip) => clip.start)).toEqual([0, 10, 13]);
    expect(timeline.clips.map((clip) => clip.end)).toEqual([10, 13, 13.25]);
    expect(timeline.clips.map((clip) => clip.normalized.duration)).toEqual([10, 3, 0.25]);
    expect(timeline.totalDuration).toBe(13.25);

    // Original clip metadata survives, alongside normalized values and offsets.
    expect(timeline.clips[0].label).toBe("开场");
    expect(timeline.clips[0].thumbnailUrl).toBe("https://example.test/a.jpg");
    expect(timeline.clips[0].config).toEqual({});
    expect(timeline.clips[1].normalized).toEqual({
      trimStart: 2,
      trimEnd: 8,
      speed: 2,
      volume: 1,
      muted: false,
      sourceDuration: 12,
      duration: 3
    });
    expect(timeline.clips[2].normalized.muted).toBe(true);
  });

  it("sums total duration from every clip and uses speed-adjusted durations", () => {
    const timeline = buildTimeline([
      makeClip({ trimStart: 1, trimEnd: 3, speed: 0.5 }, { key: "a", sourceDuration: 4 }),
      makeClip({ speed: 4 }, { key: "b", sourceDuration: 2 }),
      makeClip({ trimStart: 0, trimEnd: 1.5, speed: 1.5 }, { key: "c", sourceDuration: 3 })
    ]);
    expect(timeline.clips.map((clip) => clip.normalized.duration)).toEqual([4, 0.5, 1]);
    expect(timeline.clips.map((clip) => clip.start)).toEqual([0, 4, 4.5]);
    expect(timeline.clips.map((clip) => clip.end)).toEqual([4, 4.5, 5.5]);
    expect(timeline.totalDuration).toBe(5.5);
    expect(timeline.totalDuration).toBeCloseTo(
      timeline.clips.reduce((sum, clip) => sum + clip.normalized.duration, 0),
      10
    );
  });

  it("handles a single default clip and does not mutate inputs", () => {
    const item = makeClip({}, { key: "solo", label: "唯一片段", sourceDuration: 6 });
    const snapshot = JSON.stringify(item);
    const timeline = buildTimeline([item]);

    expect(timeline.totalDuration).toBe(6);
    expect(timeline.clips).toHaveLength(1);
    expect(timeline.clips[0]).toMatchObject({ key: "solo", start: 0, end: 6 });
    expect(timeline.clips[0]).not.toBe(item);
    expect(JSON.stringify(item)).toBe(snapshot);
    expect("normalized" in item).toBe(false);
  });
});

describe("reorderList", () => {
  it("moves an item forward and backward without mutating the original", () => {
    const items = ["a", "b", "c", "d"];
    expect(reorderList(items, 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(reorderList(items, 3, 1)).toEqual(["a", "d", "b", "c"]);
    expect(items).toEqual(["a", "b", "c", "d"]);
  });

  it("handles first/last boundaries", () => {
    expect(reorderList([1, 2, 3, 4], 0, 3)).toEqual([2, 3, 4, 1]);
    expect(reorderList([1, 2, 3, 4], 3, 0)).toEqual([4, 1, 2, 3]);
    expect(reorderList([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
    expect(reorderList([1, 2, 3], 1, 2)).toEqual([1, 3, 2]);
  });

  it("returns an unchanged copy for no-op or invalid indices", () => {
    const items = ["a", "b", "c"];
    for (const [from, to] of [
      [1, 1],
      [-1, 1],
      [0, -1],
      [3, 0],
      [0, 3],
      [10, 20],
      [0.5, 1],
      [1, 1.5],
      [Number.NaN, 0]
    ] as const) {
      const result = reorderList(items, from, to);
      expect(result).toEqual(items);
      expect(result).not.toBe(items);
    }
  });

  it("works with empty and single-item lists and preserves object identity", () => {
    expect(reorderList([], 0, 0)).toEqual([]);
    expect(reorderList([], 0, 1)).toEqual([]);
    expect(reorderList(["only"], 0, 0)).toEqual(["only"]);

    const first = { id: "a" };
    const second = { id: "b" };
    const third = { id: "c" };
    const result = reorderList([first, second, third], 2, 0);
    expect(result).toEqual([third, first, second]);
    expect(result[0]).toBe(third);
    expect(result[1]).toBe(first);
    expect(result[2]).toBe(second);
  });
});

describe("formatTimelineTime", () => {
  it("formats whole and fractional seconds as mm:ss", () => {
    expect(formatTimelineTime(0)).toBe("00:00");
    expect(formatTimelineTime(5)).toBe("00:05");
    expect(formatTimelineTime(59)).toBe("00:59");
    expect(formatTimelineTime(60)).toBe("01:00");
    expect(formatTimelineTime(65)).toBe("01:05");
    expect(formatTimelineTime(125)).toBe("02:05");
    expect(formatTimelineTime(599)).toBe("09:59");
    expect(formatTimelineTime(600)).toBe("10:00");
    expect(formatTimelineTime(3599)).toBe("59:59");
    expect(formatTimelineTime(3600)).toBe("60:00");
    expect(formatTimelineTime(3605)).toBe("60:05");
  });

  it("floors fractional seconds and avoids float dust at the minute boundary", () => {
    expect(formatTimelineTime(0.5)).toBe("00:00");
    expect(formatTimelineTime(5.99)).toBe("00:05");
    expect(formatTimelineTime(59.99)).toBe("00:59");
    expect(formatTimelineTime(59.9999999999)).toBe("01:00");
    expect(formatTimelineTime(60.1)).toBe("01:00");
    expect(formatTimelineTime(75.987)).toBe("01:15");
  });

  it("treats negative and non-finite values as zero", () => {
    expect(formatTimelineTime(-3)).toBe("00:00");
    expect(formatTimelineTime(Number.NaN)).toBe("00:00");
    expect(formatTimelineTime(Number.POSITIVE_INFINITY)).toBe("00:00");
    expect(formatTimelineTime(Number.NEGATIVE_INFINITY)).toBe("00:00");
  });
});

describe("resolveClipSourceIndices", () => {
  it("keeps the legacy positional mapping when no explicit sourceIndex exists", () => {
    expect(hasExplicitClipSources(undefined)).toBe(false);
    expect(hasExplicitClipSources([{ trimStart: 1 }, { trimStart: 2 }])).toBe(false);
    expect(hasExplicitClipSources([{ sourceIndex: "abc" }, { sourceIndex: -1 }])).toBe(false);
    expect(resolveClipSourceIndices([{ trimStart: 1 }], 3)).toEqual([
      { clipIndex: 0, sourceIndex: 0 },
      { clipIndex: 1, sourceIndex: 1 },
      { clipIndex: 2, sourceIndex: 2 }
    ]);
    expect(resolveClipSourceIndices([], 2)).toEqual([
      { clipIndex: 0, sourceIndex: 0 },
      { clipIndex: 1, sourceIndex: 1 }
    ]);
  });

  it("returns no clips when there are no incoming media", () => {
    expect(resolveClipSourceIndices([{ sourceIndex: 0 }], 0)).toEqual([]);
    expect(resolveClipSourceIndices([], -2)).toEqual([]);
  });

  it("uses explicit indices to split, duplicate, reorder and omit sources", () => {
    const clips = [
      { sourceIndex: 1, trimStart: 0 },
      { sourceIndex: 0, trimStart: 1 },
      { sourceIndex: 0, trimStart: 3 },
      { sourceIndex: 0 },
      { sourceIndex: 9 }
    ];
    expect(hasExplicitClipSources(clips)).toBe(true);
    expect(resolveClipSourceIndices(clips, 2)).toEqual([
      { clipIndex: 0, sourceIndex: 1 },
      { clipIndex: 1, sourceIndex: 0 },
      { clipIndex: 2, sourceIndex: 0 },
      { clipIndex: 3, sourceIndex: 0 }
    ]);
  });

  it("requires a fully valid explicit config and otherwise keeps the legacy positional path", () => {
    expect(hasExplicitClipSources([{ trimStart: 1 }, { sourceIndex: 1 }])).toBe(false);
    expect(hasExplicitClipSources([{ sourceIndex: "1" }, null, { sourceIndex: 0 }])).toBe(false);
    expect(hasExplicitClipSources([{ sourceIndex: "1" }, { sourceIndex: 0 }])).toBe(true);
    expect(
      resolveClipSourceIndices([{ sourceIndex: "1" }, { sourceIndex: 0 }], 2)
    ).toEqual([
      { clipIndex: 0, sourceIndex: 1 },
      { clipIndex: 1, sourceIndex: 0 }
    ]);
    // Mixed configs do not silently lose their first clip: both entries stay
    // on the legacy positional mapping.
    expect(
      resolveClipSourceIndices([{ sourceIndex: "1" }, null, { sourceIndex: 0 }], 2)
    ).toEqual([
      { clipIndex: 0, sourceIndex: 0 },
      { clipIndex: 1, sourceIndex: 1 }
    ]);
  });
});
