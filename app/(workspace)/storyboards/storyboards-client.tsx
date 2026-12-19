"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Bot,
  Clock3,
  Download,
  FileJson,
  FileText,
  Film,
  LoaderCircle,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  UploadCloud
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/primitives";
import { cn, formatDate, formatDuration } from "@/lib/utils";
import type { StoryboardDto } from "@/lib/storyboard";
import { storyboardTotalDuration } from "@/lib/storyboard";

const SAMPLE_MARKDOWN = [
  "# 雨夜追踪 分镜表",
  "",
  "> 雨夜天台，两名旧搭档因一桩失踪案再次相遇。",
  "",
  "| 镜号 | 场次 | 镜头标题 | 景别 | 运镜 | 时长(秒) | 画面描述 | 台词 | 人物 | 白模 | 生成提示词 |",
  "| --- | --- | --- | --- | --- | ---: | --- | --- | --- | --- | --- |",
  "| 01 | 1 | 雨夜开场 | 远景 | 推镜 | 5 | 雨夜天台，霓虹倒影，林夏撑伞走入画面 | 林夏：终于到了。 | 林夏、周屿 | 天台对峙 | 电影感雨夜，冷色霓虹，缓慢推近 |",
  "| 02 | 1 | 隔灯对峙 | 中景 | 固定 | 4 | 林夏在左、周屿在右，隔着一盏旧灯对视 | 周屿：你迟到了。 | 林夏、周屿 | 天台对峙 | 中景双人构图，冷暖对比，浅景深 |",
  "| 03 | 1 | 手部特写 | 特写 | 手持 | 3 | 林夏攥紧发皱的车票，雨水滴落 | | 林夏 | | 特写，雨水，旧车票，微距质感 |"
].join("\n");

const SOURCE_LABEL: Record<string, string> = {
  manual: "手动创建",
  markdown: "Markdown 导入",
  json: "JSON 导入",
  ai: "AI 助手生成"
};

const SOURCE_STYLE: Record<string, string> = {
  manual: "border-white/[0.09] bg-white/[0.03] text-[var(--muted)]",
  markdown: "border-sky-400/20 bg-sky-400/[0.07] text-sky-200",
  json: "border-violet-400/20 bg-violet-400/[0.07] text-violet-200",
  ai: "border-[var(--accent)]/25 bg-[var(--accent)]/[0.08] text-[var(--accent)]"
};

export function StoryboardsClient({
  initialStoryboards,
  workflows
}: {
  initialStoryboards: StoryboardDto[];
  workflows: Array<{ id: string; name: string }>;
}) {
  const router = useRouter();
  const [storyboards, setStoryboards] = useState(initialStoryboards);
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importContent, setImportContent] = useState("");
  const [importFilename, setImportFilename] = useState("");
  const [importTitle, setImportTitle] = useState("");
  const [importWorkflowId, setImportWorkflowId] = useState("");
  const [importFormat, setImportFormat] = useState<"auto" | "markdown" | "json">("auto");
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof fetchPreview>> | null>(null);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return storyboards;
    return storyboards.filter(
      (storyboard) =>
        storyboard.title.toLowerCase().includes(needle) ||
        storyboard.description.toLowerCase().includes(needle) ||
        storyboard.workflowName?.toLowerCase().includes(needle)
    );
  }, [search, storyboards]);

  const totalShots = storyboards.reduce((sum, storyboard) => sum + storyboard.shots.length, 0);

  function resetImport() {
    setImportContent("");
    setImportFilename("");
    setImportTitle("");
    setImportWorkflowId("");
    setImportFormat("auto");
    setPreview(null);
    setImportError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function openImport() {
    resetImport();
    setImportOpen(true);
  }

  async function createBlank() {
    setCreating(true);
    try {
      const response = await fetch("/api/storyboards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "未命名分镜表", description: "", shots: [], sourceFormat: "manual" })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "创建失败");
      router.push(`/storyboards/${data.storyboard.id}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "创建失败");
      setCreating(false);
    }
  }

  async function onPickFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 1_500_000) {
      setImportError("文件超过 1.5 MB，请精简后再导入");
      return;
    }
    setImportFilename(file.name);
    setImportContent(await file.text());
    setPreview(null);
    setImportError(null);
    if (/\.json$/i.test(file.name)) setImportFormat("json");
    else setImportFormat("auto");
  }

  async function fetchPreview() {
    if (!importContent.trim()) {
      setImportError("请粘贴分镜文档或选择文件");
      return null;
    }
    const response = await fetch("/api/storyboards/parse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: importContent,
        filename: importFilename || undefined,
        format: importFormat
      })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "解析失败");
    return data.preview as {
      title: string;
      description: string;
      shots: StoryboardDto["shots"];
      format: "markdown" | "json";
      warnings: string[];
      characterNames: string[];
      whiteModelNames: string[];
      snapshotCounts: { characters: number; whiteModels: number } | null;
    };
  }

  async function runPreview() {
    setParsing(true);
    setImportError(null);
    try {
      const result = await fetchPreview();
      if (result) {
        setPreview(result);
        if (!importTitle.trim()) setImportTitle(result.title);
      }
    } catch (error) {
      setImportError(error instanceof Error ? error.message : "解析失败");
      setPreview(null);
    } finally {
      setParsing(false);
    }
  }

  async function runImport() {
    if (!importContent.trim()) {
      setImportError("请粘贴分镜文档或选择文件");
      return;
    }
    setImporting(true);
    setImportError(null);
    try {
      const response = await fetch("/api/storyboards/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: importContent,
          filename: importFilename || undefined,
          format: importFormat,
          title: importTitle.trim() || undefined,
          workflowId: importWorkflowId || null
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "导入失败");
      toast.success(
        data.warnings?.length
          ? `已导入 ${data.storyboard.shots.length} 个镜头（${data.warnings.length} 条提示）`
          : `已导入 ${data.storyboard.shots.length} 个镜头`
      );
      setImportOpen(false);
      router.push(`/storyboards/${data.storyboard.id}`);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : "导入失败");
      setImporting(false);
    }
  }

  async function deleteStoryboard(storyboard: StoryboardDto) {
    if (!window.confirm(`删除分镜表「${storyboard.title}」？此操作不可撤销。`)) return;
    setDeletingId(storyboard.id);
    try {
      const response = await fetch(`/api/storyboards/${storyboard.id}`, { method: "DELETE" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "删除失败");
      setStoryboards((current) => current.filter((item) => item.id !== storyboard.id));
      toast.success("分镜表已删除");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "删除失败");
    } finally {
      setDeletingId(null);
    }
  }

  async function exportStoryboard(storyboard: StoryboardDto, format: "md" | "json") {
    setExporting(`${storyboard.id}:${format}`);
    try {
      const response = await fetch(`/api/storyboards/${storyboard.id}/export?format=${format}`);
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "导出失败");
      }
      const blob = await response.blob();
      const disposition = response.headers.get("content-disposition") || "";
      const utf8 = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disposition)?.[1];
      const filename = utf8 ? decodeURIComponent(utf8.replace(/^"|"$/g, "")) : `storyboard.${format}`;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      toast.success(format === "md" ? "已导出 Markdown 分镜表" : "已导出 JSON 分镜包");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "导出失败");
    } finally {
      setExporting(null);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1480px] space-y-6 px-5 py-7 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--accent)]">
            <Film className="size-3.5" /> Pre-production
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">分镜表</h1>
          <p className="mt-1.5 max-w-2xl text-[13px] leading-6 text-[var(--muted)]">
            粘贴或导入 Markdown 分镜文档即可自动识别镜头，表格可直接编辑、导出 Markdown / JSON；也可交给 Studio 的 AI 助手转化为分镜表与完整工作流。
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={openImport}>
            <UploadCloud className="size-4" /> 导入 Markdown / JSON
          </Button>
          <Button onClick={createBlank} disabled={creating}>
            {creating ? <LoaderCircle className="size-4 animate-spin" /> : <Plus className="size-4" />}
            新建分镜表
          </Button>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
        <div className="panel flex items-center gap-3 rounded-2xl px-4 py-3.5">
          <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-[var(--accent)]/[0.09] text-[var(--accent)]">
            <FileText className="size-4" />
          </div>
          <div>
            <div className="text-[13px] font-semibold">{storyboards.length} 份分镜表</div>
            <div className="text-[11px] text-[var(--subtle)]">共 {totalShots} 个镜头 · 支持表格、标题字段块与 JSON 包</div>
          </div>
        </div>
        <div className="panel flex items-center gap-3 rounded-2xl px-4 py-3.5">
          <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-sky-400/[0.08] text-sky-300">
            <Sparkles className="size-4" />
          </div>
          <div>
            <div className="text-[13px] font-semibold">Markdown 自动识别分镜</div>
            <div className="text-[11px] text-[var(--subtle)]">识别镜号、景别、运镜、时长、画面、台词、人物与白模引用</div>
          </div>
        </div>
        <div className="panel hidden items-center gap-3 rounded-2xl px-4 py-3.5 xl:flex">
          <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-violet-400/[0.08] text-violet-300">
            <Bot className="size-4" />
          </div>
          <div>
            <div className="text-[13px] font-semibold">AI 助手 · 分镜成片</div>
            <div className="text-[11px] text-[var(--subtle)]">打开分镜后，用 AI 助手把分镜内容直接转成工作流</div>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:max-w-80">
          <Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[var(--subtle)]" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索分镜表、描述或关联工作流..." className="pl-9" />
        </div>
        <div className="text-[11px] text-[var(--subtle)]">导入不会覆盖已有分镜表 · 支持 .md / .markdown / .json / .txt</div>
      </div>

      {filtered.length ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((storyboard) => {
            const duration = storyboard.totalDurationSeconds ?? storyboardTotalDuration(storyboard.shots);
            const source = storyboard.sourceFormat || "manual";
            return (
              <div key={storyboard.id} className="panel group relative flex flex-col overflow-hidden rounded-2xl transition hover:border-white/[0.15]">
                <Link href={`/storyboards/${storyboard.id}`} className="block flex-1 p-5 pb-4">
                  <div className="flex items-start justify-between gap-3">
                    <Badge className={cn("border", SOURCE_STYLE[source] || SOURCE_STYLE.manual)}>{SOURCE_LABEL[source] || source}</Badge>
                    <span className="text-[10px] text-[var(--subtle)]">v{storyboard.version}</span>
                  </div>
                  <h2 className="mt-3 line-clamp-2 text-[16px] font-semibold tracking-tight transition group-hover:text-[var(--accent)]">
                    {storyboard.title}
                  </h2>
                  <p className="mt-1.5 line-clamp-2 min-h-10 text-[12px] leading-5 text-[var(--muted)]">
                    {storyboard.description || "暂无简介，打开后可补充场景与分镜说明。"}
                  </p>
                  <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-[var(--muted)]">
                    <span className="inline-flex items-center gap-1.5">
                      <Film className="size-3.5 text-[var(--accent)]" /> {storyboard.shots.length} 个镜头
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Clock3 className="size-3.5 text-[var(--muted)]" /> 预计 {formatDuration(duration)}
                    </span>
                    <span>{formatDate(storyboard.updatedAt)}</span>
                  </div>
                  {storyboard.workflowName ? (
                    <div className="mt-3 inline-flex max-w-full items-center gap-1.5 rounded-lg border border-white/[0.07] bg-white/[0.03] px-2 py-1 text-[10.5px] text-[var(--muted)]">
                      <span className="truncate">工作流：{storyboard.workflowName}</span>
                    </div>
                  ) : null}
                </Link>
                <div className="flex items-center gap-1 border-t border-white/[0.055] px-3 py-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => exportStoryboard(storyboard, "md")}
                    disabled={exporting === `${storyboard.id}:md`}
                    title="导出 Markdown"
                  >
                    {exporting === `${storyboard.id}:md` ? <LoaderCircle className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
                    MD
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => exportStoryboard(storyboard, "json")}
                    disabled={exporting === `${storyboard.id}:json`}
                    title="导出 JSON（含人物与白模快照）"
                  >
                    {exporting === `${storyboard.id}:json` ? <LoaderCircle className="size-3.5 animate-spin" /> : <FileJson className="size-3.5" />}
                    JSON
                  </Button>
                  <Link
                    href={`/storyboards/${storyboard.id}`}
                    className="ml-auto inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[11px] text-[var(--muted)] transition hover:bg-white/[0.05] hover:text-white"
                  >
                    打开编辑 <ArrowRight className="size-3" />
                  </Link>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-red-300/70 hover:text-red-200"
                    disabled={deletingId === storyboard.id}
                    onClick={() => deleteStoryboard(storyboard)}
                    title="删除分镜表"
                  >
                    {deletingId === storyboard.id ? <LoaderCircle className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="panel grid place-items-center rounded-2xl px-6 py-16 text-center">
          <div className="grid size-14 place-items-center rounded-2xl border border-[var(--accent)]/20 bg-[var(--accent)]/[0.06] text-[var(--accent)]">
            <Film className="size-6" />
          </div>
          <h2 className="mt-4 text-lg font-semibold">{search ? "没有匹配的分镜表" : "还没有分镜表"}</h2>
          <p className="mt-2 max-w-md text-[13px] leading-6 text-[var(--muted)]">
            {search
              ? "换一个关键词试试，或清空搜索。"
              : "可以直接新建空白表格逐镜填写，也可以导入 Markdown 分镜文档，自动识别镜号、画面、台词、人物与白模。"}
          </p>
          {!search ? (
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <Button variant="secondary" onClick={openImport}>
                <UploadCloud className="size-4" /> 导入 Markdown
              </Button>
              <Button onClick={createBlank} disabled={creating}>
                <Plus className="size-4" /> 新建分镜表
              </Button>
            </div>
          ) : null}
        </div>
      )}

      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="max-w-3xl">
          <DialogTitle>导入分镜表</DialogTitle>
          <DialogDescription>
            粘贴 Markdown 分镜文档，或上传 .md / .json 文件。先「识别预览」确认镜头，再创建分镜表；导入始终新建，不覆盖已有分镜。
          </DialogDescription>
          <div className="mt-5 space-y-4">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px]">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".md,.markdown,.json,.txt,text/markdown,application/json,text/plain"
                  className="hidden"
                  onChange={(event) => void onPickFile(event.target.files?.[0])}
                />
                <Button variant="secondary" size="sm" onClick={() => fileInputRef.current?.click()}>
                  <Upload className="size-3.5" /> 选择文件
                </Button>
                <Button variant="ghost" size="sm" onClick={() => { setImportContent(SAMPLE_MARKDOWN); setImportFilename("示例-雨夜追踪.md"); setPreview(null); setImportError(null); }}>
                  填入示例
                </Button>
                {importFilename ? <span className="max-w-48 truncate text-[11px] text-[var(--muted)]">{importFilename}</span> : null}
              </div>
              <Select value={importFormat} onChange={(event) => setImportFormat(event.target.value as "auto" | "markdown" | "json")} aria-label="文档格式">
                <option value="auto">自动识别格式</option>
                <option value="markdown">Markdown 文档</option>
                <option value="json">JSON 分镜包</option>
              </Select>
            </div>
            <Textarea
              value={importContent}
              onChange={(event) => { setImportContent(event.target.value); setPreview(null); setImportError(null); }}
              placeholder="在这里粘贴 Markdown 分镜表，或点击「填入示例」体验自动识别…"
              className="min-h-52 font-mono text-[12px] leading-5"
            />

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5">
                <span className="text-[11px] font-semibold text-[var(--muted-strong)]">标题（可选）</span>
                <Input value={importTitle} onChange={(event) => setImportTitle(event.target.value)} placeholder="默认使用文档标题" />
              </label>
              <label className="space-y-1.5">
                <span className="text-[11px] font-semibold text-[var(--muted-strong)]">关联工作流（可选）</span>
                <Select value={importWorkflowId} onChange={(event) => setImportWorkflowId(event.target.value)}>
                  <option value="">暂不关联，稍后在分镜编辑器中设置</option>
                  {workflows.map((workflow) => (
                    <option key={workflow.id} value={workflow.id}>{workflow.name}</option>
                  ))}
                </Select>
              </label>
            </div>

            {importError ? (
              <div className="rounded-xl border border-red-400/25 bg-red-500/[0.07] px-3.5 py-2.5 text-[12px] text-red-200">{importError}</div>
            ) : null}

            {preview ? (
              <div className="rounded-2xl border border-[var(--accent)]/15 bg-[var(--accent)]/[0.035] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[13px] font-semibold">{preview.title}</div>
                    <div className="mt-0.5 text-[11px] text-[var(--muted)]">
                      识别到 {preview.shots.length} 个镜头 · {preview.format === "json" ? "JSON 分镜包" : "Markdown 分镜"} · 预计 {formatDuration(storyboardTotalDuration(preview.shots))}
                    </div>
                  </div>
                  <Badge className="border-[var(--accent)]/20 bg-[var(--accent)]/[0.08] text-[var(--accent)]">识别预览</Badge>
                </div>
                {preview.characterNames.length || preview.whiteModelNames.length || preview.snapshotCounts ? (
                  <div className="mt-2.5 flex flex-wrap gap-1.5 text-[10.5px]">
                    {preview.characterNames.length ? <span className="rounded-md bg-white/[0.05] px-2 py-1 text-[var(--muted)]">人物：{preview.characterNames.join("、")}</span> : null}
                    {preview.whiteModelNames.length ? <span className="rounded-md bg-white/[0.05] px-2 py-1 text-[var(--muted)]">白模：{preview.whiteModelNames.join("、")}</span> : null}
                    {preview.snapshotCounts ? <span className="rounded-md bg-violet-400/[0.08] px-2 py-1 text-violet-200">JSON 携带快照：{preview.snapshotCounts.characters} 人物 / {preview.snapshotCounts.whiteModels} 白模</span> : null}
                  </div>
                ) : null}
                {preview.warnings.map((warning, index) => (
                  <div key={index} className="mt-2 rounded-lg border border-amber-400/15 bg-amber-400/[0.055] px-2.5 py-1.5 text-[11px] leading-5 text-amber-100/90">
                    {warning}
                  </div>
                ))}
                <div className="mt-3 max-h-44 space-y-1.5 overflow-y-auto pr-1">
                  {preview.shots.slice(0, 6).map((shot, index) => (
                    <div key={shot.id || index} className="flex items-start gap-2 rounded-lg border border-white/[0.055] bg-black/20 px-2.5 py-2 text-[11px]">
                      <span className="w-10 shrink-0 font-mono text-[var(--accent)]">{shot.shotNumber || String(index + 1).padStart(2, "0")}</span>
                      <span className="min-w-0 flex-1 truncate text-[var(--muted)]">
                        {[shot.shotSize, shot.cameraMove, shot.durationSeconds ? `${shot.durationSeconds}s` : ""].filter(Boolean).join(" · ")}
                        {" — "}
                        {shot.description || shot.title || "（无画面描述）"}
                      </span>
                    </div>
                  ))}
                  {preview.shots.length > 6 ? <div className="text-center text-[10.5px] text-[var(--subtle)]">还有 {preview.shots.length - 6} 个镜头…</div> : null}
                </div>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-white/[0.07] pt-4">
              <Button variant="ghost" onClick={() => setImportOpen(false)} disabled={importing}>取消</Button>
              <Button variant="secondary" onClick={runPreview} disabled={parsing || importing || !importContent.trim()}>
                {parsing ? <LoaderCircle className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
                识别预览
              </Button>
              <Button onClick={runImport} disabled={importing || !importContent.trim()}>
                {importing ? <LoaderCircle className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
                创建分镜表
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
