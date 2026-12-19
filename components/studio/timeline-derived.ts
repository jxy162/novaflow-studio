import { NODE_DEFINITIONS, getNodePorts } from "@/lib/workflow";
import {
  hasExplicitClipSources,
  normalizeClip,
  resolveClipSourceIndices,
  type TimelineClipItem
} from "@/lib/timeline";
import type { StudioAsset, StudioNode } from "./types";

export type TimelineGraphEdge = {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
};

export type IncomingVideoSource = { edgeId: string; sourceId: string; label: string };

export type TimelineSourceMedia = {
  /** Stable key for this expanded media item (edge id, plus variant suffix). */
  key: string;
  /** Position in the node's expanded incoming media list; persisted in explicit clips. */
  sourceIndex: number;
  edgeId: string;
  sourceId: string;
  sourceNodeType: StudioNode["data"]["nodeType"];
  label: string;
  durationSeconds: number;
  thumbnailUrl?: string | null;
  previewUrl?: string | null;
  variantIndex: number;
  variantCount: number;
};

function videoInputHandles(node: StudioNode): Set<string> {
  return new Set(
    getNodePorts(node.data.nodeType, node.data.extraPorts)
      .inputs.filter((port) => port.dataType === "video")
      .map((port) => port.id)
  );
}

function hasVideoOutput(node: StudioNode): boolean {
  return getNodePorts(node.data.nodeType, node.data.extraPorts).outputs.some((port) => port.dataType === "video");
}

/**
 * Resolves incoming video edges with a node index. The previous implementation
 * scanned the entire node array per edge (O(edges × nodes)); this stays linear
 * and is shared by the node card, inspector timeline and clip reorder action.
 */
export function incomingVideoSources(nodeId: string, nodes: StudioNode[], edges: TimelineGraphEdge[]): IncomingVideoSource[] {
  const nodeById = new Map<string, StudioNode>();
  for (const node of nodes) nodeById.set(node.id, node);
  return incomingVideoSourcesIndexed(nodeId, nodeById, edges);
}

function incomingVideoSourcesIndexed(
  nodeId: string,
  nodeById: Map<string, StudioNode>,
  edges: TimelineGraphEdge[]
): IncomingVideoSource[] {
  const target = nodeById.get(nodeId);
  if (!target) return [];
  const handles = videoInputHandles(target);
  const result: IncomingVideoSource[] = [];
  for (const edge of edges) {
    if (edge.target !== nodeId || !edge.targetHandle || !handles.has(edge.targetHandle)) continue;
    const source = nodeById.get(edge.source);
    if (!source || !hasVideoOutput(source)) continue;
    result.push({
      edgeId: edge.id,
      sourceId: source.id,
      label: source.data.label || NODE_DEFINITIONS[source.data.nodeType].label
    });
  }
  return result;
}

export function estimateVideoOutputs(nodeId: string, nodes: StudioNode[]): number {
  const node = nodes.find((item) => item.id === nodeId);
  return estimateVideoOutputsForNode(node);
}

function estimateVideoOutputsForNode(node: StudioNode | undefined): number {
  if (node?.data.nodeType === "video") {
    const count = Number(node.data.config.count);
    return Math.max(1, Math.min(4, Math.round(Number.isFinite(count) ? count : 1)));
  }
  return 1;
}

function estimateVideoDurationIndexed(
  nodeId: string,
  nodeById: Map<string, StudioNode>,
  assetsById: Map<string, StudioAsset>,
  sourcesByNode: Map<string, IncomingVideoSource[]>,
  edges: TimelineGraphEdge[],
  stack: Set<string>
): number {
  if (stack.has(nodeId)) return 5;
  const node = nodeById.get(nodeId);
  if (!node) return 5;
  const nextStack = new Set(stack);
  nextStack.add(nodeId);
  const config = node.data.config || {};

  if (node.data.nodeType === "videoInput") {
    const asset = assetsById.get(String(config.assetId || ""));
    const duration = Number(asset?.durationSeconds);
    return Number.isFinite(duration) && duration > 0 ? duration : 5;
  }
  if (node.data.nodeType === "video") {
    const duration = Number(config.duration);
    return Number.isFinite(duration) && duration > 0 ? duration : 5;
  }
  if (node.data.nodeType === "camera") {
    let upstream = sourcesByNode.get(nodeId);
    if (!upstream) {
      upstream = incomingVideoSourcesIndexed(nodeId, nodeById, edges);
      sourcesByNode.set(nodeId, upstream);
    }
    if (upstream.length) {
      const duration = estimateVideoDurationIndexed(upstream[0].sourceId, nodeById, assetsById, sourcesByNode, edges, nextStack);
      if (Number.isFinite(duration) && duration > 0) return duration;
    }
    const duration = Number(config.duration);
    return Number.isFinite(duration) && duration > 0 ? duration : 5;
  }
  if (node.data.nodeType === "edit" || node.data.nodeType === "stitch") {
    let upstream = sourcesByNode.get(nodeId);
    if (!upstream) {
      upstream = incomingVideoSourcesIndexed(nodeId, nodeById, edges);
      sourcesByNode.set(nodeId, upstream);
    }
    const clips = Array.isArray(config.clips) ? config.clips : [];
    const sourceDurations: number[] = [];
    for (const source of upstream) {
      const sourceDuration = estimateVideoDurationIndexed(source.sourceId, nodeById, assetsById, sourcesByNode, edges, nextStack);
      const variantCount = estimateVideoOutputsForNode(nodeById.get(source.sourceId));
      for (let variant = 0; variant < variantCount; variant += 1) sourceDurations.push(sourceDuration);
    }
    let total = 0;
    for (const resolved of resolveClipSourceIndices(clips, sourceDurations.length)) {
      const rawClip = clips[resolved.clipIndex];
      const clipConfig = rawClip && typeof rawClip === "object" && !Array.isArray(rawClip) ? (rawClip as Record<string, unknown>) : {};
      total += normalizeClip({
        key: `${resolved.clipIndex}`,
        label: "",
        sourceDuration: sourceDurations[resolved.sourceIndex],
        config: clipConfig
      }).duration;
    }
    return total > 0 ? total : 5;
  }
  return 5;
}

/**
 * Expand every incoming video edge into the concrete media items available to
 * each edit/stitch node. Multi-output video generators contribute one item per
 * variant, matching the renderer's flattened `videos` input ordering.
 *
 * This pool is used both for the legacy timeline preview and for the
 * workbench media bin (including sources temporarily removed from the cut).
 */
export function buildTimelineMediaByNode(
  nodes: StudioNode[],
  edges: TimelineGraphEdge[],
  assets: StudioAsset[]
): Record<string, TimelineSourceMedia[]> {
  const result: Record<string, TimelineSourceMedia[]> = {};
  if (!nodes.some((node) => node.data.nodeType === "edit" || node.data.nodeType === "stitch")) return result;
  const nodeById = new Map<string, StudioNode>();
  for (const node of nodes) nodeById.set(node.id, node);
  const assetsById = new Map<string, StudioAsset>();
  for (const asset of assets) assetsById.set(asset.id, asset);
  const sourcesByNode = new Map<string, IncomingVideoSource[]>();

  for (const node of nodes) {
    if (node.data.nodeType !== "edit" && node.data.nodeType !== "stitch") continue;
    const sources = incomingVideoSourcesIndexed(node.id, nodeById, edges);
    sourcesByNode.set(node.id, sources);
    const media: TimelineSourceMedia[] = [];
    for (const source of sources) {
      const sourceNode = nodeById.get(source.sourceId);
      if (!sourceNode) continue;
      let thumbnailUrl: string | null = null;
      let previewUrl: string | null = null;
      if (sourceNode.data.nodeType === "videoInput") {
        const sourceConfig = sourceNode.data.config || {};
        const asset = assetsById.get(String(sourceConfig.assetId || ""));
        thumbnailUrl = asset?.thumbnailUrl ?? null;
        const rawUrl = asset?.url || String(sourceConfig.url || "").trim();
        previewUrl = rawUrl || null;
      }
      const sourceDuration = estimateVideoDurationIndexed(
        source.sourceId,
        nodeById,
        assetsById,
        sourcesByNode,
        edges,
        new Set<string>()
      );
      const variantCount = estimateVideoOutputsForNode(sourceNode);
      for (let variant = 0; variant < variantCount; variant += 1) {
        media.push({
          key: variantCount > 1 ? `${source.edgeId}::${variant}` : source.edgeId,
          sourceIndex: media.length,
          edgeId: source.edgeId,
          sourceId: source.sourceId,
          sourceNodeType: sourceNode.data.nodeType,
          label: variantCount > 1 ? `${source.label} #${variant + 1}` : source.label,
          durationSeconds: sourceDuration,
          thumbnailUrl,
          previewUrl,
          variantIndex: variant,
          variantCount
        });
      }
    }
    result[node.id] = media;
  }
  return result;
}

/**
 * Builds the compact/full timeline snapshot for every edit/stitch node in one
 * pass. Kept pure so the Studio client can cache it by a dependency signature.
 *
 * Legacy configs keep positional mapping. Explicit configs (written by the
 * workbench) use `sourceIndex`, which allows split/duplicate/reorder/omit
 * operations without modifying incoming graph edges.
 */
export function buildTimelineClipsByNode(
  nodes: StudioNode[],
  edges: TimelineGraphEdge[],
  assets: StudioAsset[]
): Record<string, TimelineClipItem[]> {
  const result: Record<string, TimelineClipItem[]> = {};
  const mediaByNode = buildTimelineMediaByNode(nodes, edges, assets);
  for (const node of nodes) {
    if (node.data.nodeType !== "edit" && node.data.nodeType !== "stitch") continue;
    const media = mediaByNode[node.id] ?? [];
    const clips = Array.isArray(node.data.config.clips) ? node.data.config.clips : [];
    const explicit = hasExplicitClipSources(clips);
    const seenKeys = new Set<string>();
    const items: TimelineClipItem[] = [];
    for (const resolved of resolveClipSourceIndices(clips, media.length)) {
      const mediaItem = media[resolved.sourceIndex];
      const rawClip = clips[resolved.clipIndex];
      const clipConfig = rawClip && typeof rawClip === "object" && !Array.isArray(rawClip) ? (rawClip as Record<string, unknown>) : {};
      let key = explicit
        ? typeof clipConfig.id === "string" && clipConfig.id.trim()
          ? clipConfig.id.trim()
          : `${mediaItem.key}::seg-${resolved.clipIndex}`
        : mediaItem.key;
      if (seenKeys.has(key)) key = `${key}::${resolved.clipIndex}`;
      seenKeys.add(key);
      items.push({
        key,
        label: mediaItem.label,
        sourceDuration: mediaItem.durationSeconds,
        thumbnailUrl: mediaItem.thumbnailUrl ?? null,
        previewUrl: mediaItem.previewUrl ?? null,
        sourceIndex: mediaItem.sourceIndex,
        config: clipConfig
      });
    }
    result[node.id] = items;
  }
  return result;
}

/**
 * Single-node convenience wrapper for the workbench route.
 */
export function buildTimelineMediaForNode(
  nodeId: string,
  nodes: StudioNode[],
  edges: TimelineGraphEdge[],
  assets: StudioAsset[]
): TimelineSourceMedia[] {
  return buildTimelineMediaByNode(nodes, edges, assets)[nodeId] ?? [];
}

export function buildTimelineClipsForNode(
  nodeId: string,
  nodes: StudioNode[],
  edges: TimelineGraphEdge[],
  assets: StudioAsset[]
): TimelineClipItem[] {
  return buildTimelineClipsByNode(nodes, edges, assets)[nodeId] ?? [];
}

/**
 * Stable cache key for timeline derivation. Position, selection, run status and
 * unrelated prompt text are intentionally ignored so typing in a prompt node
 * does not invalidate/re-render every timeline on the canvas.
 */
export function timelineDependencySignature(nodes: StudioNode[], assets: StudioAsset[]): string {
  const nodeParts: unknown[] = [];
  let hasRelevantNode = false;
  for (const node of nodes) {
    const type = node.data.nodeType;
    if (type !== "video" && type !== "videoInput" && type !== "camera" && type !== "edit" && type !== "stitch") continue;
    hasRelevantNode = true;
    const config = node.data.config || {};
    nodeParts.push([
      node.id,
      type,
      node.data.label,
      node.data.extraPorts?.inputs?.map((port) => [port.id, port.dataType, port.label]) ?? null,
      node.data.extraPorts?.outputs?.map((port) => [port.id, port.dataType, port.label]) ?? null,
      config.clips ?? null,
      config.count ?? null,
      config.duration ?? null,
      config.assetId ?? null,
      config.url ?? null
    ]);
  }
  if (!hasRelevantNode) return "";
  const assetParts = assets.map((asset) => [
    asset.id,
    asset.durationSeconds ?? null,
    asset.thumbnailUrl ?? null,
    asset.url ?? null
  ]);
  return JSON.stringify([nodeParts, assetParts]);
}
