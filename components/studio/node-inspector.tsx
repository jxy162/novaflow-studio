"use client";

import { useEffect, useState } from "react";
import { isHappyWan } from "@/lib/continuity";
import { blockingGuide } from "@/lib/blocking";
import { FinishingFields } from "./finishing-fields";
import Link from "next/link";
import {
  AudioLines,
  Camera,
  Clapperboard,
  Expand,
  ExternalLink,
  Film,
  Flag,
  Frame,
  Image,
  ImagePlus,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Plus,
  ScanLine,
  Scissors,
  Shrink,
  Trash2,
  Type,
  UploadCloud,
  UsersRound,
  WandSparkles,
  Workflow,
  X
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/primitives";
import {
  MAX_EXTRA_INPUT_PORTS,
  MAX_EXTRA_OUTPUT_PORTS,
  NODE_DATA_TYPE_LABELS,
  NODE_DEFINITIONS,
  allowedExtraInputDataTypes,
  canCustomizeNodeInputs,
  canCustomizeNodeOutputs,
  changeExtraPortDataType,
  createExtraPort,
  defaultExtraInputDataType,
  getNodePorts
} from "@/lib/workflow";
import { NODE_DEFAULT_CONFIG } from "@/lib/node-defaults";
import { getProviderModels } from "@/lib/provider-presets";
import {
  modelModeLabel,
  modelSupportsImage,
  modelSupportsVideo,
  type NodeDataType,
  type NodeExtraPorts,
  type ProviderModel,
  type ProviderPublic
} from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  hasExplicitClipSources,
  resolveClipSourceIndices,
  type TimelineClipItem
} from "@/lib/timeline";
import type { StudioAsset, StudioNode } from "./types";
import type { CharacterDto, WhiteModelDto } from "@/lib/character";
import { ImageSourceFields } from "./image-input-fields";
import { CameraPrevisStage } from "./camera-previs";
import { ClipTimeline } from "./clip-timeline";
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

export function NodeInspector({
  node,
  providers,
  assets,
  characters = [],
  whiteModels = [],
  incomingVideoCount = 0,
  onChange,
  onReplaceConfig,
  onDelete,
  onAssetAdded,
  onClose,
  onExtraPortsChange,
  focused = false,
  onToggleFocus,
  expanded = false,
  onToggleExpanded,
  onOpenWorkbench,
  timelineClips,
  onReorderClips,
  editable = true
}: {
  node: StudioNode | null;
  providers: ProviderPublic[];
  assets: StudioAsset[];
  characters?: CharacterDto[];
  whiteModels?: WhiteModelDto[];
  incomingVideoCount?: number;
  onChange: (patch: Record<string, unknown>, label?: string) => void;
  onReplaceConfig?: (config: Record<string, unknown>) => void;
  onDelete: () => void;
  onAssetAdded: (asset: StudioAsset) => void;
  onClose?: () => void;
  onExtraPortsChange?: (next: NodeExtraPorts) => void;
  focused?: boolean;
  onToggleFocus?: () => void;
  expanded?: boolean;
  onToggleExpanded?: () => void;
  onOpenWorkbench?: () => void | Promise<void>;
  timelineClips?: TimelineClipItem[];
  onReorderClips?: (fromIndex: number, toIndex: number) => void;
  editable?: boolean;
}) {
  if (!node) {
    return (
      <div className="flex h-full w-full min-w-0 flex-1 flex-col bg-[#0e1013]">
        <div className="flex h-12 items-center justify-between border-b border-white/[0.065] px-4">
          <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--subtle)]">Inspector</span>
          {onClose ? <button onClick={onClose} className="text-[var(--subtle)] hover:text-white"><X className="size-4" /></button> : null}
        </div>
        <div className="grid flex-1 place-items-center p-8 text-center">
          <div>
            <div className="mx-auto mb-3 grid size-11 place-items-center rounded-2xl border border-white/[0.07] bg-white/[0.02]">
              <Clapperboard className="size-4 text-[var(--subtle)]" />
            </div>
            <div className="text-xs font-medium text-[var(--muted)]">未选择节点</div>
            <p className="mt-1.5 text-[10px] leading-4 text-[var(--subtle)]">点击画布中的节点以编辑参数。</p>
          </div>
        </div>
      </div>
    );
  }

  const definition = NODE_DEFINITIONS[node.data.nodeType];
  const Icon = ICONS[node.data.nodeType];
  const config = node.data.config || {};

  return (
    <div className="flex h-full w-full min-w-0 flex-1 flex-col bg-[#0e1013]">
      <div className="border-b border-white/[0.065] p-4">
        <div className="flex items-center gap-2.5">
          <span
            className="grid size-9 shrink-0 place-items-center rounded-xl"
            style={{ background: `${definition.color}12`, color: definition.color }}
          >
            <Icon className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-medium">{definition.label}</div>
            <div className="mt-0.5 text-[9px] uppercase tracking-[0.12em] text-[var(--subtle)]">{node.id}</div>
          </div>
          <button
            onClick={onDelete}
            className="nokey grid size-7 shrink-0 place-items-center rounded-lg text-[var(--subtle)] transition hover:bg-red-500/[0.08] hover:text-red-400"
            title="删除节点"
          >
            <Trash2 className="size-3.5" />
          </button>
          {onClose ? (
            <button
              onClick={onClose}
              className="nokey grid size-7 shrink-0 place-items-center rounded-lg text-[var(--subtle)] hover:bg-white/[0.05] hover:text-white"
              title="关闭节点编辑"
              aria-label="关闭节点编辑"
            >
              <X className="size-4" />
            </button>
          ) : null}
        </div>
        {onToggleFocus || onOpenWorkbench || onToggleExpanded ? (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {onToggleFocus ? (
            <button
              type="button"
              onClick={onToggleFocus}
              data-testid="node-inspector-focus"
              className={cn(
                "nokey flex h-7 shrink-0 items-center justify-center gap-1 rounded-lg border px-2 text-[9px] font-medium whitespace-nowrap transition",
                focused
                  ? "border-[var(--accent)]/35 bg-[var(--accent)]/[0.12] text-[var(--accent)] hover:bg-[var(--accent)]/[0.18]"
                  : "border-white/[0.09] bg-white/[0.025] text-[var(--muted)] hover:border-white/[0.18] hover:text-white"
              )}
              title={focused ? "退出聚焦编辑" : "聚焦编辑（放大并居中节点）"}
              aria-label={focused ? "退出聚焦编辑" : "聚焦编辑"}
            >
              {focused ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
              {focused ? "退出聚焦" : "聚焦编辑"}
            </button>
          ) : null}
          {onOpenWorkbench ? (
            <button
              type="button"
              onClick={() => void onOpenWorkbench()}
              className="nokey flex h-7 flex-1 shrink-0 items-center justify-center gap-1 rounded-lg border border-[#ffb86b]/30 bg-[#ffb86b]/[0.11] px-2.5 text-[9px] font-semibold whitespace-nowrap text-[#ffcf9e] transition hover:border-[#ffb86b]/50 hover:bg-[#ffb86b]/[0.17]"
              title="打开独立的全屏剪辑工作台：实时预览、分割片段、多轨、音乐与导出设置"
              aria-label="打开剪辑工作台"
              data-testid="open-edit-workbench"
            >
              <Clapperboard className="size-3.5" />
              剪辑工作台
            </button>
          ) : null}
          {onToggleExpanded ? (
            <button
              type="button"
              onClick={onToggleExpanded}
              className={cn(
                "nokey flex h-7 shrink-0 items-center justify-center gap-1 rounded-lg border px-2 text-[9px] font-medium whitespace-nowrap transition",
                expanded
                  ? "border-[var(--accent)]/35 bg-[var(--accent)]/[0.12] text-[var(--accent)] hover:bg-[var(--accent)]/[0.18]"
                  : "border-white/[0.09] bg-white/[0.025] text-[var(--muted)] hover:border-white/[0.18] hover:text-white"
              )}
              title={expanded ? "退出全屏预演（Esc）" : "全屏预演：在整屏画布上观察运镜轨迹与舞台"}
              aria-label={expanded ? "退出全屏预演" : "全屏预演"}
              data-testid="node-inspector-expand"
            >
              {expanded ? <Shrink className="size-3.5" /> : <Expand className="size-3.5" />}
              {expanded ? "退出全屏" : "全屏编辑"}
            </button>
          ) : null}
          </div>
        ) : null}
      </div>

      <div className="scrollbar-thin flex-1 space-y-5 overflow-y-auto p-4">
        <Field label="节点名称">
          <Input value={node.data.label} onChange={(event) => onChange({}, event.target.value)} />
        </Field>

        {node.data.nodeType === "prompt" ? (
          <>
            <Field label="提示词" hint="支持 {{input.key}}">
              <Textarea
                value={String(config.text || "")}
                onChange={(event) => onChange({ text: event.target.value })}
                placeholder="描述镜头内容、运动、光线、质感与节奏..."
                className="min-h-48 leading-6"
              />
            </Field>
            <div className="rounded-xl border border-white/[0.06] bg-white/[0.018] p-3">
              <div className="text-[10px] font-medium text-[var(--muted)]">运行时变量</div>
              <p className="mt-1.5 text-[9px] leading-4 text-[var(--subtle)]">
                用 <code className="rounded bg-white/[0.06] px-1 font-mono">{`{{input.style}}`}</code> 引用提交任务时的参数。
              </p>
            </div>
          </>
        ) : null}

        {node.data.nodeType === "imageInput" ? (
          <ImageSourceFields
            config={config}
            assets={assets}
            onChange={onChange}
            onAssetAdded={onAssetAdded}
          />
        ) : null}

        {node.data.nodeType === "imageGen" ? (
          <ImageGenFields config={config} providers={providers} onChange={onChange} />
        ) : null}

        {node.data.nodeType === "videoInput" ? (
          <VideoSourceFields config={config} assets={assets} onChange={onChange} />
        ) : null}

        {node.data.nodeType === "audioInput" ? (
          <AudioFields config={config} assets={assets} onChange={onChange} />
        ) : null}

        {node.data.nodeType === "video" ? (
          <>
            <CharacterFields
              config={config}
              assets={assets}
              characters={characters}
              whiteModels={whiteModels}
              onChange={onChange}
            />
            <VideoFields config={config} providers={providers} onChange={onChange} />
            <CameraPromptFields config={config} onChange={onChange} />
          </>
        ) : null}

        {node.data.nodeType === "edit" ? (
          <TimelineFields
            mode="edit"
            config={config}
            assets={assets}
            clipCount={incomingVideoCount}
            timelineClips={timelineClips}
            onReorderClips={onReorderClips}
            editable={editable}
            onChange={onChange}
          />
        ) : null}

        {node.data.nodeType === "stitch" ? (
          <TimelineFields
            mode="stitch"
            config={config}
            assets={assets}
            clipCount={incomingVideoCount}
            timelineClips={timelineClips}
            onReorderClips={onReorderClips}
            editable={editable}
            onChange={onChange}
          />
        ) : null}

        {node.data.nodeType === "camera" ? (
          <CameraFields config={config} onChange={onChange} />
        ) : null}

        {node.data.nodeType === "extractFrame" ? (
          <>
            <Field label="时间点（秒）">
              <Input
                type="number"
                step={0.1}
                min={0}
                value={Number(config.timestamp) || 0}
                onChange={(event) => onChange({ timestamp: Number(event.target.value) })}
              />
            </Field>
            <InfoBox>使用 ffmpeg 从输入视频的指定时间点提取一张 JPG 图片。</InfoBox>
          </>
        ) : null}

        {node.data.nodeType === "output" ? (
          <>
            <Field label="文件前缀">
              <Input
                value={String(config.filename || "")}
                onChange={(event) => onChange({ filename: event.target.value })}
                placeholder="shot-01"
              />
            </Field>
            <InfoBox>输出节点决定本次运行的最终资产。若存在多个输出节点，会全部执行。</InfoBox>
          </>
        ) : null}

        <PortEditor node={node} onChange={onExtraPortsChange} />

        <AllConfigJson
          nodeType={node.data.nodeType}
          config={config}
          onChange={onReplaceConfig || ((next) => onChange(next))}
        />
      </div>
    </div>
  );
}

function PortEditor({
  node,
  onChange
}: {
  node: StudioNode;
  onChange?: (next: NodeExtraPorts) => void;
}) {
  if (!onChange) return null;
  const nodeType = node.data.nodeType;
  const extraPorts = node.data.extraPorts;
  const extraInputs = extraPorts?.inputs ?? [];
  const extraOutputs = extraPorts?.outputs ?? [];
  const ports = getNodePorts(nodeType, extraPorts);
  const allowedInputTypes = allowedExtraInputDataTypes(nodeType);
  const canAddInput = canCustomizeNodeInputs(nodeType) && extraInputs.length < MAX_EXTRA_INPUT_PORTS;
  const canAddOutput = canCustomizeNodeOutputs(nodeType) && extraOutputs.length < MAX_EXTRA_OUTPUT_PORTS;

  function addInput() {
    const port = createExtraPort(nodeType, "inputs", defaultExtraInputDataType(nodeType), extraPorts);
    onChange?.({ ...extraPorts, inputs: [...extraInputs, port] });
  }

  function addOutput() {
    const dataType = NODE_DEFINITIONS[nodeType].outputs[0]?.dataType ?? "video";
    const port = createExtraPort(nodeType, "outputs", dataType, extraPorts);
    onChange?.({ ...extraPorts, outputs: [...extraOutputs, port] });
  }

  return (
    <div className="rounded-xl border border-white/[0.06] bg-white/[0.018] p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[10px] font-medium text-[var(--muted-strong)]">
          <Workflow className="size-3.5 text-[var(--accent)]" /> 端口配置
        </div>
        <span className="rounded-full border border-white/[0.07] px-2 py-0.5 text-[9px] text-[var(--muted)]">
          输入 {ports.inputs.length} · 输出 {ports.outputs.length}
        </span>
      </div>
      <p className="mt-1.5 text-[9px] leading-4 text-[var(--subtle)]">
        基础端口保持固定；额外输入仅开放节点已支持的输入类型，额外输出共享节点结果。
      </p>

      {extraInputs.length || canAddInput ? (
        <div className="mt-3 space-y-1.5">
          <div className="text-[9px] uppercase tracking-[0.12em] text-[var(--subtle)]">额外输入</div>
          {extraInputs.map((port) => {
            const inputTypeOptions = allowedInputTypes.includes(port.dataType) ? allowedInputTypes : [port.dataType, ...allowedInputTypes];
            return (
              <div key={port.id} className="flex items-center gap-2">
                <Select
                  value={port.dataType}
                  onChange={(event) =>
                    onChange({
                      ...extraPorts,
                      inputs: changeExtraPortDataType(nodeType, "inputs", extraPorts, port.id, event.target.value as NodeDataType)
                    })
                  }
                  className="h-8 w-[76px] shrink-0 text-[10px]"
                  aria-label={`${port.label} 数据类型`}
                >
                  {inputTypeOptions.map((type) => (
                    <option key={type} value={type}>{NODE_DATA_TYPE_LABELS[type]}</option>
                  ))}
                </Select>
                <span className="min-w-0 flex-1 truncate text-[10px] text-[var(--muted-strong)]">{port.label}</span>
                <button
                  type="button"
                  onClick={() => onChange({ ...extraPorts, inputs: extraInputs.filter((item) => item.id !== port.id) })}
                  className="grid size-7 shrink-0 place-items-center rounded-lg text-[var(--subtle)] transition hover:bg-red-500/[0.08] hover:text-red-400"
                  title="移除输入端口"
                  aria-label={`移除输入端口 ${port.label}`}
                >
                  <Trash2 className="size-3" />
                </button>
              </div>
            );
          })}
          {canAddInput ? (
            <Button type="button" size="sm" variant="subtle" className="h-7 w-full justify-center text-[10px]" onClick={addInput}>
              <Plus className="size-3" /> 添加输入端口
            </Button>
          ) : null}
        </div>
      ) : null}

      {extraOutputs.length || canAddOutput ? (
        <div className="mt-3 space-y-1.5">
          <div className="text-[9px] uppercase tracking-[0.12em] text-[var(--subtle)]">额外输出</div>
          {extraOutputs.map((port) => (
            <div key={port.id} className="flex items-center gap-2 rounded-lg border border-white/[0.045] bg-black/10 px-2 py-1">
              <span className="rounded bg-white/[0.05] px-1.5 py-0.5 text-[8px] uppercase tracking-[0.08em] text-[var(--muted)]">
                {NODE_DATA_TYPE_LABELS[port.dataType]}
              </span>
              <span className="min-w-0 flex-1 truncate text-[10px] text-[var(--muted-strong)]">{port.label}</span>
              <button
                type="button"
                onClick={() => onChange({ ...extraPorts, outputs: extraOutputs.filter((item) => item.id !== port.id) })}
                className="grid size-7 shrink-0 place-items-center rounded-lg text-[var(--subtle)] transition hover:bg-red-500/[0.08] hover:text-red-400"
                title="移除输出端口"
                aria-label={`移除输出端口 ${port.label}`}
              >
                <Trash2 className="size-3" />
              </button>
            </div>
          ))}
          {canAddOutput ? (
            <Button type="button" size="sm" variant="subtle" className="h-7 w-full justify-center text-[10px]" onClick={addOutput}>
              <Plus className="size-3" /> 添加输出端口
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function CharacterFields({
  config,
  assets,
  characters,
  whiteModels,
  onChange
}: {
  config: Record<string, unknown>;
  assets: StudioAsset[];
  characters: CharacterDto[];
  whiteModels: WhiteModelDto[];
  onChange: (patch: Record<string, unknown>) => void;
}) {
  const imageAssets = assets.filter((asset) => asset.kind === "image");
  const selectedIds = Array.isArray(config.characterIds)
    ? config.characterIds.filter((id): id is string => typeof id === "string")
    : [];
  const selectedSet = new Set(selectedIds);
  const whiteModelId = String(config.whiteModelId || "");
  const referenceSource = String(config.referenceSource || "auto");
  const staticLastFrameAssetId = String(config.staticLastFrameAssetId || "");
  const whiteModel = whiteModels.find((model) => model.id === whiteModelId) || null;

  function toggleCharacter(character: CharacterDto) {
    const next = selectedSet.has(character.id)
      ? selectedIds.filter((id) => id !== character.id)
      : [...selectedIds, character.id];
    onChange({ characterIds: next });
  }

  function chooseWhiteModel(id: string) {
    const model = whiteModels.find((item) => item.id === id) || null;
    if (!model) {
      onChange({ whiteModelId: "" });
      return;
    }
    const placementIds = model.layout.placements.map((placement) => placement.characterId);
    onChange({
      whiteModelId: id,
      characterIds: Array.from(new Set([...selectedIds, ...placementIds]))
    });
  }

  return (
    <div className="rounded-xl border border-white/[0.07] bg-white/[0.018] p-3" data-testid="video-character-fields">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[10px] font-medium text-[var(--muted-strong)]">
          <UsersRound className="size-3.5 text-[var(--accent)]" /> 人物与白模
        </div>
        <div className="flex items-center gap-2 text-[9px]">
          <Link href="/characters" target="_blank" className="text-[var(--muted)] hover:text-[var(--accent)]">人物定义 ↗</Link>
          <Link href="/white-models" target="_blank" className="text-[var(--muted)] hover:text-[var(--accent)]">白模设计 ↗</Link>
        </div>
      </div>
      <div className="space-y-3">
        <div>
          <div className="mb-1.5 flex items-center justify-between text-[9.5px] text-[var(--subtle)]">
            <span>出场人物（已选 {selectedIds.length} 位，按顺序注入人物设定与关系）</span>
            <span>可多选</span>
          </div>
          {characters.length ? (
            <div className="flex flex-wrap gap-1.5">
              {characters.map((character) => {
                const active = selectedSet.has(character.id);
                return (
                  <button
                    key={character.id}
                    type="button"
                    onClick={() => toggleCharacter(character)}
                    title={`${character.role || "角色"} · ${character.appearance || character.identity || character.name}`}
                    className={cn(
                      "inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2 py-1 text-[10px] transition",
                      active
                        ? "border-[var(--accent)]/35 bg-[var(--accent)]/[0.1] text-[var(--accent)]"
                        : "border-white/[0.08] bg-white/[0.025] text-[var(--muted)] hover:border-white/[0.16] hover:text-white"
                    )}
                  >
                    {character.coverThumbnailUrl || character.coverUrl ? (
                      <img src={character.coverThumbnailUrl || character.coverUrl || ""} alt={character.name} className="size-8 rounded-md object-cover" />
                    ) : <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: character.color || "#c6ff4a" }} />}
                    <span className="truncate">{character.name}</span>
                    {active ? <span className="text-[8px] opacity-70">✓</span> : null}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-[9.5px] leading-4 text-[var(--subtle)]">
              还没有人物定义。先到 <Link href="/characters" target="_blank" className="text-[var(--accent)] underline-offset-2 hover:underline">人物定义</Link> 创建角色并引用素材库参考图，生成时即可自动注入人物识别信息。
            </p>
          )}
        </div>
        <div>
          <div className="mb-1.5 text-[9.5px] text-[var(--subtle)]">白模设计 / 站位关系（自动补充同场人物与左右、前后、朝向）</div>
          <Select value={whiteModelId} onChange={(event) => chooseWhiteModel(event.target.value)} className="h-9 text-[11px]">
            <option value="">不使用白模设计</option>
            {whiteModels.map((model) => (
              <option key={model.id} value={model.id}>
                {model.name} · {model.layout.placements.length} 人 · {model.layout.camera.shotSize}
              </option>
            ))}
          </Select>
          {whiteModel ? (
            <p className="mt-1.5 text-[9px] leading-4 text-[var(--subtle)]">
              {whiteModel.description || "已选择白模站位。"} 生成时会注入：{whiteModel.layout.placements.map((placement) => `${placement.characterName}（${placement.pose}）`).join("、") || "机位与构图"}。
            </p>
          ) : null}
        </div>
        <div>
          {whiteModel?.coverUrl && <img className="mb-2 aspect-video w-full rounded-lg object-contain" src={whiteModel.coverUrl} alt="白模构图参考" />}
          <div className="mb-1.5 text-[9.5px] text-[var(--subtle)]">参考图来源</div>
          <Select value={referenceSource} onChange={(event) => onChange({ referenceSource: event.target.value })} className="h-9 text-[11px]">
            <option value="continuity" disabled={!isHappyWan(String(config.model))}>HappyWan 多图 · 人物、场景与白模</option>
            <option value="firstLast" disabled={!isHappyWan(String(config.model))}>HappyWan 首尾帧 · 关键帧约束</option>
            <option value="auto">自动：连线图片 → 白模参考图 → 人物主参考图</option>
            <option value="connected">仅用连线进来的图片（保留原有首帧/图生视频行为）</option>
            <option value="whiteModel">用白模参考图</option>
            <option value="character">用第一位人物的主参考图</option>
            <option value="none">不发送参考图，仅注入人物/白模提示词</option>
          </Select>
          <p className="mt-1.5 text-[9px] leading-4 text-[var(--subtle)]">
            {referenceSource === "continuity"
              ? "按用途编号发送图片。连线图用于衔接上镜，人物图用于定妆，白模图用于构图。图片只能引导生成，不能保证完全一致。"
              : referenceSource === "firstLast"
                ? "连线图作为 first_frame，所选图片作为 last_frame。此模式与场景、人物 reference_image 不可混用；人物与场景按文字设定注入。"
                : "单图模式按所选来源发送首帧，自动模式优先使用连线图片。"}
          </p>
          {referenceSource === "firstLast" && <div className="mt-3 space-y-2">
            <p className="text-[9px] leading-4 text-[var(--subtle)]">
              首帧来自当前视频节点的图片输入连线。请选择本镜静态分镜的尾帧；生成前会检查两张图都能读取。
            </p>
            <Field label="静态尾帧">
              <Select
                value={staticLastFrameAssetId}
                onChange={(event) => onChange({ staticLastFrameAssetId: event.target.value })}
                className="h-9 text-[10px]"
              >
                <option value="">选择尾帧图片</option>
                {imageAssets.map((asset) => (
                  <option key={asset.id} value={asset.id}>{asset.name}</option>
                ))}
              </Select>
            </Field>
            {!staticLastFrameAssetId ? (
              <p className="text-[9px] text-amber-300">未选择尾帧时，工作流会在提交任何模型任务前停止。</p>
            ) : null}
            {([["sceneDirection", "固定场景与画风"], ["matchIn", "承接上镜"], ["matchOut", "衔接下镜"]] as const).map(([key, label]) =>
              <Field key={key} label={label}>
                <Textarea rows={2} value={String(config[key] || "")} onChange={(event) => onChange({ [key]: event.target.value })} />
              </Field>
            )}
          </div>}
          {referenceSource === "continuity" && <div className="mt-3 space-y-2">
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={config.strictReferences !== false} onChange={e => onChange({strictReferences:e.target.checked})} />
              人物或白模缺图时停止提交
            </label>
            {whiteModel && <>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={config.blockingGuide !== false} onChange={e => onChange({blockingGuide:e.target.checked})} />
                同步发送白模俯视图
              </label>
              {config.blockingGuide !== false && <figure>
                <img className="w-full rounded-lg" alt="白模俯视图" src={"data:image/svg+xml;charset=utf-8,"+encodeURIComponent(blockingGuide(whiteModel.layout).svg)} />
                <figcaption className="mt-1 text-[10px] text-[var(--subtle)]">{blockingGuide(whiteModel.layout).description}</figcaption>
              </figure>}
            </>}
            <Field label="同场景参考">
              <Select value={String(config.sceneReferenceId || "")} onChange={e=>onChange({sceneReferenceId:e.target.value})}>
                <option value="">不另加场景图</option>
                {whiteModels.filter(m=>m.coverAssetId).map(m=><option key={m.id} value={m.coverAssetId!}>{m.name}</option>)}
              </Select>
            </Field>
            {([["sceneDirection","固定场景与画风"],["matchIn","承接上镜"],["matchOut","衔接下镜"]] as const).map(([key,label])=>
              <Field key={key} label={label}><Textarea rows={2} value={String(config[key] || "")} onChange={e=>onChange({[key]:e.target.value})}/></Field>
            )}
          </div>}
        </div>
      </div>
    </div>
  );
}

function VideoFields({
  config,
  providers,
  onChange
}: {
  config: Record<string, unknown>;
  providers: ProviderPublic[];
  onChange: (patch: Record<string, unknown>) => void;
}) {
  const providerId = String(config.providerId || "");
  const provider = providers.find((item) => item.id === providerId);
  const providerModels = getProviderModels(provider?.config).filter((model) => modelSupportsVideo(model.mode));
  const currentModelId = String(config.model || "");
  const currentInCatalog = providerModels.some((model) => model.id === currentModelId);
  const [manualModel, setManualModel] = useState(providerModels.length === 0 || Boolean(currentModelId && !currentInCatalog));

  useEffect(() => {
    setManualModel(providerModels.length === 0 || Boolean(currentModelId && !currentInCatalog));
    // Reset the input mode only when switching provider profile.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerId]);

  function applyModel(model: ProviderModel) {
    onChange({
      model: model.id,
      ...(model.defaultDuration ? { duration: model.defaultDuration } : {}),
      ...(model.aspectRatio ? { aspectRatio: model.aspectRatio } : {}),
      ...(model.resolution ? { resolution: model.resolution } : {})
    });
  }

  return (
    <>
      <Field label="模型服务" hint={provider?.isDefault ? "默认配置" : undefined}>
        <Select
          value={providerId}
          onChange={(event) => {
            const next = providers.find((item) => item.id === event.target.value);
            const models = getProviderModels(next?.config).filter((model) => modelSupportsVideo(model.mode));
            const configuredDefault = String(next?.config?.defaultModel || "");
            const defaultId = String(models.find((model) => model.id === configuredDefault)?.id || models.find((model) => model.recommended)?.id || models[0]?.id || "");
            const selected = models.find((model) => model.id === defaultId);
            setManualModel(models.length === 0);
            onChange({
              providerId: event.target.value,
              model: defaultId,
              ...(selected?.defaultDuration ? { duration: selected.defaultDuration } : {}),
              ...(selected?.aspectRatio ? { aspectRatio: selected.aspectRatio } : {}),
              ...(selected?.resolution ? { resolution: selected.resolution } : {})
            });
          }}
        >
          <option value="">选择模型服务</option>
          {providers.map((item) => (
            <option key={item.id} value={item.id}>{item.name}{item.isDefault ? "（默认）" : ""}</option>
          ))}
        </Select>
      </Field>
      {!providers.length ? (
        <Link href="/settings/providers" className="flex items-center justify-between rounded-xl border border-amber-400/15 bg-amber-400/[0.04] p-3 text-[10px] text-amber-200/80">
          还没有可用的模型服务
          <ExternalLink className="size-3" />
        </Link>
      ) : null}
      <Field label="模型" hint={provider ? `${provider.kind} · 模型目录` : "provider model id"}>
        {providerModels.length && !manualModel ? (
          <Select
            value={currentInCatalog ? currentModelId : ""}
            onChange={(event) => {
              if (event.target.value === "__custom__") {
                setManualModel(true);
                return;
              }
              const selected = providerModels.find((model) => model.id === event.target.value);
              if (selected) applyModel(selected);
            }}
          >
            <option value="">选择模型</option>
            {providerModels.map((model) => (
              <option key={model.id} value={model.id}>
                {model.name} · {modelModeLabel(model.mode)}
              </option>
            ))}
            <option value="__custom__">手动输入模型 ID…</option>
          </Select>
        ) : (
          <div className="space-y-2">
            <Input
              value={currentModelId}
              onChange={(event) => onChange({ model: event.target.value })}
              placeholder="例如 fal-ai/kling-video/..."
              className="font-mono text-[11px]"
            />
            {providerModels.length ? (
              <button type="button" onClick={() => setManualModel(false)} className="text-[9px] text-[var(--accent)]">
                返回模型目录
              </button>
            ) : null}
          </div>
        )}
      </Field>
      <Field label="提示词覆盖" hint="可选">
        <Textarea
          value={String(config.prompt || "")}
          onChange={(event) => onChange({ prompt: event.target.value })}
          placeholder="没有接 Prompt 节点时使用"
          className="min-h-24"
        />
      </Field>
      <Field label="负面提示词" hint="可选">
        <Textarea
          value={String(config.negativePrompt || "")}
          onChange={(event) => onChange({ negativePrompt: event.target.value })}
          placeholder="blur, low quality, watermark..."
          className="min-h-20"
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="时长（秒）">
          <Input
            type="number"
            min={1}
            max={60}
            value={Number(config.duration) || 5}
            onChange={(event) => onChange({ duration: Number(event.target.value) })}
          />
        </Field>
        <Field label="生成数量">
          <Select value={Number(config.count) || 1} onChange={(event) => onChange({ count: Number(event.target.value) })}>
            <option value={1}>1 个</option>
            <option value={2}>2 个</option>
            <option value={3}>3 个</option>
            <option value={4}>4 个</option>
          </Select>
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="画幅">
          <Select value={String(config.aspectRatio || "16:9")} onChange={(event) => onChange({ aspectRatio: event.target.value })}>
            <option value="16:9">16:9 横屏</option>
            <option value="9:16">9:16 竖屏</option>
            <option value="1:1">1:1 方形</option>
            <option value="4:3">4:3</option>
            <option value="3:4">3:4</option>
            <option value="21:9">21:9 宽银幕</option>
          </Select>
        </Field>
        <Field label="分辨率">
          <Select value={String(config.resolution || "720p")} onChange={(event) => onChange({ resolution: event.target.value })}>
            <option value="480p">480p</option>
            <option value="720p">720p</option>
            <option value="1080p">1080p</option>
            <option value="4k">4K</option>
          </Select>
        </Field>
      </div>
      <Field label="Seed" hint="留空随机">
        <Input
          type="number"
          value={config.seed === "" || config.seed === undefined ? "" : Number(config.seed)}
          onChange={(event) => onChange({ seed: event.target.value === "" ? "" : Number(event.target.value) })}
          placeholder="随机"
        />
      </Field>
      <ExtraJson config={config} onChange={onChange} />
      <InfoBox>
        模型参数最终由服务端适配器转换。不同模型的必填字段可能不同，可用“高级参数”覆盖。
      </InfoBox>
    </>
  );
}

function CameraPromptFields({
  config,
  onChange
}: {
  config: Record<string, unknown>;
  onChange: (patch: Record<string, unknown>) => void;
}) {
  const preset = String(config.cameraPreset || "none");
  return (
    <div className="rounded-xl border border-white/[0.06] bg-white/[0.018] p-3">
      <div className="mb-3 flex items-center gap-2 text-[10px] font-medium text-[var(--muted-strong)]">
        <Camera className="size-3.5 text-[#ff7ab6]" /> 生成阶段运镜
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="运镜预设">
          <Select value={preset} onChange={(event) => onChange({ cameraPreset: event.target.value })}>
            <option value="none">不指定</option>
            <option value="dolly-in">推镜 Dolly In</option>
            <option value="dolly-out">拉镜 Dolly Out</option>
            <option value="truck-left">左移 Truck Left</option>
            <option value="truck-right">右移 Truck Right</option>
            <option value="pedestal-up">升镜 Pedestal Up</option>
            <option value="pedestal-down">降镜 Pedestal Down</option>
            <option value="pan-left">左摇 Pan Left</option>
            <option value="pan-right">右摇 Pan Right</option>
            <option value="tilt-up">上仰 Tilt Up</option>
            <option value="tilt-down">下俯 Tilt Down</option>
            <option value="orbit-left">左环绕 Orbit Left</option>
            <option value="orbit-right">右环绕 Orbit Right</option>
            <option value="handheld">手持 Handheld</option>
          </Select>
        </Field>
        <Field label="运动强度" hint={String(config.cameraIntensity || 5) + "/10"}>
          <input type="range" min={0} max={10} step={1} value={Number(config.cameraIntensity) || 5} onChange={(event) => onChange({ cameraIntensity: Number(event.target.value) })} className="h-10 w-full accent-[#ff7ab6]" />
        </Field>
      </div>
      <Field label="补充运镜描述" className="mt-3">
        <Textarea value={String(config.cameraDescription || "")} onChange={(event) => onChange({ cameraDescription: event.target.value })} placeholder="例如：镜头缓慢靠近人物，背景逐渐虚化，最后停在眼部特写" className="min-h-20" />
      </Field>
    </div>
  );
}

function CameraFields({
  config,
  onChange
}: {
  config: Record<string, unknown>;
  onChange: (patch: Record<string, unknown>) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 rounded-xl border border-[#ff7ab6]/20 bg-[#ff7ab6]/[0.04] p-3 text-[10px] text-[#ffb5d8]">
        <Camera className="size-3.5" />
        3D 预演台：设计机位、目标点与运镜轨迹，再把镜头运动烘焙到输入视频。
      </div>
      <CameraPrevisStage config={config} onChange={onChange} />
    </div>
  );
}

function VideoSourceFields({
  config,
  assets,
  onChange
}: {
  config: Record<string, unknown>;
  assets: StudioAsset[];
  onChange: (patch: Record<string, unknown>) => void;
}) {
  const videos = assets.filter((asset) => asset.kind === "video");
  return (
    <>
      <Field label="视频资产">
        <Select value={String(config.assetId || "")} onChange={(event) => onChange({ assetId: event.target.value, url: "" })}>
          <option value="">选择资产库视频</option>
          {videos.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
        </Select>
      </Field>
      <Field label="视频 URL" hint="公网可访问的视频地址">
        <Input value={String(config.url || "")} onChange={(event) => onChange({ url: event.target.value, assetId: "" })} placeholder="https://example.com/clip.mp4" />
      </Field>
      <Link href="/assets" className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.018] p-3 text-[10px] text-[var(--muted)]">
        在资产库中上传或管理视频 <ExternalLink className="size-3" />
      </Link>
      <InfoBox>视频输入节点可以把已有成片直接接入剪辑、运镜、拼接或抽帧节点。</InfoBox>
    </>
  );
}

function AudioFields({
  config,
  assets,
  onChange
}: {
  config: Record<string, unknown>;
  assets: StudioAsset[];
  onChange: (patch: Record<string, unknown>) => void;
}) {
  const audioAssets = assets.filter((asset) => asset.kind === "audio");
  return (
    <>
      <Field label="音频资产">
        <Select value={String(config.assetId || "")} onChange={(event) => onChange({ assetId: event.target.value, url: "" })}>
          <option value="">选择资产库音频</option>
          {audioAssets.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
        </Select>
      </Field>
      <Field label="音频 URL" hint="也可直接填写公网地址">
        <Input value={String(config.url || "")} onChange={(event) => onChange({ url: event.target.value, assetId: "" })} placeholder="https://example.com/music.mp3" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="音量">
          <Input type="number" min={0} max={4} step={0.05} value={Number(config.volume) || 1} onChange={(event) => onChange({ volume: Number(event.target.value) })} />
        </Field>
        <Field label="循环">
          <Select value={config.loop === false ? "false" : "true"} onChange={(event) => onChange({ loop: event.target.value === "true" })}>
            <option value="true">循环</option>
            <option value="false">不循环</option>
          </Select>
        </Field>
      </div>
      <Link href="/assets" className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.018] p-3 text-[10px] text-[var(--muted)]">
        在资产库中上传或管理音频 <ExternalLink className="size-3" />
      </Link>
    </>
  );
}

function ImageGenFields({
  config,
  providers,
  onChange
}: {
  config: Record<string, unknown>;
  providers: ProviderPublic[];
  onChange: (patch: Record<string, unknown>) => void;
}) {
  const providerId = String(config.providerId || "");
  const provider = providers.find((item) => item.id === providerId);
  const models = getProviderModels(provider?.config).filter((model) => modelSupportsImage(model.mode));
  const currentModel = String(config.model || "");
  const currentInCatalog = models.some((model) => model.id === currentModel);
  const [manual, setManual] = useState(models.length === 0 || Boolean(currentModel && !currentInCatalog));

  function applyModel(model: ProviderModel) {
    onChange({
      model: model.id,
      ...(model.aspectRatio ? { aspectRatio: model.aspectRatio } : {}),
      ...(model.width ? { width: model.width } : {}),
      ...(model.height ? { height: model.height } : {})
    });
  }

  return (
    <>
      <Field label="模型服务" hint={provider?.isDefault ? "默认配置" : undefined}>
        <Select
          value={providerId}
          onChange={(event) => {
            const next = providers.find((item) => item.id === event.target.value);
            const nextModels = getProviderModels(next?.config).filter((model) => modelSupportsImage(model.mode));
            const defaultId = String(nextModels.find((model) => model.recommended)?.id || nextModels[0]?.id || "");
            setManual(nextModels.length === 0);
            onChange({ providerId: event.target.value, model: defaultId });
          }}
        >
          <option value="">选择模型服务</option>
          {providers.map((item) => <option key={item.id} value={item.id}>{item.name}{item.isDefault ? "（默认）" : ""}</option>)}
        </Select>
      </Field>
      {!providers.length ? (
        <Link href="/settings/providers" className="flex items-center justify-between rounded-xl border border-amber-400/15 bg-amber-400/[0.04] p-3 text-[10px] text-amber-200/80">
          还没有可用的模型服务 <ExternalLink className="size-3" />
        </Link>
      ) : null}
      <Field label="图片模型" hint={provider ? provider.kind + " · 模型目录" : "provider model id"}>
        {models.length && !manual ? (
          <Select value={currentInCatalog ? currentModel : ""} onChange={(event) => {
            if (event.target.value === "__custom__") { setManual(true); return; }
            const selected = models.find((model) => model.id === event.target.value);
            if (selected) applyModel(selected);
          }}>
            <option value="">选择模型</option>
            {models.map((model) => <option key={model.id} value={model.id}>{model.name} · {modelModeLabel(model.mode)}</option>)}
            <option value="__custom__">手动输入模型 ID…</option>
          </Select>
        ) : (
          <Input value={currentModel} onChange={(event) => onChange({ model: event.target.value })} placeholder="fal-ai/flux/schnell" />
        )}
      </Field>
      <Field label="提示词">
        <Textarea value={String(config.prompt || "")} onChange={(event) => onChange({ prompt: event.target.value })} placeholder="描述画面、构图、光线、材质与风格" className="min-h-28" />
      </Field>
      <Field label="负面提示词">
        <Textarea value={String(config.negativePrompt || "")} onChange={(event) => onChange({ negativePrompt: event.target.value })} placeholder="blurry, low quality, watermark..." className="min-h-16" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="画幅">
          <Select
            value={String(config.aspectRatio || "1:1")}
            onChange={(event) => {
              const ratio = event.target.value;
              const dimensions: Record<string, [number, number]> = {
                "1:1": [1024, 1024],
                "16:9": [1280, 720],
                "9:16": [720, 1280],
                "4:3": [1152, 864],
                "3:4": [864, 1152]
              };
              const [width, height] = dimensions[ratio] || dimensions["1:1"];
              onChange({ aspectRatio: ratio, width, height });
            }}
          >
            <option value="1:1">1:1 方形</option>
            <option value="16:9">16:9 横屏</option>
            <option value="9:16">9:16 竖屏</option>
            <option value="4:3">4:3</option>
            <option value="3:4">3:4</option>
          </Select>
        </Field>
        <Field label="生成数量">
          <Select value={Number(config.count) || 1} onChange={(event) => onChange({ count: Number(event.target.value) })}>
            {[1, 2, 3, 4, 6, 8].map((value) => <option key={value} value={value}>{value} 张</option>)}
          </Select>
        </Field>
        <Field label="宽度">
          <Input type="number" min={256} max={4096} step={64} value={Number(config.width) || 1024} onChange={(event) => onChange({ width: Number(event.target.value) })} />
        </Field>
        <Field label="高度">
          <Input type="number" min={256} max={4096} step={64} value={Number(config.height) || 1024} onChange={(event) => onChange({ height: Number(event.target.value) })} />
        </Field>
      </div>
      <Field label="Seed" hint="留空随机">
        <Input type="number" value={config.seed === "" || config.seed === undefined ? "" : Number(config.seed)} onChange={(event) => onChange({ seed: event.target.value === "" ? "" : Number(event.target.value) })} placeholder="随机" />
      </Field>
      <ExtraJson config={config} onChange={onChange} />
    </>
  );
}

const XFADE_OPTIONS = [
  ["cut", "硬切"],
  ["fade", "淡入淡出"],
  ["dissolve", "溶解"],
  ["wipeleft", "左擦除"],
  ["slideright", "右滑动"],
  ["circleopen", "圆形展开"]
] as const;

function TimelineFields({
  mode,
  config,
  assets,
  clipCount = 0,
  timelineClips,
  onReorderClips,
  editable = true,
  onChange
}: {
  mode: "edit" | "stitch";
  config: Record<string, unknown>;
  assets: StudioAsset[];
  clipCount?: number;
  timelineClips?: TimelineClipItem[];
  onReorderClips?: (fromIndex: number, toIndex: number) => void;
  editable?: boolean;
  onChange: (patch: Record<string, unknown>) => void;
}) {
  const audioAssets = assets.filter((asset) => asset.kind === "audio");
  const rawClips = Array.isArray(config.clips) ? config.clips : [];
  const resolvedClipIndices = hasExplicitClipSources(rawClips)
    ? resolveClipSourceIndices(rawClips, Number.MAX_SAFE_INTEGER)
    : [];
  function updateClip(index: number, patch: Record<string, unknown>) {
    // ClipTimeline indexes the resolved timeline (which can skip malformed
    // imported segments). Map that display index back to the persisted config
    // slot in explicit mode so edits never land on a neighbouring segment.
    const rawIndex = hasExplicitClipSources(rawClips)
      ? resolvedClipIndices[index]?.clipIndex ?? index
      : index;
    const next = Array.from({ length: Math.max(clipCount, rawClips.length) }, (_, i) => ({
      ...(rawClips[i] && typeof rawClips[i] === "object" && !Array.isArray(rawClips[i])
        ? (rawClips[i] as Record<string, unknown>)
        : {})
    }));
    next[rawIndex] = { ...(next[rawIndex] || {}), ...patch };
    onChange({ clips: next });
  }
  return (
    <>
      {/* The timeline is the primary workspace for edit/stitch nodes; keep it
          above canvas/encoding settings so it is visible immediately in the
          wide inspector and does not require scrolling past advanced fields. */}
      <ClipTimeline
        clips={timelineClips ?? []}
        transition={String(config.transition || "cut")}
        onChangeClip={editable ? updateClip : undefined}
        onReorder={editable ? onReorderClips : undefined}
      />

      <TimelineClipJson config={config} onChange={onChange} />

      <div className="grid grid-cols-2 gap-3">
        <Field label="画布宽度">
          <Input type="number" min={128} max={4096} step={2} value={Number(config.width) || 1280} onChange={(event) => onChange({ width: Number(event.target.value) })} />
        </Field>
        <Field label="画布高度">
          <Input type="number" min={128} max={4096} step={2} value={Number(config.height) || 720} onChange={(event) => onChange({ height: Number(event.target.value) })} />
        </Field>
        <Field label="帧率">
          <Select value={Number(config.fps) || 24} onChange={(event) => onChange({ fps: Number(event.target.value) })}>
            {[12, 24, 25, 30, 50, 60].map((value) => <option key={value} value={value}>{value} fps</option>)}
          </Select>
        </Field>
        <Field label="适配方式">
          <Select value={String(config.fit || "contain")} onChange={(event) => onChange({ fit: event.target.value })}>
            <option value="contain">完整显示 + 补边</option>
            <option value="blur">完整显示 + 柔化背景</option>
            <option value="cover">铺满 + 裁切</option>
            <option value="stretch">拉伸铺满</option>
          </Select>
        </Field>
      </div>
      <Field label="画布背景色">
        <Input value={String(config.background || "#000000")} onChange={(event) => onChange({ background: event.target.value })} placeholder="#000000" />
      </Field>

      <div className="rounded-xl border border-white/[0.06] bg-white/[0.018] p-3">
        <FinishingFields config={config} onChange={onChange} />
        <div className="my-3 text-[10px] font-medium text-[var(--muted-strong)]">转场</div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="转场类型">
            <Select value={String(config.transition || "cut")} onChange={(event) => onChange({ transition: event.target.value })}>
              {XFADE_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </Select>
          </Field>
          <Field label="转场时长（秒）">
            <Input type="number" min={0.05} max={3} step={0.05} value={Number(config.transitionDuration) || 0.4} onChange={(event) => onChange({ transitionDuration: Number(event.target.value) })} />
          </Field>
        </div>
      </div>

      <div className="rounded-xl border border-white/[0.06] bg-white/[0.018] p-3">
        <div className="mb-3 text-[10px] font-medium text-[var(--muted-strong)]">音轨</div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="片段时间音轨">
            <Select value={String(config.audioMode || "concat")} onChange={(event) => onChange({ audioMode: event.target.value })}>
              <option value="none">静音</option>
              <option value="concat">顺序拼接</option>
              <option value="mix">混合</option>
              <option value="first">仅第一段</option>
            </Select>
          </Field>
          <Field label="片段音量">
            <Input type="number" min={0} max={4} step={0.05} value={Number(config.audioVolume) || 1} onChange={(event) => onChange({ audioVolume: Number(event.target.value) })} />
          </Field>
        </div>
        <Field label="背景音乐" className="mt-3">
          <Select value={String(config.musicAssetId || "")} onChange={(event) => onChange({ musicAssetId: event.target.value })}>
            <option value="">不添加 / 使用音频输入节点</option>
            {audioAssets.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
          </Select>
        </Field>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <Field label="音乐音量">
            <Input type="number" min={0} max={4} step={0.05} value={Number(config.musicVolume) || 0.35} onChange={(event) => onChange({ musicVolume: Number(event.target.value) })} />
          </Field>
          <Field label="音乐循环">
            <Select value={config.musicLoop === false ? "false" : "true"} onChange={(event) => onChange({ musicLoop: event.target.value === "true" })}>
              <option value="true">循环到片尾</option>
              <option value="false">只播放一次</option>
            </Select>
          </Field>
          <Field label="音频淡入（秒）">
            <Input type="number" min={0} max={60} step={0.1} value={Number(config.fadeIn) || 0} onChange={(event) => onChange({ fadeIn: Number(event.target.value) })} />
          </Field>
          <Field label="音频淡出（秒）">
            <Input type="number" min={0} max={60} step={0.1} value={Number(config.fadeOut) || 0} onChange={(event) => onChange({ fadeOut: Number(event.target.value) })} />
          </Field>
        </div>
        <label className="mt-3 flex items-center gap-2 text-[10px] text-[var(--muted)]">
          <input type="checkbox" checked={config.normalizeAudio !== false} onChange={(event) => onChange({ normalizeAudio: event.target.checked })} className="accent-[var(--accent)]" />
          响度标准化 -16 LUFS
        </label>
      </div>

      <div className="rounded-xl border border-white/[0.06] bg-white/[0.018] p-3">
        <div className="mb-3 text-[10px] font-medium text-[var(--muted-strong)]">编码</div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="视频编码">
            <Select value={String(config.videoCodec || "libx264")} onChange={(event) => onChange({ videoCodec: event.target.value })}>
              <option value="libx264">H.264 / libx264</option>
              <option value="libx265">H.265 / libx265</option>
            </Select>
          </Field>
          <Field label="编码预设">
            <Select value={String(config.preset || "medium")} onChange={(event) => onChange({ preset: event.target.value })}>
              {["ultrafast", "fast", "medium", "slow", "veryslow"].map((value) => <option key={value} value={value}>{value}</option>)}
            </Select>
          </Field>
          <Field label="CRF 质量">
            <Input type="number" min={0} max={51} value={Number(config.crf) || 18} onChange={(event) => onChange({ crf: Number(event.target.value) })} />
          </Field>
          <Field label="像素格式">
            <Select value={String(config.pixelFormat || "yuv420p")} onChange={(event) => onChange({ pixelFormat: event.target.value })}>
              <option value="yuv420p">yuv420p</option>
              <option value="yuv422p">yuv422p</option>
              <option value="yuv444p">yuv444p</option>
            </Select>
          </Field>
          <Field label="音频编码">
            <Select value={String(config.audioCodec || "aac")} onChange={(event) => onChange({ audioCodec: event.target.value })}>
              <option value="aac">AAC</option>
              <option value="libmp3lame">MP3</option>
            </Select>
          </Field>
          <Field label="音频码率">
            <Select value={String(config.audioBitrate || "192k")} onChange={(event) => onChange({ audioBitrate: event.target.value })}>
              {["96k", "128k", "192k", "256k", "320k"].map((value) => <option key={value} value={value}>{value}</option>)}
            </Select>
          </Field>
          <Field label="采样率">
            <Select value={Number(config.sampleRate) || 48000} onChange={(event) => onChange({ sampleRate: Number(event.target.value) })}>
              {[44100, 48000, 96000].map((value) => <option key={value} value={value}>{value} Hz</option>)}
            </Select>
          </Field>
          <Field label="声道">
            <Select value={Number(config.channels) || 2} onChange={(event) => onChange({ channels: Number(event.target.value) })}>
              <option value={1}>单声道</option>
              <option value={2}>立体声</option>
            </Select>
          </Field>
        </div>
        <label className="mt-3 flex items-center gap-2 text-[10px] text-[var(--muted)]">
          <input type="checkbox" checked={config.faststart !== false} onChange={(event) => onChange({ faststart: event.target.checked })} className="accent-[var(--accent)]" />
          Web Faststart
        </label>
      </div>

      <InfoBox>
        {mode === "stitch"
          ? "按时间轴顺序拼接视频。拖动片段边缘修剪入点/出点，拖动片段或使用排序按钮调整顺序；可保留、混合或静音片段音轨。"
          : "拖动片段边缘修剪入点/出点，拖动片段或使用排序按钮调整播放顺序，并选中片段编辑速度、音量与静音。下方 JSON 仍可用于高级参数调整。"}
      </InfoBox>
    </>
  );
}

function TimelineClipJson({
  config,
  onChange
}: {
  config: Record<string, unknown>;
  onChange: (patch: Record<string, unknown>) => void;
}) {
  const initial = Array.isArray(config.clips) ? JSON.stringify(config.clips, null, 2) : "[]";
  const [value, setValue] = useState(initial);
  const [invalid, setInvalid] = useState(false);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!invalid && !focused) setValue(Array.isArray(config.clips) ? JSON.stringify(config.clips, null, 2) : "[]");
  }, [config.clips, focused, invalid]);
  return (
    <Field label="逐片段参数（JSON）" hint={invalid ? "JSON 格式错误" : "按输入顺序"}>
      <Textarea
        value={value}
        onChange={(event) => {
          setValue(event.target.value);
          try {
            const parsed = JSON.parse(event.target.value || "[]");
            if (!Array.isArray(parsed)) throw new Error();
            setInvalid(false);
            onChange({ clips: parsed });
          } catch {
            setInvalid(true);
          }
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        className={cn("min-h-32 font-mono text-[9px] leading-4", invalid && "border-red-400/35")}
        spellCheck={false}
        placeholder={'[{"trimStart":0,"trimEnd":5,"speed":1,"volume":1,"muted":false,"transition":"fade"}]'}
      />
    </Field>
  );
}

function AllConfigJson({
  nodeType,
  config,
  onChange
}: {
  nodeType: keyof typeof NODE_DEFAULT_CONFIG;
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
}) {
  const [value, setValue] = useState(() => JSON.stringify(config, null, 2));
  const [invalid, setInvalid] = useState(false);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!invalid && !focused) setValue(JSON.stringify(config, null, 2));
  }, [config, focused, invalid]);
  return (
    <div className="rounded-xl border border-white/[0.075] bg-white/[0.015] p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div>
          <div className="text-[10px] font-medium text-[var(--muted-strong)]">全部节点配置（JSON）</div>
          <div className="mt-0.5 text-[9px] leading-4 text-[var(--subtle)]">
            可直接编辑该节点的完整 config，包括模型、端点覆盖、请求体覆盖和高级参数。
          </div>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => {
              const next = { ...NODE_DEFAULT_CONFIG[nodeType], ...config };
              onChange(next);
              setValue(JSON.stringify(next, null, 2));
            }}
            className="rounded-lg border border-[var(--accent)]/20 px-2 py-1 text-[9px] text-[var(--accent)] hover:bg-[var(--accent)]/[0.05]"
          >
            系统补齐
          </button>
          <button
            type="button"
            onClick={() => setValue(JSON.stringify(config, null, 2))}
            className="rounded-lg border border-white/[0.08] px-2 py-1 text-[9px] text-[var(--subtle)] hover:text-white"
          >
            刷新
          </button>
        </div>
      </div>
      <Textarea
        value={value}
        onChange={(event) => {
          setValue(event.target.value);
          try {
            const parsed = JSON.parse(event.target.value || "{}");
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
            setInvalid(false);
            onChange(parsed as Record<string, unknown>);
          } catch {
            setInvalid(true);
          }
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        className={cn("min-h-56 font-mono text-[9px] leading-4", invalid && "border-red-400/35")}
        spellCheck={false}
      />
      {invalid ? <div className="mt-1 text-[9px] text-red-300">JSON 格式错误，尚未写入节点配置。</div> : null}
    </div>
  );
}

function ExtraJson({
  config,
  onChange
}: {
  config: Record<string, unknown>;
  onChange: (patch: Record<string, unknown>) => void;
}) {
  const initial =
    config.extra && typeof config.extra === "object" && !Array.isArray(config.extra)
      ? JSON.stringify(config.extra, null, 2)
      : "{}";
  const [value, setValue] = useState(initial);
  const [invalid, setInvalid] = useState(false);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    const next =
      config.extra && typeof config.extra === "object" && !Array.isArray(config.extra)
        ? JSON.stringify(config.extra, null, 2)
        : "{}";
    if (!invalid && !focused) setValue(next);
  }, [config.extra, focused, invalid]);

  return (
    <Field label="高级参数（JSON）" hint={invalid ? "JSON 格式错误" : "原样传给模型"}>
      <Textarea
        value={value}
        onChange={(event) => {
          setValue(event.target.value);
          try {
            const parsed = JSON.parse(event.target.value || "{}");
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
            setInvalid(false);
            onChange({ extra: parsed });
          } catch {
            setInvalid(true);
          }
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        className={cn("min-h-24 font-mono text-[10px] leading-5", invalid && "border-red-400/35")}
        spellCheck={false}
      />
    </Field>
  );
}

function InfoBox({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-white/[0.06] bg-white/[0.018] p-3 text-[9px] leading-4 text-[var(--subtle)]">
      {children}
    </div>
  );
}
