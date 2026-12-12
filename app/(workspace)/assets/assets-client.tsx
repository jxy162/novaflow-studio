"use client";

import { useMemo, useRef, useState } from "react";
import {
  AudioLines,
  Download,
  FileImage,
  Film,
  Grid2X2,
  Image as ImageIcon,
  LoaderCircle,
  Play,
  Plus,
  Search,
  Trash2,
  UploadCloud,
  X
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/primitives";
import { cn, formatBytes, formatDate, formatDuration } from "@/lib/utils";

type Asset = {
  id: string;
  kind: "image" | "video" | "audio" | "other";
  name: string;
  url: string;
  thumbnailUrl: string | null;
  mimeType: string;
  sizeBytes: string | number;
  width: number | null;
  height: number | null;
  durationSeconds: string | number | null;
  source: string;
  createdAt: string;
};

const TABS = [
  { value: "all", label: "全部", icon: Grid2X2 },
  { value: "video", label: "视频", icon: Film },
  { value: "image", label: "图片", icon: ImageIcon },
  { value: "audio", label: "音频", icon: AudioLines }
];

export function AssetsClient({ initialAssets }: { initialAssets: Asset[] }) {
  const [assets, setAssets] = useState(initialAssets);
  const [tab, setTab] = useState("all");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Asset | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return assets.filter(
      (asset) =>
        (tab === "all" || asset.kind === tab) &&
        (!needle || asset.name.toLowerCase().includes(needle))
    );
  }, [assets, search, tab]);

  async function uploadFiles(files: FileList | File[]) {
    const list = Array.from(files);
    if (!list.length) return;
    setUploading(true);
    setProgress(0);
    for (let index = 0; index < list.length; index += 1) {
      const file = list[index];
      try {
        const asset = await uploadOne(file, (value) => {
          setProgress(Math.round(((index + value / 100) / list.length) * 100));
        });
        setAssets((current) => [asset, ...current]);
      } catch (error) {
        toast.error(`${file.name}: ${error instanceof Error ? error.message : "上传失败"}`);
      }
    }
    setUploading(false);
    setProgress(100);
    toast.success("上传处理完成");
  }

  function uploadOne(file: File, onProgress: (value: number) => void) {
    return new Promise<Asset>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/assets/upload");
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) onProgress((event.loaded / event.total) * 100);
      };
      xhr.onerror = () => reject(new Error("网络错误"));
      xhr.onload = () => {
        try {
          const data = JSON.parse(xhr.responseText);
          if (xhr.status >= 200 && xhr.status < 300) resolve(data.asset);
          else reject(new Error(data.error || "上传失败"));
        } catch {
          reject(new Error("服务器响应无法解析"));
        }
      };
      const form = new FormData();
      form.append("file", file);
      xhr.send(form);
    });
  }

  async function removeAsset(asset: Asset) {
    if (!window.confirm(`删除资产「${asset.name}」？`)) return;
    try {
      const response = await fetch(`/api/assets/${asset.id}`, { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "删除失败");
      setAssets((current) => current.filter((item) => item.id !== asset.id));
      if (selected?.id === asset.id) setSelected(null);
      toast.success("资产已删除");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "删除失败");
    }
  }

  return (
    <>
      <div className="mx-auto max-w-[1480px] px-5 pb-24 pt-7 sm:px-8 lg:px-10 lg:pb-12 lg:pt-9">
        <header className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="mb-2 text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--accent)]">Assets</div>
            <h1 className="text-3xl font-semibold tracking-[-0.045em]">资产库</h1>
            <p className="mt-1.5 text-sm text-[var(--muted)]">上传参考图，集中管理工作流产出的视频与中间帧。</p>
          </div>
          <Button size="lg" onClick={() => inputRef.current?.click()} disabled={uploading}>
            {uploading ? <LoaderCircle className="size-4 animate-spin" /> : <UploadCloud className="size-4" />}
            {uploading ? `上传中 ${progress}%` : "上传素材"}
          </Button>
          <input
            ref={inputRef}
            type="file"
            hidden
            multiple
            accept="image/*,video/*,audio/*"
            onChange={(event) => event.target.files && void uploadFiles(event.target.files)}
          />
        </header>

        <div
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            if (event.dataTransfer.files.length) void uploadFiles(event.dataTransfer.files);
          }}
          className={cn(
            "mb-5 flex items-center gap-4 rounded-2xl border border-dashed px-5 py-4 transition",
            dragging
              ? "border-[var(--accent)]/60 bg-[var(--accent)]/[0.05]"
              : "border-white/[0.09] bg-white/[0.012]"
          )}
        >
          <div className="grid size-9 place-items-center rounded-xl bg-white/[0.04]">
            <Plus className="size-4 text-[var(--muted)]" />
          </div>
          <div className="flex-1">
            <div className="text-xs font-medium">拖放文件到这里</div>
            <div className="mt-0.5 text-[10px] text-[var(--subtle)]">
              支持 JPG、PNG、WebP、MP4、WebM、MOV、MP3；单文件最大 64 MB。
            </div>
          </div>
          {uploading ? (
            <div className="w-28">
              <div className="h-1 overflow-hidden rounded-full bg-white/[0.07]">
                <div className="h-full rounded-full bg-[var(--accent)] transition-all" style={{ width: `${progress}%` }} />
              </div>
            </div>
          ) : (
            <button onClick={() => inputRef.current?.click()} className="text-[11px] font-medium text-[var(--accent)]">
              选择文件
            </button>
          )}
        </div>

        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex gap-1 rounded-xl border border-white/[0.075] bg-white/[0.018] p-1">
            {TABS.map((item) => (
              <button
                key={item.value}
                onClick={() => setTab(item.value)}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs transition",
                  tab === item.value ? "bg-white/[0.09] text-white" : "text-[var(--subtle)] hover:text-white"
                )}
              >
                <item.icon className="size-3.5" />
                {item.label}
                <span className="text-[9px] text-[var(--subtle)]">
                  {item.value === "all" ? assets.length : assets.filter((asset) => asset.kind === item.value).length}
                </span>
              </button>
            ))}
          </div>
          <div className="relative w-full sm:max-w-64">
            <Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[var(--subtle)]" />
            <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索资产..." className="pl-9" />
          </div>
        </div>

        {filtered.length ? (
          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
            {filtered.map((asset) => (
              <button
                key={asset.id}
                onClick={() => setSelected(asset)}
                className="panel group overflow-hidden rounded-2xl text-left transition hover:border-white/[0.14]"
              >
                <div className="relative aspect-[4/3] overflow-hidden bg-[#0d0f12]">
                  {asset.kind === "video" ? (
                    asset.thumbnailUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={asset.thumbnailUrl} alt={asset.name} className="size-full object-cover transition duration-500 group-hover:scale-[1.03]" />
                    ) : (
                      <video src={asset.url} muted playsInline preload="metadata" className="size-full object-cover" />
                    )
                  ) : asset.kind === "image" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={asset.thumbnailUrl || asset.url} alt={asset.name} className="size-full object-cover transition duration-500 group-hover:scale-[1.03]" />
                  ) : (
                    <div className="grid size-full place-items-center">
                      <AudioLines className="size-8 text-[var(--subtle)]" />
                    </div>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-black/5 opacity-70" />
                  <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-md bg-black/45 px-1.5 py-1 text-[9px] text-white/65 backdrop-blur">
                    {asset.kind === "video" ? <Play className="size-2.5 fill-current" /> : <FileImage className="size-2.5" />}
                    {asset.kind === "video" ? "视频" : asset.kind === "image" ? "图片" : asset.kind === "audio" ? "音频" : "文件"}
                  </span>
                  {asset.durationSeconds ? (
                    <span className="absolute bottom-2 right-2 rounded bg-black/50 px-1.5 py-0.5 font-mono text-[9px] text-white/70 backdrop-blur">
                      {formatDuration(asset.durationSeconds)}
                    </span>
                  ) : null}
                  <div className="absolute inset-0 grid place-items-center opacity-0 transition group-hover:opacity-100">
                    <span className="grid size-10 place-items-center rounded-full border border-white/15 bg-black/30 text-white backdrop-blur-md">
                      {asset.kind === "video" ? <Play className="size-4 fill-current" /> : <ImageIcon className="size-4" />}
                    </span>
                  </div>
                </div>
                <div className="p-3">
                  <div className="truncate text-xs font-medium">{asset.name}</div>
                  <div className="mt-1.5 flex items-center justify-between text-[9px] text-[var(--subtle)]">
                    <span>{formatDate(asset.createdAt)}</span>
                    <span>{formatBytes(asset.sizeBytes)}</span>
                  </div>
                </div>
              </button>
            ))}
          </div>
        ) : (
          <div className="panel grid min-h-[380px] place-items-center rounded-2xl text-center">
            <div className="p-8">
              <div className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl border border-white/[0.08] bg-white/[0.025]">
                <ImageIcon className="size-5 text-[var(--subtle)]" />
              </div>
              <div className="text-sm font-medium">{search ? "没有匹配的资产" : "资产库还是空的"}</div>
              <p className="mt-1.5 text-xs text-[var(--subtle)]">上传参考图，或运行一次工作流。</p>
            </div>
          </div>
        )}
      </div>

      <Dialog open={Boolean(selected)} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent className="max-w-4xl p-0">
          {selected ? (
            <div className="grid lg:grid-cols-[1.35fr_.65fr]">
              <div className="grid min-h-[340px] place-items-center overflow-hidden rounded-l-2xl bg-black">
                {selected.kind === "video" ? (
                  <video src={selected.url} controls autoPlay loop className="max-h-[76vh] w-full" />
                ) : selected.kind === "image" ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={selected.url} alt={selected.name} className="max-h-[76vh] w-full object-contain" />
                ) : (
                  <audio src={selected.url} controls className="w-4/5" />
                )}
              </div>
              <div className="flex flex-col p-5">
                <div className="pr-8">
                  <Badge className="badge-neutral">{selected.kind}</Badge>
                  <DialogTitle className="mt-4 break-all text-base">{selected.name}</DialogTitle>
                  <DialogDescription>{selected.source === "upload" ? "手动上传" : `来源：${selected.source}`}</DialogDescription>
                </div>
                <dl className="mt-6 space-y-3 border-t border-white/[0.065] pt-5 text-xs">
                  {[
                    ["尺寸", selected.width && selected.height ? `${selected.width} × ${selected.height}` : "—"],
                    ["时长", formatDuration(selected.durationSeconds)],
                    ["大小", formatBytes(selected.sizeBytes)],
                    ["类型", selected.mimeType],
                    ["创建", formatDate(selected.createdAt, true)]
                  ].map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-4">
                      <dt className="text-[var(--subtle)]">{label}</dt>
                      <dd className="text-right text-[var(--muted-strong)]">{value}</dd>
                    </div>
                  ))}
                </dl>
                <div className="mt-auto flex gap-2 pt-6">
                  <Button asChild variant="secondary" className="flex-1">
                    <a href={selected.url} download={selected.name}>
                      <Download className="size-3.5" /> 下载
                    </a>
                  </Button>
                  <Button variant="danger" size="icon" onClick={() => void removeAsset(selected)} title="删除">
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
