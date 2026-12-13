"use client";

import { Handle, Position, type NodeProps } from "@xyflow/react";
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
  ScanLine,
  Scissors,
  Timer,
  TriangleAlert,
  Type,
  Workflow
} from "lucide-react";
import { NODE_DEFINITIONS } from "@/lib/workflow";
import { cn } from "@/lib/utils";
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

export function StudioFlowNode({ data, selected }: NodeProps<StudioNode>) {
  const definition = NODE_DEFINITIONS[data.nodeType];
  const Icon = ICONS[data.nodeType] || Workflow;
  const config = data.config || {};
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
      </div>

      <div className="relative h-[96px] px-3.5 py-3">
        <p className="line-clamp-2 text-[11px] leading-[16px] text-[var(--muted-strong)]">{summary}</p>
        {data.nodeType === "video" && typeof config.duration !== "undefined" ? (
          <div className="absolute bottom-3 left-3.5 flex items-center gap-2 text-[10px] text-[var(--muted)]">
            <span className="inline-flex items-center gap-1"><Timer className="size-2.5" /> {String(config.duration)}s</span>
            <span>·</span>
            <span>{String(config.aspectRatio || "16:9")}</span>
          </div>
        ) : null}
        {data.nodeType === "prompt" && config.text ? (
          <div className="absolute bottom-3 left-3.5 right-3.5 h-px bg-gradient-to-r from-white/[0.07] to-transparent" />
        ) : null}
      </div>

      <div className="pointer-events-none absolute inset-y-0 left-0 w-full">
        {definition.inputs.map((port, index) => (
          <div
            key={port.id}
            className="absolute left-3 text-[9px] uppercase tracking-[0.08em] text-[var(--muted)]"
            style={{ top: 62 + index * 21 }}
          >
            {port.label}
          </div>
        ))}
        {definition.outputs.map((port, index) => (
          <div
            key={port.id}
            className="absolute right-3 text-[9px] uppercase tracking-[0.08em] text-[var(--muted)]"
            style={{ top: 62 + index * 21 }}
          >
            {port.label}
          </div>
        ))}
      </div>

      {definition.inputs.map((port, index) => (
        <Handle
          key={port.id}
          type="target"
          position={Position.Left}
          id={port.id}
          style={{ top: 66 + index * 21, left: -5 }}
        />
      ))}
      {definition.outputs.map((port, index) => (
        <Handle
          key={port.id}
          type="source"
          position={Position.Right}
          id={port.id}
          style={{ top: 66 + index * 21, right: -5 }}
        />
      ))}
    </div>
  );
}



