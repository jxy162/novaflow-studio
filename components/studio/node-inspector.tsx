"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Clapperboard,
  ExternalLink,
  Flag,
  Frame,
  ImagePlus,
  LoaderCircle,
  ScanLine,
  Trash2,
  Type,
  UploadCloud,
  X
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { NODE_DEFINITIONS } from "@/lib/workflow";
import { getProviderModels } from "@/lib/provider-presets";
import type { ProviderPublic, ProviderModel } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { StudioAsset, StudioNode } from "./types";

const ICONS = {
  prompt: Type,
  imageInput: ImagePlus,
  video: Clapperboard,
  stitch: Frame,
  extractFrame: ScanLine,
  output: Flag
};

export function NodeInspector({
  node,
  providers,
  assets,
  onChange,
  onDelete,
  onAssetAdded,
  onClose
}: {
  node: StudioNode | null;
  providers: ProviderPublic[];
  assets: StudioAsset[];
  onChange: (patch: Record<string, unknown>, label?: string) => void;
  onDelete: () => void;
  onAssetAdded: (asset: StudioAsset) => void;
  onClose?: () => void;
}) {
  if (!node) {
    return (
      <div className="flex h-full flex-col bg-[#0e1013]">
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
    <div className="flex h-full flex-col bg-[#0e1013]">
      <div className="border-b border-white/[0.065] p-4">
        <div className="flex items-center gap-3">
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
            className="grid size-7 place-items-center rounded-lg text-[var(--subtle)] transition hover:bg-red-500/[0.08] hover:text-red-400"
            title="删除节点"
          >
            <Trash2 className="size-3.5" />
          </button>
          {onClose ? (
            <button onClick={onClose} className="grid size-7 place-items-center rounded-lg text-[var(--subtle)] hover:bg-white/[0.05] hover:text-white xl:hidden">
              <X className="size-4" />
            </button>
          ) : null}
        </div>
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
          <ImageInputFields
            config={config}
            assets={assets}
            onChange={onChange}
            onAssetAdded={onAssetAdded}
          />
        ) : null}

        {node.data.nodeType === "video" ? (
          <VideoFields
            config={config}
            providers={providers}
            onChange={onChange}
          />
        ) : null}

        {node.data.nodeType === "stitch" ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Field label="宽度">
                <Input
                  type="number"
                  min={256}
                  step={2}
                  value={Number(config.width) || 1280}
                  onChange={(event) => onChange({ width: Number(event.target.value) })}
                />
              </Field>
              <Field label="高度">
                <Input
                  type="number"
                  min={256}
                  step={2}
                  value={Number(config.height) || 720}
                  onChange={(event) => onChange({ height: Number(event.target.value) })}
                />
              </Field>
            </div>
            <Field label="帧率">
              <Select value={Number(config.fps) || 24} onChange={(event) => onChange({ fps: Number(event.target.value) })}>
                <option value={24}>24 fps</option>
                <option value={25}>25 fps</option>
                <option value={30}>30 fps</option>
                <option value={60}>60 fps</option>
              </Select>
            </Field>
            <InfoBox>
              所有输入片段会按连线顺序拼接，自动缩放并补边到指定画布。输出不含音轨。
            </InfoBox>
          </>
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
      </div>
    </div>
  );
}

function ImageInputFields({
  config,
  assets,
  onChange,
  onAssetAdded
}: {
  config: Record<string, unknown>;
  assets: StudioAsset[];
  onChange: (patch: Record<string, unknown>) => void;
  onAssetAdded: (asset: StudioAsset) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const images = assets.filter((asset) => asset.kind === "image");
  const selected = images.find((asset) => asset.id === config.assetId);

  async function upload(file: File) {
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch("/api/assets/upload", { method: "POST", body: form });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "上传失败");
      onAssetAdded(data.asset);
      onChange({ assetId: data.asset.id, url: "" });
      toast.success("图片已上传");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "上传失败");
    } finally {
      setUploading(false);
    }
  }

  return (
    <>
      <div>
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-medium text-[var(--muted-strong)]">图片素材</span>
          <button onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-1 text-[10px] text-[var(--accent)]">
            {uploading ? <LoaderCircle className="size-3 animate-spin" /> : <UploadCloud className="size-3" />}
            上传
          </button>
          <input
            ref={fileRef}
            type="file"
            hidden
            accept="image/*"
            onChange={(event) => event.target.files?.[0] && void upload(event.target.files[0])}
          />
        </div>
        <button
          onClick={() => fileRef.current?.click()}
          className={cn(
            "relative grid aspect-[4/3] w-full place-items-center overflow-hidden rounded-xl border border-dashed bg-black/20 transition",
            selected ? "border-white/[0.1]" : "border-white/[0.1] hover:border-[var(--accent)]/35"
          )}
        >
          {selected ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={selected.thumbnailUrl || selected.url} alt={selected.name} className="size-full object-cover" />
          ) : (
            <span className="text-center">
              <ImagePlus className="mx-auto mb-2 size-5 text-[var(--subtle)]" />
              <span className="block text-[10px] text-[var(--subtle)]">点击上传参考图</span>
            </span>
          )}
        </button>
      </div>
      <Field label="从资产库选择">
        <Select
          value={String(config.assetId || "")}
          onChange={(event) => onChange({ assetId: event.target.value, url: "" })}
        >
          <option value="">不使用本地素材</option>
          {images.map((asset) => (
            <option key={asset.id} value={asset.id}>{asset.name}</option>
          ))}
        </Select>
      </Field>
      <div className="flex items-center gap-3">
        <div className="h-px flex-1 bg-white/[0.06]" />
        <span className="text-[9px] uppercase tracking-[0.12em] text-[var(--subtle)]">或</span>
        <div className="h-px flex-1 bg-white/[0.06]" />
      </div>
      <Field label="远程图片 URL" hint="需公网可访问">
        <Input
          value={String(config.url || "")}
          onChange={(event) => onChange({ url: event.target.value, assetId: "" })}
          placeholder="https://..."
        />
      </Field>
    </>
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
  const providerModels = getProviderModels(provider?.config);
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
            const models = getProviderModels(next?.config);
            const defaultId = String(next?.config?.defaultModel || models.find((model) => model.recommended)?.id || models[0]?.id || "");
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
                {model.name}{model.mode === "image-to-video" ? " · 图生视频" : model.mode === "text-to-video" ? " · 文生视频" : " · 文生/图生"}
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

  useEffect(() => {
    const next =
      config.extra && typeof config.extra === "object" && !Array.isArray(config.extra)
        ? JSON.stringify(config.extra, null, 2)
        : "{}";
    if (!invalid) setValue(next);
  }, [config.extra, invalid]);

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
