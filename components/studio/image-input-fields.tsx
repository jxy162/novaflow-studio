"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Check,
  ClipboardPaste,
  Globe2,
  ImagePlus,
  Images,
  Library,
  Link2,
  LoaderCircle,
  UploadCloud,
  X
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import type { StudioAsset } from "./types";

const TABS = [
  { id: "upload", label: "上传", icon: UploadCloud },
  { id: "url", label: "链接", icon: Link2 },
  { id: "library", label: "资产", icon: Library },
  { id: "data", label: "Base64", icon: Globe2 }
] as const;

type TabId = (typeof TABS)[number]["id"];

export function ImageSourceFields({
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
  const images = assets.filter((asset) => asset.kind === "image");
  const selectedAsset = images.find((asset) => asset.id === config.assetId);
  const initialTab: TabId = config.assetId ? "library" : config.url ? "url" : "upload";
  const [tab, setTab] = useState<TabId>(initialTab);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dataUrl, setDataUrl] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTab(config.assetId ? "library" : config.url ? "url" : "upload");
  }, [config.assetId]);

  async function upload(file: File) {
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch("/api/assets/upload", { method: "POST", body: form });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "上传失败");
      onAssetAdded(data.asset);
      onChange({ assetId: data.asset.id, url: "" });
      toast.success("图片已上传并加入资产库");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "上传失败");
    } finally {
      setBusy(false);
    }
  }

  async function importImage(payload: { url?: string; dataUrl?: string }) {
    setBusy(true);
    try {
      const response = await fetch("/api/assets/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "导入图片失败");
      onAssetAdded(data.asset);
      onChange({ assetId: data.asset.id, url: "" });
      setDataUrl("");
      toast.success("图片已导入资产库");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "导入图片失败");
    } finally {
      setBusy(false);
    }
  }

  async function pasteFromClipboard() {
    try {
      if (!navigator.clipboard?.read) throw new Error("当前浏览器不支持读取剪贴板");
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const type = item.types.find((value) => value.startsWith("image/"));
        if (!type) continue;
        const blob = await item.getType(type);
        await upload(new File([blob], `clipboard.${type.split("/")[1] || "png"}`, { type }));
        return;
      }
      toast.error("剪贴板中没有图片");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "无法读取剪贴板");
    }
  }

  const sourceLabel = selectedAsset
    ? selectedAsset.name
    : config.url
      ? String(config.url)
      : "尚未选择图片";

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-white/[0.065] bg-white/[0.018] p-3">
        <div className="flex items-start gap-3">
          {selectedAsset?.thumbnailUrl || selectedAsset?.url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={selectedAsset.thumbnailUrl || selectedAsset.url} alt={selectedAsset.name} className="size-14 shrink-0 rounded-lg object-cover" />
          ) : config.url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={String(config.url)} alt="远程图片" className="size-14 shrink-0 rounded-lg object-cover" />
          ) : (
            <div className="grid size-14 shrink-0 place-items-center rounded-lg bg-white/[0.04]"><ImagePlus className="size-5 text-[var(--subtle)]" /></div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-medium text-[var(--muted-strong)]">当前图片源</span>
              <span className="rounded bg-white/[0.05] px-1.5 py-0.5 text-[8px] uppercase tracking-[0.08em] text-[var(--subtle)]">
                {selectedAsset ? "资产库" : config.url ? "URL" : "未设置"}
              </span>
            </div>
            <div className="mt-1 truncate text-[10px] text-[var(--muted)]" title={sourceLabel}>{sourceLabel}</div>
          </div>
          {selectedAsset || config.url ? (
            <button onClick={() => onChange({ assetId: "", url: "" })} className="grid size-7 place-items-center rounded-lg text-[var(--subtle)] hover:bg-white/[0.05] hover:text-white" title="清除图片">
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-4 gap-1 rounded-xl border border-white/[0.07] bg-white/[0.018] p-1">
        {TABS.map((item) => (
          <button key={item.id} onClick={() => setTab(item.id)} className={cn("inline-flex h-9 min-w-0 items-center justify-center gap-1 whitespace-nowrap rounded-lg px-1 text-[10px] font-medium transition", tab === item.id ? "bg-white/[0.09] text-white" : "text-[var(--subtle)] hover:text-white")}>
            <item.icon className="size-3" />{item.label}
          </button>
        ))}
      </div>

      {tab === "upload" ? (
        <div
          onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => { event.preventDefault(); setDragging(false); const file = event.dataTransfer.files[0]; if (file?.type.startsWith("image/")) void upload(file); }}
          className={cn("grid min-h-40 place-items-center rounded-xl border border-dashed p-5 text-center transition", dragging ? "border-[var(--accent)]/55 bg-[var(--accent)]/[0.04]" : "border-white/[0.1] bg-black/10")}
        >
          <div>
            <div className="mx-auto mb-3 grid size-11 place-items-center rounded-2xl bg-white/[0.04]">
              {busy ? <LoaderCircle className="size-5 animate-spin text-[var(--accent)]" /> : <UploadCloud className="size-5 text-[var(--subtle)]" />}
            </div>
            <div className="text-[11px] font-medium">拖放图片到这里</div>
            <p className="mt-1 text-[10px] text-[var(--muted)]">JPG、PNG、WebP、GIF；也可从剪贴板粘贴</p>
            <div className="mt-4 flex justify-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => fileRef.current?.click()} disabled={busy}><ImagePlus className="size-3" /> 选择文件</Button>
              <Button variant="ghost" size="sm" onClick={() => void pasteFromClipboard()} disabled={busy}><ClipboardPaste className="size-3" /> 剪贴板</Button>
            </div>
            <input ref={fileRef} type="file" hidden accept="image/*" capture="environment" onChange={(event) => event.target.files?.[0] && void upload(event.target.files[0])} />
          </div>
        </div>
      ) : null}

      {tab === "url" ? (
        <div className="space-y-3">
          <Field label="互联网图片 URL" hint="需公网可访问">
            <Input value={String(config.url || "")} onChange={(event) => onChange({ url: event.target.value, assetId: "" })} placeholder="https://example.com/image.jpg" />
          </Field>
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" className="flex-1" onClick={() => {
              if (!String(config.url || "").trim()) return toast.error("请填写图片 URL");
              toast.success("已直接使用该图片链接");
            }}><Check className="size-3" /> 直接使用链接</Button>
            <Button size="sm" className="flex-1" onClick={() => {
              const url = String(config.url || "").trim();
              if (!url) return toast.error("请填写图片 URL");
              void importImage({ url });
            }} disabled={busy}>{busy ? <LoaderCircle className="size-3 animate-spin" /> : <UploadCloud className="size-3" />} 导入并保存</Button>
          </div>
          {config.url ? // eslint-disable-next-line @next/next/no-img-element
            <img src={String(config.url)} alt="URL 预览" className="max-h-52 w-full rounded-xl border border-white/[0.07] bg-black/20 object-contain" /> : null}
          <div className="rounded-lg border border-amber-400/10 bg-amber-400/[0.025] p-2.5 text-[9px] leading-4 text-amber-100/60">
            直接使用链接时，模型服务必须能从公网访问该地址。建议点击「导入并保存」，由 NovaFlow 保存后通过签名 URL 提供给模型。
          </div>
        </div>
      ) : null}

      {tab === "library" ? (
        <div>
          <div className="mb-2 flex items-center justify-between"><span className="text-[10px] font-medium text-[var(--muted-strong)]">图片资产</span><Link href="/assets" className="text-[9px] text-[var(--accent)]">管理资产库</Link></div>
          {images.length ? (
            <div className="scrollbar-thin grid max-h-64 grid-cols-3 gap-2 overflow-y-auto pr-1">
              {images.map((asset) => (
                <button key={asset.id} onClick={() => onChange({ assetId: asset.id, url: "" })} className={cn("relative aspect-square overflow-hidden rounded-lg border bg-black/20 transition", config.assetId === asset.id ? "border-[var(--accent)]/55" : "border-white/[0.07] hover:border-white/[0.16]")}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={asset.thumbnailUrl || asset.url} alt={asset.name} className="size-full object-cover" />
                  {config.assetId === asset.id ? <span className="absolute right-1.5 top-1.5 grid size-4 place-items-center rounded-full bg-[var(--accent)] text-black"><Check className="size-2.5" /></span> : null}
                  <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/75 to-transparent px-1.5 pb-1 pt-4 text-[9px] text-white/80">{asset.name}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="grid min-h-28 place-items-center rounded-xl border border-dashed border-white/[0.08] text-center text-[10px] text-[var(--subtle)]">
              <span><Images className="mx-auto mb-2 size-4" />资产库中还没有图片</span>
            </div>
          )}
        </div>
      ) : null}

      {tab === "data" ? (
        <div className="space-y-3">
          <Field label="图片 Data URL / Base64" hint="data:image/...;base64,...">
            <Textarea value={dataUrl} onChange={(event) => setDataUrl(event.target.value)} placeholder="data:image/png;base64,..." className="min-h-28 font-mono text-[9px] leading-4" spellCheck={false} />
          </Field>
          {dataUrl.startsWith("data:image/") ? // eslint-disable-next-line @next/next/no-img-element
            <img src={dataUrl} alt="Data URL 预览" className="max-h-44 w-full rounded-xl border border-white/[0.07] bg-black/20 object-contain" /> : null}
          <Button size="sm" className="w-full" onClick={() => void importImage({ dataUrl })} disabled={busy || !dataUrl.trim()}>{busy ? <LoaderCircle className="size-3 animate-spin" /> : <UploadCloud className="size-3" />} 导入到资产库并使用</Button>
        </div>
      ) : null}

      <div className="rounded-xl border border-white/[0.06] bg-white/[0.018] p-3 text-[10px] leading-5 text-[var(--muted)]">
        也可以把「视频抽帧」等图片输出节点连接到当前图片输入端口，作为工作流内部图片来源。
      </div>
    </div>
  );
}
