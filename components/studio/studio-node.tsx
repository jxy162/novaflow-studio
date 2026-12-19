"use client";

import { createContext, memo, useCallback, useContext, useEffect } from "react";
import { Handle, Position, useUpdateNodeInternals, type NodeProps } from "@xyflow/react";
import {
  AudioLines,
  Camera,
  Check,
  Clapperboard,
  Film,
  Flag,
  Frame,
  Image,
  ImagePlus,
  LoaderCircle,
  Maximize2,
  ScanLine,
  Scissors,
  Timer,
  TriangleAlert,
  Type,
  Workflow
} from "lucide-react";
import { NODE_DEFINITIONS, getNodePorts } from "@/lib/workflow";
import type { NodeDataType } from "@/lib/types";
import type { TimelineClipItem } from "@/lib/timeline";
import { cn } from "@/lib/utils";
import { ClipTimeline } from "./clip-timeline";
import { CameraPrevisStage } from "./camera-previs";
import type { StudioNode } from "./types";
const ICONS = {
  prompt: Type,
  imageInput: ImagePlus,
  imageGen: Image,
  videoInput: Film,
  audioInput: AudioLines,
  video: Clapperboard,
  edit: Scissors,
  camera: Camera,
  stitch: Frame,
  extractFrame: ScanLine,
  output: Flag
};

const PORT_COLORS: Record<NodeDataType, string> = {
  text: "#f4c95d",
  image: "#56cfe1",
  video: "#c6ff4a",
  audio: "#7dd3fc"
};

export type StudioNodeActions = {
  updateConfig: (nodeId: string, patch: Record<string, unknown>) => void;
  enterFocus: (nodeId: string) => void;
};

export const StudioNodeActionsContext = createContext<StudioNodeActions | null>(null);
export const StudioNodeTimelineContext = createContext<Record<string, TimelineClipItem[]>>({});
const EMPTY_TIMELINE_CLIPS: TimelineClipItem[] = [];

export const StudioFlowNode = memo(function StudioFlowNode({ id, data, selected }: NodeProps<StudioNode>) {
  const actions = useContext(StudioNodeActionsContext);
  const definition = NODE_DEFINITIONS[data.nodeType];
  const Icon = ICONS[data.nodeType] || Workflow;
  const config = data.config || {};
  const { inputs: inputPorts, outputs: outputPorts } = getNodePorts(data.nodeType, data.extraPorts);
  const updateNodeInternals = useUpdateNodeInternals();
  const portSignature = `${inputPorts.map((port) => `${port.id}:${port.dataType}`).join(",")}|${outputPorts.map((port) => `${port.id}:${port.dataType}`).join(",")}`;

  useEffect(() => {
    // Do not force an early measurement before React Flow's fitView has seen
    // every node; updating internals after the first paint keeps both the
    // initial fit and handle positions correct.
    const timer = window.setTimeout(() => updateNodeInternals(id), 120);
    return () => window.clearTimeout(timer);
  }, [id, portSignature, updateNodeInternals]);

  const updateConfig = actions?.updateConfig;
  const handleCameraConfigChange = useCallback(
    (patch: Record<string, unknown>) => {
      updateConfig?.(id, patch);
    },
    [id, updateConfig]
  );

  const summary =
    data.nodeType === "prompt"
      ? String(config.text || "点击右侧填写提示词")
      : data.nodeType === "imageInput"
        ? config.assetId
          ? "已选择本地素材"
          : String(config.url || "上传或填写图片 URL")
        : data.nodeType === "imageGen"
          ? config.providerId
            ? String(config.model || "请选择图片模型")
            : "请选择模型服务"
          : data.nodeType === "videoInput"
            ? config.assetId
              ? "已选择视频资产"
              : String(config.url || "上传或填写视频 URL")
          : data.nodeType === "audioInput"
            ? config.assetId
              ? "已选择音频资产"
              : String(config.url || "上传或填写音频 URL")
            : data.nodeType === "video"
              ? config.providerId
                ? String(config.model || "请选择模型")
                : "请选择模型服务"
              : data.nodeType === "camera"
                ? String(config.preset || "dolly-in") + " · 3D 预演"
                : data.nodeType === "edit"
                  ? String(config.width || 1280) + " × " + String(config.height || 720) + " · " + String(config.audioMode || "concat")
                  : data.nodeType === "stitch"
                    ? String(config.width || 1280) + " × " + String(config.height || 720) + " · " + String(config.fps || 24) + "fps"
                    : data.nodeType === "extractFrame"
                      ? "时间点 " + String(config.timestamp || 0) + "s"
                      : String(config.filename || "登记到资产库");

  return (
    <div
      className={cn(
        "group relative w-full overflow-visible rounded-2xl border bg-[#171a20] shadow-[0_14px_44px_rgba(0,0,0,.42)] transition-all duration-200",
        selected
          ? "border-[var(--accent)]/55 shadow-[0_0_0_1px_rgba(198,255,74,.12),0_18px_58px_rgba(0,0,0,.46)]"
          : "border-white/[0.13] hover:border-white/[0.22]",
        data.runStatus === "error" && "border-red-400/45",
        data.runStatus === "running" && "border-[var(--accent)]/50"
      )}
    >
      <div className="flex items-center gap-2.5 border-b border-white/[0.06] px-3.5 py-3">
        <div
          className="grid size-7 shrink-0 place-items-center rounded-lg"
          style={{ background: `${definition.color}14`, color: definition.color }}
        >
          <Icon className="size-3.5" strokeWidth={1.8} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[12px] font-medium leading-4">{data.label}</div>
          <div className="mt-0.5 text-[9px] uppercase tracking-[0.12em] text-[var(--subtle)]">
            {definition.label}
          </div>
        </div>
        <span
          className={cn(
            "grid size-5 place-items-center rounded-full",
            data.runStatus === "running"
              ? "bg-[var(--accent)]/[0.08] text-[var(--accent)]"
              : data.runStatus === "success"
                ? "bg-[var(--success)]/[0.08] text-[var(--success)]"
                : data.runStatus === "error"
                  ? "bg-red-500/[0.08] text-red-400"
                  : "text-[var(--subtle)] opacity-0 group-hover:opacity-100"
          )}
        >
          {data.runStatus === "running" ? (
            <LoaderCircle className="size-3 animate-spin" />
          ) : data.runStatus === "success" ? (
            <Check className="size-3" />
          ) : data.runStatus === "error" ? (
            <TriangleAlert className="size-3" />
          ) : (
            <span className="size-1.5 rounded-full bg-white/20" />
          )}
        </span>
        {actions?.enterFocus ? (
          <button
            type="button"
            className={cn(
              "nodrag nokey grid size-5 shrink-0 place-items-center rounded-md text-[var(--subtle)] transition hover:bg-[var(--accent)]/[0.12] hover:text-[var(--accent)]",
              selected ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            )}
            title="聚焦编辑（放大并居中节点）"
            aria-label="聚焦编辑"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              actions.enterFocus(id);
            }}
          >
            <Maximize2 className="size-3" />
          </button>
        ) : null}
      </div>

      <div className="flex min-h-[96px] flex-col justify-between gap-2 px-3.5 py-3">
        <p className="line-clamp-2 text-[11px] leading-[16px] text-[var(--muted-strong)]">{summary}</p>
        {data.nodeType === "video" && typeof config.duration !== "undefined" ? (
          <div className="flex items-center gap-2 text-[10px] text-[var(--muted)]">
            <span className="inline-flex items-center gap-1"><Timer className="size-2.5" /> {String(config.duration)}s</span>
            <span>·</span>
            <span>{String(config.aspectRatio || "16:9")}</span>
          </div>
        ) : null}
        {data.nodeType === "edit" || data.nodeType === "stitch" ? (
          <StudioNodeTimelinePreview nodeId={id} transition={String(config.transition || "cut")} />
        ) : null}
        {data.nodeType === "camera" ? (
          <div
            className="nodrag nopan cursor-default"
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
          >
            <CameraPrevisStage
              compact
              config={config}
              onChange={handleCameraConfigChange}
            />
          </div>
        ) : null}
      </div>

      {inputPorts.length > 0 || outputPorts.length > 0 ? (
        <div className="grid grid-cols-2 gap-x-2 border-t border-white/[0.055] pb-1.5 pt-1.5">
          <div className="min-w-0">
            {inputPorts.map((port) => (
              <div key={port.id} className="relative flex h-[21px] min-w-0 items-center pl-3.5 pr-1">
                <Handle
                  type="target"
                  position={Position.Left}
                  id={port.id}
                  style={{ background: PORT_COLORS[port.dataType], borderColor: "#171a20" }}
                />
                <span className="truncate text-[8px] font-medium uppercase tracking-[0.09em] text-[var(--muted)]" title={`${port.label} · ${port.dataType}`}>
                  {port.label}
                </span>
              </div>
            ))}
          </div>
          <div className="min-w-0">
            {outputPorts.map((port) => (
              <div key={port.id} className="relative flex h-[21px] min-w-0 items-center justify-end pl-1 pr-3.5">
                <span className="truncate text-right text-[8px] font-medium uppercase tracking-[0.09em] text-[var(--muted)]" title={`${port.label} · ${port.dataType}`}>
                  {port.label}
                </span>
                <Handle
                  type="source"
                  position={Position.Right}
                  id={port.id}
                  style={{ background: PORT_COLORS[port.dataType], borderColor: "#171a20" }}
                />
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
});

function StudioNodeTimelinePreview({ nodeId, transition }: { nodeId: string; transition: string }) {
  const timelineClipsByNode = useContext(StudioNodeTimelineContext);
  const timelineClips = timelineClipsByNode[nodeId] ?? EMPTY_TIMELINE_CLIPS;
  if (!timelineClips.length) {
    return (
      <div className="rounded-lg border border-dashed border-white/[0.08] px-2.5 py-2 text-[9px] leading-4 text-[var(--subtle)]">
        连接视频输入后，在节点旁浮窗中修剪时间轴
      </div>
    );
  }
  return (
    // Only the embedded transport / scrubber are `nodrag`; the surrounding
    // header and empty padding stay available so the node can still be dragged
    // from its clip preview instead of being swallowed by the whole wrapper.
    <div className="cursor-default">
      <ClipTimeline clips={timelineClips} transition={transition} compact />
    </div>
  );
}
