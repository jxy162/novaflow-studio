import { describe, expect, it } from "vitest";
import {
  buildTimelineClipsByNode,
  estimateVideoOutputs,
  incomingVideoSources,
  timelineDependencySignature,
  type TimelineGraphEdge
} from "@/components/studio/timeline-derived";
import type { StudioAsset, StudioNode } from "@/components/studio/types";

function node(
  id: string,
  type: StudioNode["data"]["nodeType"],
  config: Record<string, unknown> = {},
  extra: Partial<StudioNode> & { label?: string } = {}
): StudioNode {
  const { label, ...rest } = extra;
  return {
    id,
    type,
    position: { x: 0, y: 0 },
    data: { label: label ?? id, config, nodeType: type },
    ...rest
  } as unknown as StudioNode;
}

function edge(id: string, source: string, target: string, sourceHandle = "video", targetHandle = "video"): TimelineGraphEdge {
  return { id, source, target, sourceHandle, targetHandle };
}

const asset = (id: string, durationSeconds: number, thumbnailUrl: string | null = null) =>
  ({ id, kind: "video", name: `${id}.mp4`, url: `/api/assets/${id}/file`, durationSeconds, thumbnailUrl }) as unknown as StudioAsset;

describe("studio timeline derivation", () => {
  it("resolves incoming video edges using indexed node lookups", () => {
    const nodes = [
      node("p1", "prompt"),
      node("v1", "video", { duration: 6, count: 2 }),
      node("image", "imageInput"),
      node("edit", "edit")
    ];
    const edges = [
      { id: "text", source: "p1", target: "v1", sourceHandle: "text", targetHandle: "prompt" },
      edge("video-in", "v1", "edit"),
      { id: "wrong-type", source: "image", target: "edit", sourceHandle: "image", targetHandle: "video" },
      edge("missing-target", "v1", "nope")
    ];
    expect(incomingVideoSources("edit", nodes, edges)).toEqual([{ edgeId: "video-in", sourceId: "v1", label: "v1" }]);
    expect(incomingVideoSources("missing", nodes, edges)).toEqual([]);
    expect(estimateVideoOutputs("v1", nodes)).toBe(2);
    expect(estimateVideoOutputs("image", nodes)).toBe(1);
  });

  it("builds clips with variant expansion, duration propagation and input asset thumbnails", () => {
    const nodes = [
      node("video-1", "video", { duration: 8, count: 2 }, { label: "Video A" }),
      node("edit-1", "edit", {
        clips: [
          { trimStart: 1, trimEnd: 4, speed: 1, volume: 1, muted: false },
          { trimStart: 0, trimEnd: 3, speed: 2, volume: 0.5, muted: true }
        ]
      }),
      node("video-input-1", "videoInput", { assetId: "asset-video" }, { label: "Stock clip" }),
      node("stitch-1", "stitch", { clips: [{ trimStart: 2, trimEnd: 9 }] }),
      node("prompt-1", "prompt", { text: "ignored for timeline" })
    ];
    const edges = [
      edge("e-video-edit", "video-1", "edit-1"),
      edge("e-input-stitch", "video-input-1", "stitch-1")
    ];
    const result = buildTimelineClipsByNode(nodes, edges, [asset("asset-video", 12, "/thumb.jpg")]);
    expect(Object.keys(result).sort()).toEqual(["edit-1", "stitch-1"]);
    expect(result["edit-1"]).toHaveLength(2);
    expect(result["edit-1"][0]).toMatchObject({
      key: "e-video-edit::0",
      label: "Video A #1",
      sourceDuration: 8
    });
    expect(result["edit-1"][1]).toMatchObject({
      key: "e-video-edit::1",
      label: "Video A #2",
      sourceDuration: 8,
      config: { speed: 2, muted: true }
    });
    expect(result["stitch-1"]).toEqual([
      {
        key: "e-input-stitch",
        label: "Stock clip",
        sourceDuration: 12,
        thumbnailUrl: "/thumb.jpg",
        config: { trimStart: 2, trimEnd: 9 }
      }
    ]);
  });

  it("produces an empty map when no timeline nodes exist", () => {
    expect(buildTimelineClipsByNode([node("p", "prompt")], [], [])).toEqual({});
    expect(timelineDependencySignature([node("p", "prompt")], [])).toBe("");
  });

  it("keeps the timeline signature stable for unrelated edits and changes for relevant ones", () => {
    const baseNodes = [
      node("prompt-1", "prompt", { text: "first" }, { label: "Prompt" }),
      node("video-1", "video", { duration: 8, count: 1 }, { label: "Video A" }),
      node("edit-1", "edit", { clips: [{ trimStart: 0, trimEnd: 5 }] })
    ];
    const baseAssets = [asset("asset-video", 12, "/thumb.jpg")];
    const signature = timelineDependencySignature(baseNodes, baseAssets);

    // Typing prompt text, moving nodes, selecting them or updating run status
    // must not invalidate every timeline on the canvas.
    const unrelatedEdit = baseNodes.map((item) => {
      if (item.id === "prompt-1") {
        return {
          ...item,
          position: { x: 420, y: 133 },
          selected: true,
          data: { ...item.data, config: { text: "changed prompt text" }, runStatus: "running" as const }
        };
      }
      return item;
    });
    expect(timelineDependencySignature(unrelatedEdit, baseAssets)).toBe(signature);

    const videoDurationChanged = baseNodes.map((item) =>
      item.id === "video-1" ? { ...item, data: { ...item.data, config: { ...item.data.config, duration: 9 } } } : item
    );
    expect(timelineDependencySignature(videoDurationChanged, baseAssets)).not.toBe(signature);

    const clipChanged = baseNodes.map((item) =>
      item.id === "edit-1" ? { ...item, data: { ...item.data, config: { clips: [{ trimStart: 1, trimEnd: 5 }] } } } : item
    );
    expect(timelineDependencySignature(clipChanged, baseAssets)).not.toBe(signature);

    const videoLabelChanged = baseNodes.map((item) =>
      item.id === "video-1" ? { ...item, data: { ...item.data, label: "Renamed video" } } : item
    );
    expect(timelineDependencySignature(videoLabelChanged, baseAssets)).not.toBe(signature);

    expect(timelineDependencySignature(baseNodes, [asset("asset-video", 13, "/thumb.jpg")])).not.toBe(signature);
    expect(timelineDependencySignature(baseNodes, [asset("asset-video", 12, "/thumb-v2.jpg")])).not.toBe(signature);
  });
});
