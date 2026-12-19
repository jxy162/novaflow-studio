"use client";

import { memo, useMemo, useState } from "react";
import {
  AudioLines,
  Camera,
  Clapperboard,
  Film,
  Flag,
  Frame,
  Image,
  ImagePlus,
  ListPlus,
  ScanLine,
  Scissors,
  Search,
  Type,
  Workflow
} from "lucide-react";
import { NODE_DEFINITIONS } from "@/lib/workflow";
import type { WorkflowNodeType } from "@/lib/types";
import { Input } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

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

const ORDER: WorkflowNodeType[] = ["prompt", "imageInput", "imageGen", "videoInput", "audioInput", "video", "edit", "camera", "stitch", "extractFrame", "output"];

export const NodePalette = memo(function NodePalette({
  onAdd,
  onCustomAdd,
  onClose
}: {
  onAdd: (type: WorkflowNodeType) => void;
  onCustomAdd?: () => void;
  onClose?: () => void;
}) {
  const [search, setSearch] = useState("");
  const items = useMemo(
    () =>
      ORDER.filter((type) => {
        const definition = NODE_DEFINITIONS[type];
        return (
          !search.trim() ||
          definition.label.toLowerCase().includes(search.trim().toLowerCase()) ||
          definition.description.toLowerCase().includes(search.trim().toLowerCase())
        );
      }),
    [search]
  );

  return (
    <div className="flex h-full flex-col bg-[#0e1013]">
      <div className="border-b border-white/[0.065] p-3">
        <div className="mb-2 flex items-center justify-between px-1">
          <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--subtle)]">Nodes</span>
          <span className="text-[9px] text-[var(--subtle)]">拖拽或点击</span>
        </div>
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 size-3 -translate-y-1/2 text-[var(--subtle)]" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="搜索节点"
            className="h-8 rounded-lg pl-8 text-xs"
          />
        </div>
        {onCustomAdd ? (
          <button
            type="button"
            onClick={onCustomAdd}
            data-testid="node-palette-custom-add"
            className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-[var(--accent)]/25 bg-[var(--accent)]/[0.035] px-2 py-2 text-[10px] font-medium text-[var(--accent)] transition hover:bg-[var(--accent)]/[0.08]"
            title="自定义节点类型、数量与初始内容，一次添加到画布"
          >
            <ListPlus className="size-3.5" />
            自定义添加节点…
          </button>
        ) : null}
      </div>
      <div className="scrollbar-thin flex-1 space-y-1 overflow-y-auto p-2">
        <div className="px-2 pb-1 pt-2 text-[9px] uppercase tracking-[0.14em] text-[var(--subtle)]">生成与输入</div>
        {items.slice(0, 6).map((type) => (
          <PaletteItem key={type} type={type} onAdd={onAdd} onClose={onClose} />
        ))}
        <div className="px-2 pb-1 pt-4 text-[9px] uppercase tracking-[0.14em] text-[var(--subtle)]">剪辑与输出</div>
        {items.slice(6).map((type) => (
          <PaletteItem key={type} type={type} onAdd={onAdd} onClose={onClose} />
        ))}
      </div>
      <div className="border-t border-white/[0.065] p-3">
        <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
          <div className="flex items-center gap-2 text-[10px] font-medium text-[var(--muted)]">
            <Workflow className="size-3.5 text-[var(--accent)]" />
            轻量 DAG 执行器
          </div>
          <p className="mt-1.5 text-[9px] leading-4 text-[var(--subtle)]">
            只执行输出节点依赖的上游链路，支持异步模型轮询。
          </p>
        </div>
      </div>
    </div>
  );
});

function PaletteItem({
  type,
  onAdd,
  onClose
}: {
  type: WorkflowNodeType;
  onAdd: (type: WorkflowNodeType) => void;
  onClose?: () => void;
}) {
  const definition = NODE_DEFINITIONS[type];
  const Icon = ICONS[type];
  return (
    <button
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData("application/novaflow-node", type);
        event.dataTransfer.effectAllowed = "move";
      }}
      onClick={() => {
        onAdd(type);
        onClose?.();
      }}
      className={cn(
        "group flex w-full items-center gap-2.5 rounded-xl border border-transparent px-2.5 py-2.5 text-left transition hover:border-white/[0.07] hover:bg-white/[0.035]"
      )}
    >
      <span
        className="grid size-8 shrink-0 place-items-center rounded-lg transition group-hover:scale-105"
        style={{ background: `${definition.color}12`, color: definition.color }}
      >
        <Icon className="size-3.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[11px] font-medium text-[var(--muted-strong)] group-hover:text-white">
          {definition.label}
        </span>
        <span className="mt-0.5 block truncate text-[9px] text-[var(--subtle)]">{definition.description}</span>
      </span>
      <span className="text-lg leading-none text-[var(--subtle)] opacity-0 transition group-hover:opacity-100">+</span>
    </button>
  );
}
