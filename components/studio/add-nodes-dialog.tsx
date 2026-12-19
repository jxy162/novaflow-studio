"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Check, Layers, Minus, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { NODE_DEFAULT_CONFIG } from "@/lib/node-defaults";
import {
  BATCH_CAMERA_PRESETS,
  BATCH_MAX_LABEL_LENGTH,
  BATCH_MAX_PER_TYPE,
  BATCH_MAX_TOTAL,
  BATCH_MIN_COUNT,
  buildBatchNodes,
  defaultBatchSelection,
  getBatchableNodeTypes,
  getBatchDefaultModel,
  getBatchInputAssetKind,
  getBatchProviderDefaults,
  getBatchProviderModels,
  isBatchProviderType,
  type BatchNodeSelection
} from "@/lib/studio-batch-nodes";
import type { ProviderPublic, WorkflowNodeType } from "@/lib/types";
import { NODE_DEFINITIONS } from "@/lib/workflow";
import { cn } from "@/lib/utils";
import { NODE_ICONS } from "./node-visuals";
import type { StudioAsset, StudioNode } from "./types";

export type AddNodesDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  providers: ProviderPublic[];
  assets: StudioAsset[];
  /** Flow coordinates of the viewport centre; the new cluster is centred around it. */
  anchor: { x: number; y: number };
  onAdd: (nodes: StudioNode[]) => void;
};

type BatchSelectionMap = Partial<Record<WorkflowNodeType, BatchNodeSelection>>;
type AssetKind = "image" | "video" | "audio";

const ASSET_KIND_LABELS: Record<AssetKind, string> = {
  image: "图片",
  video: "视频",
  audio: "音频"
};

function sumSelectionCounts(map: BatchSelectionMap): number {
  let total = 0;
  for (const selection of Object.values(map)) total += selection?.count ?? 0;
  return total;
}

/** Default camera preset comes straight from NODE_DEFAULT_CONFIG so helper + UI stay in sync. */
function defaultCameraPreset(): string {
  const preset = NODE_DEFAULT_CONFIG.camera.preset;
  return typeof preset === "string" && preset ? preset : "dolly-in";
}

function withTypeDefaults(type: WorkflowNodeType, providers: ProviderPublic[]): BatchNodeSelection {
  const entry = defaultBatchSelection(type);
  if (isBatchProviderType(type)) {
    const defaults = getBatchProviderDefaults(type, providers);
    if (defaults.providerId) {
      entry.providerId = defaults.providerId;
      entry.model = defaults.model;
    }
  }
  if (type === "camera") entry.cameraPreset = defaultCameraPreset();
  return entry;
}

/**
 * Modal for composing a custom batch of nodes: pick any node types (read dynamically
 * from NODE_TYPES), set a count per type and optional initial content, then hand the
 * generated nodes to the parent in one go. The dialog never touches canvas state; the
 * parent owns history, selection and toasts.
 */
export function AddNodesDialog({
  open,
  onOpenChange,
  providers,
  assets,
  anchor,
  onAdd
}: AddNodesDialogProps) {
  const allTypes = useMemo(() => getBatchableNodeTypes(), []);
  const [selections, setSelections] = useState<BatchSelectionMap>({});
  const [manualModels, setManualModels] = useState<Partial<Record<WorkflowNodeType, boolean>>>({});

  // Every time the dialog is opened it starts from a clean slate.
  useEffect(() => {
    if (!open) return;
    setSelections({});
    setManualModels({});
  }, [open]);

  const selectedTypes = useMemo(
    () => allTypes.filter((type) => Boolean(selections[type])),
    [allTypes, selections]
  );
  const selectedTypeCount = selectedTypes.length;
  const totalCount = sumSelectionCounts(selections);
  const allSelected = allTypes.every((type) => Boolean(selections[type]));

  function maxCountFor(type: WorkflowNodeType): number {
    const current = selections[type]?.count ?? 0;
    const others = totalCount - current;
    return Math.max(BATCH_MIN_COUNT, Math.min(BATCH_MAX_PER_TYPE, BATCH_MAX_TOTAL - others));
  }

  function patchSelection(type: WorkflowNodeType, patch: Partial<BatchNodeSelection>) {
    setSelections((previous) => {
      const current = previous[type];
      if (!current) return previous;
      return { ...previous, [type]: { ...current, ...patch } };
    });
  }

  function toggleType(type: WorkflowNodeType) {
    if (selections[type]) {
      setSelections((previous) => {
        if (!previous[type]) return previous;
        const next = { ...previous };
        delete next[type];
        return next;
      });
      setManualModels((previous) => {
        if (!(type in previous)) return previous;
        const next = { ...previous };
        delete next[type];
        return next;
      });
      return;
    }
    if (totalCount >= BATCH_MAX_TOTAL) {
      toast.error(`单次最多添加 ${BATCH_MAX_TOTAL} 个节点`);
      return;
    }
    const entry = withTypeDefaults(type, providers);
    setSelections((previous) => ({ ...previous, [type]: entry }));
    setManualModels((previous) => ({ ...previous, [type]: false }));
  }

  function selectAll() {
    const next: BatchSelectionMap = { ...selections };
    const nextManual = { ...manualModels };
    let total = totalCount;
    let blocked = 0;
    for (const type of allTypes) {
      if (next[type]) continue;
      if (total >= BATCH_MAX_TOTAL) {
        blocked += 1;
        continue;
      }
      next[type] = withTypeDefaults(type, providers);
      nextManual[type] = false;
      total += 1;
    }
    if (blocked > 0) {
      toast.error(`已达到 ${BATCH_MAX_TOTAL} 个节点上限，${blocked} 个类型未勾选`);
    }
    setSelections(next);
    setManualModels(nextManual);
  }

  function clearAll() {
    setSelections({});
    setManualModels({});
  }

  function handleOpenChange(nextOpen: boolean) {
    // Clear immediately on close so reopening never flashes the previous batch.
    if (!nextOpen) {
      setSelections({});
      setManualModels({});
    }
    onOpenChange(nextOpen);
  }

  function updateCount(type: WorkflowNodeType, requested: number) {
    const current = selections[type];
    if (!current) return;
    const others = totalCount - current.count;
    const allowedMax = Math.max(BATCH_MIN_COUNT, Math.min(BATCH_MAX_PER_TYPE, BATCH_MAX_TOTAL - others));
    const safeRequested = Number.isFinite(requested) ? Math.floor(requested) : BATCH_MIN_COUNT;
    const clamped = Math.min(allowedMax, Math.max(BATCH_MIN_COUNT, safeRequested));
    if (safeRequested > allowedMax) {
      toast.error(
        allowedMax < BATCH_MAX_PER_TYPE
          ? `单次最多添加 ${BATCH_MAX_TOTAL} 个节点`
          : `每种节点类型最多添加 ${BATCH_MAX_PER_TYPE} 个`
      );
    }
    if (clamped === current.count) return;
    setSelections((previous) => {
      const target = previous[type];
      if (!target) return previous;
      return { ...previous, [type]: { ...target, count: clamped } };
    });
  }

  function handleProviderChange(type: WorkflowNodeType, providerId: string) {
    const provider = providerId ? providers.find((item) => item.id === providerId) : undefined;
    if (!provider) {
      patchSelection(type, { providerId: "", model: "" });
      setManualModels((previous) => ({ ...previous, [type]: false }));
      return;
    }
    // Choosing a provider brings its default model along; the user can still pick another.
    patchSelection(type, { providerId: provider.id, model: getBatchDefaultModel(type, provider) });
    setManualModels((previous) => ({ ...previous, [type]: false }));
  }

  function handleModelSelect(type: WorkflowNodeType, value: string) {
    if (value === "__custom__") {
      setManualModels((previous) => ({ ...previous, [type]: true }));
      return;
    }
    patchSelection(type, { model: value });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedTypes.length || totalCount <= 0) {
      toast.error("请至少选择一种节点类型");
      return;
    }
    if (totalCount > BATCH_MAX_TOTAL) {
      toast.error(`单次最多添加 ${BATCH_MAX_TOTAL} 个节点`);
      return;
    }
    try {
      const ordered = allTypes
        .map((type) => selections[type])
        .filter((selection): selection is BatchNodeSelection => Boolean(selection));
      const nodes = buildBatchNodes(ordered, { anchor, providers, assets });
      if (!nodes.length) {
        toast.error("没有可添加的节点");
        return;
      }
      onAdd(nodes);
      // Reset after a successful add so the next open never shows stale content.
      setSelections({});
      setManualModels({});
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "生成节点失败");
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        data-testid="batch-add-dialog"
        className="flex max-h-[88vh] w-[calc(100%-2rem)] max-w-4xl flex-col gap-0 overflow-hidden p-0"
      >
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-start gap-3 border-b border-white/[0.07] px-6 py-5 pr-12">
            <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--accent)]/[0.08] text-[var(--accent)]">
              <Layers className="size-5" />
            </div>
            <div className="min-w-0">
              <DialogTitle>批量添加节点</DialogTitle>
              <DialogDescription>
                按需选择节点类型、数量与初始内容，一次添加到画布视口中心；添加后自动选中第一个节点并记入历史。
              </DialogDescription>
            </div>
          </div>

          <div className="scrollbar-thin min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.02] px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--muted)]">
                <span>
                  已选 <span className="font-semibold text-[var(--text)]">{selectedTypeCount}</span> 种类型
                </span>
                <span className="hidden h-3 w-px bg-white/10 sm:block" />
                <span>
                  共{" "}
                  <span data-testid="batch-add-total" className="font-semibold text-[var(--accent)]">
                    {totalCount}
                  </span>{" "}
                  / {BATCH_MAX_TOTAL} 个节点
                </span>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-[10px]"
                  onClick={selectAll}
                  disabled={allSelected}
                  data-testid="batch-add-select-all"
                >
                  全选
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-[10px]"
                  onClick={clearAll}
                  disabled={totalCount === 0}
                  data-testid="batch-add-clear"
                >
                  清空
                </Button>
              </div>
            </div>

            <section aria-labelledby="batch-add-types-title">
              <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h3
                  id="batch-add-types-title"
                  className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--muted)]"
                >
                  ① 选择类型与数量
                </h3>
                <span className="text-[10px] text-[var(--subtle)]">
                  每种类型 {BATCH_MIN_COUNT}–{BATCH_MAX_PER_TYPE} 个 · 单次最多 {BATCH_MAX_TOTAL} 个
                </span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {allTypes.map((type) => {
                  const definition = NODE_DEFINITIONS[type];
                  const Icon = NODE_ICONS[type];
                  const enabled = Boolean(selections[type]);
                  const count = selections[type]?.count ?? 0;
                  return (
                    <div
                      key={type}
                      data-testid={`batch-add-type-card-${type}`}
                      className={cn(
                        "flex items-center gap-1.5 rounded-xl border py-1.5 pl-3 pr-2 transition",
                        enabled
                          ? "border-[var(--accent)]/35 bg-[var(--accent)]/[0.055] shadow-[0_0_0_1px_rgba(198,255,74,.06)]"
                          : "border-white/[0.065] bg-white/[0.018] hover:border-white/[0.14] hover:bg-white/[0.03]"
                      )}
                    >
                      <button
                        type="button"
                        aria-pressed={enabled}
                        aria-label={`${enabled ? "取消选择" : "选择"}${definition.label}`}
                        data-testid={`batch-add-type-${type}`}
                        onClick={() => toggleType(type)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50"
                      >
                        <span
                          className={cn(
                            "grid size-4 shrink-0 place-items-center rounded-[5px] border transition",
                            enabled
                              ? "border-[var(--accent)] bg-[var(--accent)] text-[#101304]"
                              : "border-white/20 bg-white/[0.02] text-transparent"
                          )}
                        >
                          <Check className="size-3" strokeWidth={3} />
                        </span>
                        <span
                          className="grid size-8 shrink-0 place-items-center rounded-lg"
                          style={{ background: `${definition.color}12`, color: definition.color }}
                        >
                          <Icon className="size-3.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span
                            className={cn(
                              "block truncate text-[11px] font-medium",
                              enabled ? "text-[var(--text)]" : "text-[var(--muted-strong)]"
                            )}
                          >
                            {definition.label}
                          </span>
                          <span className="mt-0.5 block truncate text-[9px] text-[var(--subtle)]">
                            {definition.description}
                          </span>
                        </span>
                        {!enabled ? <Plus className="size-3.5 shrink-0 text-[var(--subtle)]" /> : null}
                      </button>
                      {enabled ? (
                        <CountStepper
                          type={type}
                          label={definition.label}
                          value={count}
                          max={maxCountFor(type)}
                          onChange={(next) => updateCount(type, next)}
                        />
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </section>

            <section aria-labelledby="batch-add-content-title">
              <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h3
                  id="batch-add-content-title"
                  className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--muted)]"
                >
                  ② 设置内容 <span className="font-normal normal-case tracking-normal text-[var(--subtle)]">（可选）</span>
                </h3>
                <span className="text-[10px] text-[var(--subtle)]">留空则沿用节点默认值</span>
              </div>

              {selectedTypes.length ? (
                <div className="space-y-3">
                  {selectedTypes.map((type) => {
                    const definition = NODE_DEFINITIONS[type];
                    const Icon = NODE_ICONS[type];
                    const selection = selections[type];
                    if (!selection) return null;
                    const count = selection.count;
                    const kind = getBatchInputAssetKind(type);
                    const kindAssets: StudioAsset[] = kind ? assets.filter((asset) => asset.kind === kind) : [];
                    const provider = isBatchProviderType(type)
                      ? providers.find((item) => item.id === (selection.providerId || ""))
                      : undefined;
                    const models = isBatchProviderType(type) ? getBatchProviderModels(type, provider) : [];
                    const manualModel =
                      Boolean(manualModels[type]) || (isBatchProviderType(type) && Boolean(provider) && models.length === 0);

                    return (
                      <div
                        key={type}
                        data-testid={`batch-add-content-${type}`}
                        className="rounded-2xl border border-white/[0.075] bg-white/[0.02] p-4"
                      >
                        <div className="flex items-center gap-2.5">
                          <span
                            className="grid size-8 shrink-0 place-items-center rounded-lg"
                            style={{ background: `${definition.color}14`, color: definition.color }}
                          >
                            <Icon className="size-3.5" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="text-[12px] font-semibold text-[var(--text)]">{definition.label}</div>
                            <div className="mt-0.5 text-[10px] text-[var(--subtle)]">
                              将添加 {count} 个节点{count > 1 ? "，名称自动追加序号" : ""}
                            </div>
                          </div>
                          <span className="rounded-full border border-white/[0.08] px-2 py-0.5 text-[9px] font-medium text-[var(--muted)]">
                            ×{count}
                          </span>
                        </div>

                        <div className="mt-3.5 grid gap-3 sm:grid-cols-2">
                          <Field
                            label="节点名称前缀"
                            hint={`最多 ${BATCH_MAX_LABEL_LENGTH} 字符${count > 1 ? " · 自动追加序号" : ""}`}
                            className="sm:col-span-2"
                          >
                            <Input
                              data-testid={`batch-add-label-${type}`}
                              value={selection.labelPrefix ?? ""}
                              onChange={(event) => patchSelection(type, { labelPrefix: event.target.value })}
                              placeholder={definition.label}
                              maxLength={BATCH_MAX_LABEL_LENGTH}
                              className="h-9 text-xs"
                            />
                          </Field>

                          {type === "prompt" ? (
                            <Field label="初始提示词" hint="可选 · 写入节点 text" className="sm:col-span-2">
                              <Textarea
                                data-testid={`batch-add-prompt-${type}`}
                                value={selection.promptText ?? ""}
                                onChange={(event) => patchSelection(type, { promptText: event.target.value })}
                                placeholder="描述镜头内容、主体、光线与氛围…"
                                rows={3}
                                className="min-h-20 text-xs leading-5"
                              />
                            </Field>
                          ) : null}

                          {type === "video" || type === "imageGen" ? (
                            <Field label="提示词 / 初始内容" hint="可选 · 写入节点 prompt" className="sm:col-span-2">
                              <Textarea
                                data-testid={`batch-add-prompt-${type}`}
                                value={selection.promptText ?? ""}
                                onChange={(event) => patchSelection(type, { promptText: event.target.value })}
                                placeholder={
                                  type === "video"
                                    ? "例如：镜头缓慢推近雨夜霓虹街道，浅景深…"
                                    : "例如：产品静物摄影，柔和棚拍光，高级质感…"
                                }
                                rows={3}
                                className="min-h-20 text-xs leading-5"
                              />
                            </Field>
                          ) : null}

                          {isBatchProviderType(type) ? (
                            <>
                              <Field
                                label="模型服务"
                                hint={provider?.isDefault ? "默认配置" : providers.length ? "可选" : "尚未配置"}
                              >
                                <Select
                                  data-testid={`batch-add-provider-${type}`}
                                  value={selection.providerId ?? ""}
                                  onChange={(event) => handleProviderChange(type, event.target.value)}
                                  disabled={providers.length === 0}
                                  className="h-9 text-xs"
                                >
                                  <option value="">不指定（使用默认服务）</option>
                                  {providers.map((item) => (
                                    <option key={item.id} value={item.id}>
                                      {item.name}
                                      {item.isDefault ? "（默认）" : ""}
                                    </option>
                                  ))}
                                </Select>
                              </Field>
                              <Field label="模型" hint={provider ? `${provider.kind} · 可留空` : "先选择模型服务"}>
                                {!provider ? (
                                  <Input
                                    data-testid={`batch-add-model-${type}`}
                                    value={selection.model ?? ""}
                                    placeholder="自动选择默认模型"
                                    disabled
                                    className="h-9 text-xs"
                                  />
                                ) : manualModel ? (
                                  <Input
                                    data-testid={`batch-add-model-${type}`}
                                    value={selection.model ?? ""}
                                    onChange={(event) => patchSelection(type, { model: event.target.value })}
                                    placeholder="输入模型 ID"
                                    className="h-9 text-xs"
                                  />
                                ) : (
                                  <Select
                                    data-testid={`batch-add-model-${type}`}
                                    value={selection.model ?? ""}
                                    onChange={(event) => handleModelSelect(type, event.target.value)}
                                    className="h-9 text-xs"
                                  >
                                    <option value="">不指定（使用默认模型）</option>
                                    {models.map((model) => (
                                      <option key={model.id} value={model.id}>
                                        {model.name}
                                        {model.recommended ? " · 推荐" : ""}
                                      </option>
                                    ))}
                                    <option value="__custom__">手动输入模型 ID…</option>
                                  </Select>
                                )}
                              </Field>
                              {providers.length === 0 ? (
                                <p className="text-[10px] leading-4 text-amber-200/70 sm:col-span-2">
                                  尚未配置模型服务：节点会留空 provider / model，可稍后在节点面板中指定。
                                </p>
                              ) : null}
                            </>
                          ) : null}

                          {kind ? (
                            <Field
                              label="关联已有素材"
                              hint={`可选 · 仅显示${ASSET_KIND_LABELS[kind as AssetKind]}素材`}
                              className="sm:col-span-2"
                            >
                              <Select
                                data-testid={`batch-add-asset-${type}`}
                                value={selection.assetId ?? ""}
                                onChange={(event) => patchSelection(type, { assetId: event.target.value })}
                                className="h-9 text-xs"
                              >
                                <option value="">不关联素材（稍后在节点面板选择）</option>
                                {kindAssets.map((asset) => (
                                  <option key={asset.id} value={asset.id}>
                                    {asset.name}
                                  </option>
                                ))}
                              </Select>
                              {kindAssets.length === 0 ? (
                                <span className="block text-[10px] leading-4 text-[var(--subtle)]">
                                  资产库中暂无{ASSET_KIND_LABELS[kind as AssetKind]}素材，可稍后上传或指定 URL。
                                </span>
                              ) : null}
                            </Field>
                          ) : null}

                          {type === "camera" ? (
                            <Field label="运镜预设" hint="预设驱动 3D 预览，不写入关键帧" className="sm:col-span-2">
                              <Select
                                data-testid={`batch-add-preset-${type}`}
                                value={selection.cameraPreset ?? ""}
                                onChange={(event) => patchSelection(type, { cameraPreset: event.target.value })}
                                className="h-9 text-xs"
                              >
                                <option value="">使用默认预设</option>
                                {BATCH_CAMERA_PRESETS.map((preset) => (
                                  <option key={preset.id} value={preset.id}>
                                    {preset.label}
                                  </option>
                                ))}
                              </Select>
                            </Field>
                          ) : null}

                          {type === "output" ? (
                            <p className="text-[10px] leading-4 text-[var(--subtle)] sm:col-span-2">
                              自定义名称前缀后，输出文件名会同步为「前缀-序号」；保持默认前缀时沿用默认文件名。
                            </p>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-white/[0.09] px-4 py-6 text-center text-[11px] leading-5 text-[var(--subtle)]">
                  还没有选择节点类型。点击上方任意类型卡片，或使用「全选」开始批量添加。
                </div>
              )}
            </section>
          </div>

          <div className="flex flex-col gap-2.5 border-t border-white/[0.07] bg-white/[0.015] px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-[11px] leading-5 text-[var(--subtle)]">
              {totalCount > 0 ? (
                <>
                  将添加 <span className="font-semibold text-[var(--text)]">{totalCount}</span> 个节点，
                  以视口中心为基准自动排布
                </>
              ) : (
                "尚未选择节点"
              )}
            </p>
            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => handleOpenChange(false)}
                data-testid="batch-add-cancel"
              >
                取消
              </Button>
              <Button
                type="submit"
                data-testid="batch-add-submit"
                disabled={totalCount === 0}
                className="min-w-[132px]"
              >
                <Plus className="size-4" />
                {totalCount > 0 ? `添加 ${totalCount} 个节点` : "添加节点"}
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CountStepper({
  type,
  label,
  value,
  max,
  onChange
}: {
  type: WorkflowNodeType;
  label: string;
  value: number;
  max: number;
  onChange: (next: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));

  // Keep the text field in sync with the committed count (stepper buttons / clamping).
  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  function applyTyped(raw: string) {
    const digits = raw.replace(/[^\d]/g, "").slice(0, 3);
    if (digits === "") {
      setDraft("");
      return;
    }
    const parsed = Number(digits);
    if (parsed < BATCH_MIN_COUNT) {
      setDraft(digits);
      return;
    }
    if (parsed <= max) {
      setDraft(digits);
      onChange(parsed);
      return;
    }
    // Over the allowed limit: let the dialog clamp and show the limit toast right away.
    onChange(parsed);
    setDraft(String(max));
  }

  function commitDraft() {
    if (draft.trim() === "") {
      setDraft(String(value));
      return;
    }
    const parsed = Math.min(max, Math.max(BATCH_MIN_COUNT, Math.floor(Number(draft) || BATCH_MIN_COUNT)));
    onChange(parsed);
    setDraft(String(parsed));
  }

  return (
    <div className="flex shrink-0 items-center gap-0.5 rounded-lg border border-white/[0.08] bg-[#0b0d11] p-0.5">
      <button
        type="button"
        aria-label={`减少${label}数量`}
        title="减少数量"
        disabled={value <= BATCH_MIN_COUNT}
        onClick={() => onChange(Math.max(BATCH_MIN_COUNT, value - 1))}
        className="grid size-6 place-items-center rounded-md text-[var(--muted)] transition hover:bg-white/[0.07] hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
      >
        <Minus className="size-3" />
      </button>
      <input
        data-testid={`batch-add-count-${type}`}
        type="number"
        inputMode="numeric"
        aria-label={`${label}数量`}
        title={`${label}数量（${BATCH_MIN_COUNT}–${max}）`}
        min={BATCH_MIN_COUNT}
        max={max}
        step={1}
        value={draft}
        onChange={(event) => applyTyped(event.target.value)}
        onBlur={commitDraft}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
        className="h-6 w-10 border-0 bg-transparent p-0 text-center text-[11px] font-semibold tabular-nums text-[var(--text)] outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
      <button
        type="button"
        aria-label={`增加${label}数量`}
        title="增加数量"
        disabled={value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}
        className="grid size-6 place-items-center rounded-md text-[var(--muted)] transition hover:bg-white/[0.07] hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
      >
        <Plus className="size-3" />
      </button>
    </div>
  );
}

export default AddNodesDialog;
