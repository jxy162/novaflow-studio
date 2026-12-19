import { describe, expect, it } from "vitest";
import {
  appendWorkbenchClipFromMedia,
  buildWorkbenchTimeline,
  duplicateWorkbenchClip,
  estimateWorkbenchExportDuration,
  findWorkbenchClipAtTime,
  formatWorkbenchClock,
  formatWorkbenchTimecode,
  moveWorkbenchClip,
  normalizeWorkbenchClips,
  removeWorkbenchClip,
  reorderWorkbenchClips,
  resetWorkbenchClip,
  setWorkbenchClipTrimAtPlayhead,
  splitWorkbenchClipAtTime,
  updateWorkbenchClip,
  type WorkbenchMedia
} from "@/lib/video-workbench";

const media: WorkbenchMedia[] = [
  {
    key: "e-a",
    sourceIndex: 0,
    label: "Clip A",
    durationSeconds: 10,
    thumbnailUrl: "/a.jpg",
    previewUrl: "/a.mp4"
  },
  {
    key: "e-b",
    sourceIndex: 1,
    label: "Clip B",
    durationSeconds: 8,
    thumbnailUrl: "/b.jpg",
    previewUrl: "/b.mp4"
  }
];

function idFactory(prefix = "new") {
  let index = 0;
  return () => `${prefix}-${(index += 1)}`;
}

function legacyClips(extraClips: Record<string, unknown>[] = []) {
  return normalizeWorkbenchClips(
    [
      { trimStart: 0, trimEnd: 10, speed: 1, volume: 1, muted: false },
      { trimStart: 0, trimEnd: 8, speed: 1, volume: 1, muted: false },
      ...extraClips
    ],
    media
  );
}

describe("normalizeWorkbenchClips", () => {
  it("materializes legacy positional clips, covering all media and assigning stable ids", () => {
    const raw = [{ trimStart: 2, trimEnd: 6, speed: 2, volume: 0.5, muted: true }];
    const clips = normalizeWorkbenchClips(raw, media);
    expect(clips).toHaveLength(2);
    expect(clips[0]).toMatchObject({
      id: "clip-e-a",
      sourceIndex: 0,
      trimStart: 2,
      trimEnd: 6,
      speed: 2,
      volume: 0.5,
      muted: true
    });
    expect(clips[1]).toMatchObject({
      id: "clip-e-b",
      sourceIndex: 1,
      trimStart: 0,
      trimEnd: 8,
      speed: 1,
      volume: 1,
      muted: false
    });
    // Input configs are not mutated.
    expect(raw[0]).toEqual({ trimStart: 2, trimEnd: 6, speed: 2, volume: 0.5, muted: true });
    // Calling again yields the same ids (needed for controlled selection).
    expect(normalizeWorkbenchClips(raw, media).map((clip) => clip.id)).toEqual(["clip-e-a", "clip-e-b"]);
  });

  it("uses explicit ordering/source mapping and clamps invalid segment timing", () => {
    const clips = normalizeWorkbenchClips(
      [
        { id: "b-first", sourceIndex: 1, trimStart: 0, trimEnd: 2, custom: "keep" },
        { id: "a-part", sourceIndex: 0, trimStart: 7, trimEnd: 99 },
        { sourceIndex: 0, trimStart: -5, trimEnd: 2 }
      ],
      media
    );
    expect(clips.map((clip) => clip.id)).toEqual(["b-first", "a-part", "clip-0-2"]);
    expect(clips.map((clip) => clip.sourceIndex)).toEqual([1, 0, 0]);
    expect(clips[0]).toMatchObject({ custom: "keep", trimStart: 0, trimEnd: 2 });
    expect(clips[1].trimEnd).toBe(10);
    expect(clips[2]).toMatchObject({ trimStart: 0, trimEnd: 2 });
  });

  it("keeps mixed explicit/legacy configs on the positional path without dropping clips", () => {
    const clips = normalizeWorkbenchClips(
      [{ trimStart: 1, trimEnd: 4 }, { sourceIndex: 1, trimStart: 0, trimEnd: 3 }],
      media
    );
    expect(clips).toHaveLength(2);
    expect(clips[0]).toMatchObject({ sourceIndex: 0, trimStart: 1, trimEnd: 4 });
    expect(clips[1]).toMatchObject({ sourceIndex: 1, trimStart: 0, trimEnd: 3 });
  });

  it("deduplicates repeated ids while preserving segment order", () => {
    const clips = normalizeWorkbenchClips(
      [
        { id: "same", sourceIndex: 0, trimStart: 0, trimEnd: 2 },
        { id: "same", sourceIndex: 0, trimStart: 2, trimEnd: 4 },
        { id: "same", sourceIndex: 1, trimStart: 0, trimEnd: 2 }
      ],
      media
    );
    expect(clips.map((clip) => clip.id)).toEqual(["same", "same-2", "same-3"]);
  });

  it("returns no clips without incoming media even when config has segments", () => {
    expect(normalizeWorkbenchClips([{ sourceIndex: 0 }], [])).toEqual([]);
  });
});

describe("buildWorkbenchTimeline and findWorkbenchClipAtTime", () => {
  it("lays clips end-to-end and carries preview metadata", () => {
    const clips = legacyClips();
    const built = buildWorkbenchTimeline(clips, media);
    expect(built.totalDuration).toBe(18);
    expect(built.clips[0]).toMatchObject({
      key: "clip-e-a",
      label: "Clip A",
      previewUrl: "/a.mp4",
      sourceIndex: 0,
      start: 0,
      end: 10
    });
    expect(built.clips[1]).toMatchObject({ start: 10, end: 18 });
  });

  it("resolves playhead boundaries to the following clip and clamps at the end", () => {
    const built = buildWorkbenchTimeline(
      normalizeWorkbenchClips(
        [
          { id: "b-first", sourceIndex: 1, trimStart: 0, trimEnd: 2 },
          { id: "a-second", sourceIndex: 0, trimStart: 0, trimEnd: 4 }
        ],
        media
      ),
      media
    );
    expect(findWorkbenchClipAtTime(built, 0)).toMatchObject({ index: 0, localTime: 0 });
    expect(findWorkbenchClipAtTime(built, 1.99)).toMatchObject({ index: 0, localTime: 1.99 });
    expect(findWorkbenchClipAtTime(built, 2)).toMatchObject({ index: 1, localTime: 0 });
    expect(findWorkbenchClipAtTime(built, 6)).toMatchObject({ index: 1, localTime: 4 });
    expect(findWorkbenchClipAtTime(built, Number.NaN)).toMatchObject({ index: 0, localTime: 0 });
    expect(findWorkbenchClipAtTime({ clips: [], totalDuration: 0 }, 0)).toBeNull();
  });
});

describe("estimateWorkbenchExportDuration", () => {
  it("returns the laid-out duration for cut and single-clip timelines", () => {
    const cut = buildWorkbenchTimeline(legacyClips(), media);
    expect(estimateWorkbenchExportDuration(cut, "cut", 0.4)).toBe(18);
    expect(estimateWorkbenchExportDuration(cut, undefined, 0.4)).toBe(18);
    const single = buildWorkbenchTimeline(normalizeWorkbenchClips([{ sourceIndex: 0, trimStart: 0, trimEnd: 10 }], media), media);
    expect(estimateWorkbenchExportDuration(single, "fade", 0.4)).toBe(10);
    expect(estimateWorkbenchExportDuration({ clips: [], totalDuration: 0 }, "fade", 0.4)).toBe(0);
  });

  it("subtracts the same clipped xfade overlap as the renderer", () => {
    const clips = normalizeWorkbenchClips(
      [
        { id: "a", sourceIndex: 0, trimStart: 0, trimEnd: 5 },
        { id: "b", sourceIndex: 1, trimStart: 0, trimEnd: 5 },
        { id: "c", sourceIndex: 0, trimStart: 5, trimEnd: 5.2 }
      ],
      media
    );
    const built = buildWorkbenchTimeline(clips, media);
    expect(built.totalDuration).toBe(10.2);
    // first boundary: min(0.4, 5/2, 5/2) = 0.4
    // second boundary: min(0.4, 5/2, 0.2/2) = 0.1
    expect(estimateWorkbenchExportDuration(built, "fade", 0.4)).toBe(9.7);
    // Requested transition duration is clamped to the renderer range.
    expect(estimateWorkbenchExportDuration(built, "fade", 99)).toBe(7.6);
    expect(estimateWorkbenchExportDuration(built, "fade", 0)).toBe(9.7);
  });
});

describe("splitWorkbenchClipAtTime", () => {
  it("splits a clip into two adjacent segments sharing the same source", () => {
    const clips = legacyClips();
    const result = splitWorkbenchClipAtTime(clips, 4, media, idFactory());
    expect(result).not.toBeNull();
    if (!result) return;
    expect(result.clips.map((clip) => clip.id)).toEqual(["clip-e-a", "new-1", "clip-e-b"]);
    expect(result.clips[0]).toMatchObject({ sourceIndex: 0, trimStart: 0, trimEnd: 4 });
    expect(result.clips[1]).toMatchObject({ sourceIndex: 0, trimStart: 4, trimEnd: 10 });
    expect(result.splitAtSource).toBe(4);
    expect(result.timelineTime).toBe(4);
    expect(buildWorkbenchTimeline(result.clips, media).totalDuration).toBe(18);
    // Original list is untouched.
    expect(clips).toHaveLength(2);
  });

  it("accounts for source trims and playback speed when locating the cut", () => {
    const clips = normalizeWorkbenchClips(
      [{ id: "fast", sourceIndex: 0, trimStart: 2, trimEnd: 8, speed: 2 }],
      media
    );
    expect(buildWorkbenchTimeline(clips, media).totalDuration).toBe(3);
    const result = splitWorkbenchClipAtTime(clips, 1, media, idFactory());
    expect(result).not.toBeNull();
    if (!result) return;
    expect(result.splitAtSource).toBe(4);
    expect(result.clips.map((clip) => [clip.trimStart, clip.trimEnd, clip.speed])).toEqual([
      [2, 4, 2],
      [4, 8, 2]
    ]);
    expect(result.timelineTime).toBe(1);
    expect(buildWorkbenchTimeline(result.clips, media).totalDuration).toBe(3);
  });

  it("returns null at clip boundaries and within the minimum frame of an edge", () => {
    const clips = legacyClips();
    expect(splitWorkbenchClipAtTime(clips, 0, media)).toBeNull();
    expect(splitWorkbenchClipAtTime(clips, 10, media)).toBeNull();
    expect(splitWorkbenchClipAtTime(clips, 18, media)).toBeNull();
    expect(splitWorkbenchClipAtTime(clips, 0.02, media)).toBeNull();
    expect(splitWorkbenchClipAtTime(clips, 9.98, media)).toBeNull();
    expect(splitWorkbenchClipAtTime([], 1, media)).toBeNull();
  });

  it("handles cuts inside a later clip and preserves selection ids", () => {
    const clips = legacyClips();
    const result = splitWorkbenchClipAtTime(clips, 14, media, idFactory());
    expect(result).not.toBeNull();
    if (!result) return;
    expect(result.clips.map((clip) => clip.id)).toEqual(["clip-e-a", "clip-e-b", "new-1"]);
    expect(result.clips[1]).toMatchObject({ trimStart: 0, trimEnd: 4 });
    expect(result.clips[2]).toMatchObject({ trimStart: 4, trimEnd: 8 });
    expect(result.timelineTime).toBe(14);
  });
});

describe("clip operations", () => {
  it("duplicates a clip after itself with a fresh id without changing media", () => {
    const clips = legacyClips();
    const result = duplicateWorkbenchClip(clips, "clip-e-b", media, idFactory());
    expect(result).not.toBeNull();
    if (!result) return;
    expect(result.duplicatedId).toBe("new-1");
    expect(result.clips.map((clip) => clip.id)).toEqual(["clip-e-a", "clip-e-b", "new-1"]);
    expect(buildWorkbenchTimeline(result.clips, media).totalDuration).toBe(26);
    expect(duplicateWorkbenchClip(clips, "missing", media)).toBeNull();
  });

  it("removes a segment and closes the gap", () => {
    const clips = legacyClips();
    const next = removeWorkbenchClip(clips, "clip-e-a");
    expect(next.map((clip) => clip.id)).toEqual(["clip-e-b"]);
    expect(buildWorkbenchTimeline(next, media).totalDuration).toBe(8);
    expect(next).toHaveLength(1);
    expect(removeWorkbenchClip(clips, "missing")).toEqual(clips);
  });

  it("reorders clips by index or id while keeping ids", () => {
    const clips = legacyClips();
    const reordered = reorderWorkbenchClips(clips, 1, 0);
    expect(reordered.map((clip) => clip.id)).toEqual(["clip-e-b", "clip-e-a"]);
    expect(buildWorkbenchTimeline(reordered, media).clips[0].start).toBe(0);
    expect(buildWorkbenchTimeline(reordered, media).clips[0].end).toBe(8);
    expect(moveWorkbenchClip(clips, "clip-e-a", 1).map((clip) => clip.id)).toEqual(["clip-e-b", "clip-e-a"]);
    expect(moveWorkbenchClip(clips, "missing", 0).map((clip) => clip.id)).toEqual(["clip-e-a", "clip-e-b"]);
    expect(reorderWorkbenchClips(clips, 0, 9).map((clip) => clip.id)).toEqual(["clip-e-a", "clip-e-b"]);
  });

  it("appends an unused or repeated media item from the media bin", () => {
    const base = normalizeWorkbenchClips(
      [{ id: "b-first", sourceIndex: 1, trimStart: 0, trimEnd: 2 }],
      media
    );
    const result = appendWorkbenchClipFromMedia(base, media[0], media, idFactory());
    expect(result).not.toBeNull();
    if (!result) return;
    expect(result.clipId).toBe("new-1");
    expect(result.clips.map((clip) => clip.id)).toEqual(["b-first", "new-1"]);
    expect(result.clips[1]).toMatchObject({
      sourceIndex: 0,
      trimStart: 0,
      trimEnd: 10,
      speed: 1,
      volume: 1,
      muted: false
    });
    const repeated = appendWorkbenchClipFromMedia(result.clips, media[0], media, idFactory("again"));
    expect(repeated?.clips.map((clip) => clip.sourceIndex)).toEqual([1, 0, 0]);
    expect(appendWorkbenchClipFromMedia(base, { ...media[0], sourceIndex: 42 }, media)).toBeNull();
  });

  it("updates/clamps trimming, speed, volume and mute fields", () => {
    const clips = legacyClips();
    let next = updateWorkbenchClip(clips, "clip-e-a", { trimStart: 3, trimEnd: 7 }, media);
    expect(next[0]).toMatchObject({ trimStart: 3, trimEnd: 7, speed: 1, volume: 1, muted: false });
    expect(buildWorkbenchTimeline(next, media).totalDuration).toBe(12);
    next = updateWorkbenchClip(next, "clip-e-a", { speed: 99, volume: -3, muted: true }, media);
    expect(next[0]).toMatchObject({ speed: 4, volume: 0, muted: true });
    expect(updateWorkbenchClip(clips, "clip-e-a", { trimStart: 9.99 }, media)[0].trimStart).toBe(9.95);
    expect(updateWorkbenchClip(clips, "clip-e-a", { trimEnd: 0 }, media)[0].trimEnd).toBe(0.05);
    expect(updateWorkbenchClip(clips, "missing", { trimStart: 1 }, media)).toEqual(clips);
  });

  it("sets in/out points from the playhead only when it is inside that clip", () => {
    const clips = legacyClips();
    const withIn = setWorkbenchClipTrimAtPlayhead(clips, "clip-e-a", 3, "start", media);
    expect(withIn?.[0]).toMatchObject({ trimStart: 3, trimEnd: 10 });
    expect(buildWorkbenchTimeline(withIn ?? [], media).totalDuration).toBe(15);
    const withOut = setWorkbenchClipTrimAtPlayhead(withIn ?? [], "clip-e-a", 6, "end", media);
    expect(withOut?.[0]).toMatchObject({ trimStart: 3, trimEnd: 9 });
    expect(buildWorkbenchTimeline(withOut ?? [], media).totalDuration).toBe(14);
    // Clip B starts at 6s after the trim; playhead must be inside B.
    expect(setWorkbenchClipTrimAtPlayhead(withOut ?? [], "clip-e-b", 6, "start", media)).toBeNull();
    const withSecondIn = setWorkbenchClipTrimAtPlayhead(withOut ?? [], "clip-e-b", 9, "start", media);
    expect(withSecondIn?.[1]).toMatchObject({ trimStart: 3, trimEnd: 8 });
    // A no-op or a cut that would collapse the clip returns null.
    expect(setWorkbenchClipTrimAtPlayhead(clips, "clip-e-a", 0, "start", media)).toBeNull();
    expect(setWorkbenchClipTrimAtPlayhead(clips, "clip-e-a", 9.99, "start", media)).toBeNull();
    expect(setWorkbenchClipTrimAtPlayhead(clips, "clip-e-a", 0, "end", media)).toBeNull();
    expect(setWorkbenchClipTrimAtPlayhead(clips, "missing", 1, "start", media)).toBeNull();
  });

  it("resets a clip to full source length with default speed/volume", () => {
    const edited = updateWorkbenchClip(
      legacyClips(),
      "clip-e-a",
      { trimStart: 2, trimEnd: 5, speed: 2, volume: 0.5, muted: true, custom: "x" },
      media
    );
    const reset = resetWorkbenchClip(edited, "clip-e-a", media);
    expect(reset[0]).toMatchObject({
      trimStart: 0,
      trimEnd: 10,
      speed: 1,
      volume: 1,
      muted: false,
      custom: "x"
    });
    expect(resetWorkbenchClip(edited, "missing", media)).toEqual(edited);
  });
});

describe("workbench formatting", () => {
  it("formats frame-accurate timecode", () => {
    expect(formatWorkbenchTimecode(0, 24)).toBe("00:00:00:00");
    expect(formatWorkbenchTimecode(1.5, 24)).toBe("00:00:01:12");
    expect(formatWorkbenchTimecode(2.5, 30)).toBe("00:00:02:15");
    expect(formatWorkbenchTimecode(59.999, 24)).toBe("00:00:59:23");
    expect(formatWorkbenchTimecode(60, 24)).toBe("00:01:00:00");
    expect(formatWorkbenchTimecode(3661.25, 24)).toBe("01:01:01:06");
    expect(formatWorkbenchTimecode(-5, 24)).toBe("00:00:00:00");
    expect(formatWorkbenchTimecode(Number.NaN, 24)).toBe("00:00:00:00");
    expect(formatWorkbenchTimecode(1.5, 0)).toBe("00:00:01:12");
  });

  it("formats short clocks in seconds and longer ones as mm:ss", () => {
    expect(formatWorkbenchClock(0)).toBe("0.0s");
    expect(formatWorkbenchClock(5)).toBe("5.0s");
    expect(formatWorkbenchClock(59.94)).toBe("59.9s");
    expect(formatWorkbenchClock(60)).toBe("01:00");
    expect(formatWorkbenchClock(125.5)).toBe("02:05");
    expect(formatWorkbenchClock(-1)).toBe("0.0s");
  });
});
