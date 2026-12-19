"use client";

import { useCallback, useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import {
  AlertTriangle,
  Cable,
  CheckCircle2,
  ClipboardPaste,
  Clock3,
  FileJson,
  Film,
  Image as ImageIcon,
  Layers3,
  LoaderCircle,
  Music2,
  Package,
  ShieldCheck,
  Sparkles,
  Upload,
  Workflow,
  X
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Badge, Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { cn, formatBytes } from "@/lib/utils";
import {
  MAX_WORKFLOW_SHARE_FILE_BYTES,
  parseWorkflowShareJson,
  type WorkflowSharePreview,
  type WorkflowShareParseResult
} from "@/lib/workflow-sharing";

export type ImportWorkflowDialogProps = {
  /**
   * Controlled open state. When omitted, `defaultOpen` seeds an uncontrolled
   * dialog (still notifying `onOpenChange`), which is handy in isolation.
   */
  open?: boolean;
  onOpenChange: (open: boolean) => void;
  teams?: { id: string; name: string }[];
  onImported: (workflow: { id: string; name: string }) => void;
  defaultOpen?: boolean;
};

type ParsedShare = Extract<WorkflowShareParseResult, { ok: true }>;
type InputMode = "file" | "paste";

type DialogError = {
  title: string;
  details: string[];
};

const MAX_FILE_LABEL = "8 MB";
const ASSET_KIND_LABELS: Record<string, string> = {
  image: "图片",
  video: "视频",
  audio: "音频",
  other: "其他"
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function flattenDetails(value: unknown): string[] {
  if (value === null || value === undefined) return [];
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap((item) => flattenDetails(item));
  if (isRecord(value)) {
    return Object.entries(value).flatMap(([key, child]) => {
      if (key === "formErrors" || key === "fieldErrors" || key === "_errors") {
        return flattenDetails(child);
      }
      if (Array.isArray(child)) {
        return child.flatMap((item) => {
          const text = flattenDetails(item).join("；");
          return text ? [`${key}：${text}`] : [];
        });
      }
      if (typeof child === "string") return [`${key}：${child}`];
      return flattenDetails(child);
    });
  }
  return [String(value)];
}

function formatExportedAt(value: string | undefined) {
  if (!value) return "未提供";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(date);
}

function assetKindLabel(kind: string) {
  return ASSET_KIND_LABELS[kind] ?? (kind || "其他");
}

function AssetKindIcon({ kind }: { kind: string }) {
  if (kind === "image") return <ImageIcon className="size-3.5" />;
  if (kind === "video") return <Film className="size-3.5" />;
  if (kind === "audio") return <Music2 className="size-3.5" />;
  return <Package className="size-3.5" />;
}

function PreviewStat({
  icon,
  label,
  value,
  title,
  testId
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  title?: string;
  testId?: string;
}) {
  return (
    <div className="rounded-xl border border-white/[0.06] bg-black/15 px-3 py-2.5" title={title}>
      <div className="flex items-center gap-1.5 text-[9px] font-medium uppercase tracking-[0.1em] text-[var(--subtle)]">
        {icon}
        {label}
      </div>
      <div className="mt-1.5 truncate text-[13px] font-semibold text-[var(--text)]" data-testid={testId}>
        {value}
      </div>
    </div>
  );
}

function AssetPreview({ preview }: { preview: WorkflowSharePreview }) {
  const total = preview.assetReferences.length;
  const listed = preview.assetManifest.length;
  const missingMetadata = Math.max(0, total - listed);

  return (
    <section
      className="rounded-2xl border border-white/[0.07] bg-white/[0.018] p-3.5"
      data-testid="import-assets"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--muted-strong)]">
          <Package className="size-3.5 text-[var(--subtle)]" />
          引用素材
          <span className="rounded-full border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 text-[10px] text-[var(--muted)]">
            {total}
          </span>
        </div>
        {total > 0 ? (
          <span className="text-[10px] text-[var(--subtle)]">
            清单 {listed} 项{missingMetadata > 0 ? ` · 缺少元数据 ${missingMetadata} 项` : ""}
          </span>
        ) : null}
      </div>

      {total === 0 ? (
        <p className="mt-2 text-[11px] leading-5 text-[var(--subtle)]">此工作流未引用资产库素材。</p>
      ) : (
        <>
          {listed > 0 ? (
            <ul className="mt-2.5 space-y-1.5">
              {preview.assetManifest.map((asset) => (
                <li
                  key={asset.id}
                  className="flex items-center gap-2 rounded-lg border border-white/[0.055] bg-black/15 px-2.5 py-2"
                  data-testid={`import-asset-${asset.id}`}
                >
                  <span className="grid size-6 shrink-0 place-items-center rounded-md bg-white/[0.05] text-[var(--muted)]">
                    <AssetKindIcon kind={asset.kind} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[11px] font-medium text-[var(--muted-strong)]">{asset.name}</span>
                    <span className="mt-0.5 block truncate font-mono text-[9px] text-[var(--subtle)]">{asset.id}</span>
                  </span>
                  <span className="shrink-0 rounded-md border border-white/[0.07] bg-white/[0.03] px-1.5 py-0.5 text-[9px] text-[var(--muted)]">
                    {assetKindLabel(asset.kind)}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {missingMetadata > 0 ? (
            <p className="mt-2 text-[10px] leading-4 text-[var(--subtle)]">
              另有 {missingMetadata} 个引用素材未包含清单元数据，导入时会按素材 ID 检查在当前账号下是否可用。
            </p>
          ) : null}
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-300/15 bg-amber-300/[0.045] px-3 py-2.5 text-[10px] leading-4 text-amber-100/75">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-300/80" />
            <span>
              分享文件只包含素材元数据，不包含媒体文件、存储路径或下载地址。导入后若素材缺失或当前账号无权访问，需要在对应节点中重新选择素材。
            </span>
          </div>
        </>
      )}
    </section>
  );
}

/**
 * Import a workflow from a `.novaflow.json` / legacy Studio export file, a
 * drag-and-drop target, or pasted JSON text. Importing always creates a new
 * workflow; the dialog parses locally first and only POSTs after confirmation.
 */
export function ImportWorkflowDialog({
  open,
  onOpenChange,
  teams = [],
  onImported,
  defaultOpen = false
}: ImportWorkflowDialogProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(Boolean(defaultOpen));
  const isOpen = open ?? uncontrolledOpen;

  const [mode, setMode] = useState<InputMode>("file");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [pasteText, setPasteText] = useState("");
  const [parsed, setParsed] = useState<ParsedShare | null>(null);
  const [payloadDocument, setPayloadDocument] = useState<unknown>(null);
  const [nameOverride, setNameOverride] = useState("");
  const [teamId, setTeamId] = useState("");
  const [error, setError] = useState<DialogError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [readingFile, setReadingFile] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const readSeqRef = useRef(0);

  const resetState = useCallback(() => {
    readSeqRef.current += 1;
    setMode("file");
    setSelectedFile(null);
    setPasteText("");
    setParsed(null);
    setPayloadDocument(null);
    setNameOverride("");
    setTeamId("");
    setError(null);
    setSubmitting(false);
    setReadingFile(false);
    setDragActive(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, []);

  // A freshly opened dialog always starts clean, and closing clears any
  // in-flight file read / preview so reopening never shows stale data.
  useEffect(() => {
    resetState();
  }, [isOpen, resetState]);

  const preview = parsed?.preview ?? null;
  const trimmedName = nameOverride.trim();
  const canImport = Boolean(preview) && Boolean(trimmedName) && !submitting && !readingFile;

  function handleDialogOpenChange(next: boolean) {
    if (submitting && !next) return;
    if (open === undefined) setUncontrolledOpen(next);
    onOpenChange(next);
  }

  function applyText(text: string) {
    const bytes = new TextEncoder().encode(text).length;
    if (bytes > MAX_WORKFLOW_SHARE_FILE_BYTES) {
      setParsed(null);
      setPayloadDocument(null);
      setNameOverride("");
      setTeamId("");
      setError({
        title: "分享内容过大",
        details: [
          `内容大小为 ${formatBytes(bytes)}，超过 ${MAX_FILE_LABEL} 上限。请减少工作流中的内联文本或拆分后再导入。`
        ]
      });
      return;
    }

    const result = parseWorkflowShareJson(text);
    if (!result.ok) {
      setParsed(null);
      setPayloadDocument(null);
      setNameOverride("");
      setTeamId("");
      setError({ title: "工作流文件校验失败", details: result.errors });
      return;
    }

    // Keep the original document (not only the normalized preview) so the
    // server receives all original metadata, including legacy shape fields.
    let document: unknown = text;
    try {
      document = JSON.parse(text.replace(/^\uFEFF/, "").trim());
    } catch {
      // parseWorkflowShareJson succeeded, so the raw text remains a valid payload.
    }
    setParsed(result);
    setPayloadDocument(document);
    setNameOverride(result.preview.name);
    setTeamId("");
    setError(null);
  }

  function switchMode(next: InputMode) {
    if (next === mode || submitting) return;
    readSeqRef.current += 1;
    setReadingFile(false);
    setMode(next);
    setParsed(null);
    setPayloadDocument(null);
    setNameOverride("");
    setTeamId("");
    setError(null);
    setDragActive(false);
    setSelectedFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function handleFile(file: File) {
    if (submitting) return;
    const sequence = ++readSeqRef.current;
    setReadingFile(false);
    setParsed(null);
    setPayloadDocument(null);
    setNameOverride("");
    setTeamId("");
    setError(null);
    setDragActive(false);
    setSelectedFile(file);

    if (!file.name.toLowerCase().endsWith(".json")) {
      setError({
        title: "不支持的文件类型",
        details: ["请选择 `.json` 或 `.novaflow.json` 工作流分享文件。"]
      });
      return;
    }
    if (file.size > MAX_WORKFLOW_SHARE_FILE_BYTES) {
      setError({
        title: "文件过大",
        details: [
          `文件大小为 ${formatBytes(file.size)}，超过 ${MAX_FILE_LABEL} 上限。请导出较小的工作流后再试。`
        ]
      });
      return;
    }

    setReadingFile(true);
    try {
      const text = await file.text();
      if (sequence !== readSeqRef.current) return;
      applyText(text);
    } catch {
      if (sequence === readSeqRef.current) {
        setError({
          title: "无法读取文件",
          details: ["读取所选文件失败，请重新选择文件后再试。"]
        });
      }
    } finally {
      if (sequence === readSeqRef.current) setReadingFile(false);
    }
  }

  function handleFileInputChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Clearing the input allows picking the same file again to retry parsing.
    event.target.value = "";
    if (file) void handleFile(file);
  }

  function handlePasteParse() {
    if (submitting || readingFile) return;
    readSeqRef.current += 1;
    setReadingFile(false);
    applyText(pasteText);
  }

  function handlePasteChange(value: string) {
    setPasteText(value);
    if (parsed || error) {
      readSeqRef.current += 1;
      setParsed(null);
      setPayloadDocument(null);
      setNameOverride("");
      setTeamId("");
      setError(null);
    }
  }

  function handleDragEnter(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (!submitting && !readingFile) setDragActive(true);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (!submitting && !readingFile) {
      event.dataTransfer.dropEffect = "copy";
      setDragActive(true);
    }
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    setDragActive(false);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    setDragActive(false);
    if (submitting || readingFile) return;
    const file = event.dataTransfer.files?.[0];
    if (file) void handleFile(file);
  }

  function handleDropzoneKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (submitting || readingFile) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      fileInputRef.current?.click();
    }
  }

  function clearSelectedFile() {
    if (submitting) return;
    readSeqRef.current += 1;
    setSelectedFile(null);
    setParsed(null);
    setPayloadDocument(null);
    setNameOverride("");
    setTeamId("");
    setError(null);
    setReadingFile(false);
    setDragActive(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function submitImport() {
    if (submitting || readingFile || !preview) return;
    const name = nameOverride.trim();
    if (!name) {
      setError({ title: "无法导入", details: ["name：导入名称不能为空。"] });
      return;
    }
    if (name.length > 100) {
      setError({
        title: "无法导入",
        details: [`name：导入名称不能超过 100 个字符（当前 ${name.length} 个字符）。`]
      });
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch("/api/workflows/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          payload: payloadDocument,
          name,
          teamId: teamId || null
        })
      });

      let data: unknown = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }
      const record = isRecord(data) ? data : {};

      if (!response.ok) {
        const title =
          typeof record.error === "string" && record.error.trim()
            ? record.error
            : "导入工作流失败";
        setError({ title, details: flattenDetails(record.details) });
        return;
      }

      const workflowRecord = isRecord(record.workflow) ? record.workflow : null;
      const id = workflowRecord && typeof workflowRecord.id === "string" ? workflowRecord.id : "";
      const importedName =
        workflowRecord && typeof workflowRecord.name === "string" ? workflowRecord.name : name;
      if (!id) {
        setError({
          title: "导入结果无效",
          details: ["服务器未返回新工作流 ID，请刷新项目列表确认导入结果。"]
        });
        return;
      }

      const warnings = Array.isArray(record.warnings)
        ? record.warnings.filter((item): item is string => typeof item === "string")
        : [];
      const warningCount = warnings.filter((item) => item.includes("素材不可用")).length;
      toast.success(
        warningCount > 0
          ? `已导入工作流「${importedName}」，${warningCount} 个引用素材不可用，请稍后在节点中重新选择`
          : `已导入工作流「${importedName}」`
      );
      onImported({ id, name: importedName });
      handleDialogOpenChange(false);
    } catch {
      setError({
        title: "导入工作流失败",
        details: ["网络请求失败，请检查网络连接或服务状态后重试。"]
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={handleDialogOpenChange}>
      <DialogContent className="max-w-[700px]" data-testid="import-dialog">
        <div className="flex items-start gap-3 pr-8">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-[var(--accent)]/15 bg-[var(--accent)]/[0.08] text-[var(--accent)]">
            <Upload className="size-5" />
          </div>
          <div>
            <DialogTitle>导入工作流</DialogTitle>
            <DialogDescription>
              从 NovaFlow 分享文件恢复一条新的工作流；素材文件不会随 JSON 一起传输。
            </DialogDescription>
          </div>
        </div>

        <div
          className="mt-5 flex rounded-xl border border-white/[0.08] bg-white/[0.025] p-1"
          role="tablist"
          aria-label="导入方式"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "file"}
            data-testid="import-file-tab"
            onClick={() => switchMode("file")}
            disabled={submitting}
            className={cn(
              "flex h-9 flex-1 items-center justify-center gap-2 rounded-lg text-xs font-medium transition",
              mode === "file"
                ? "bg-white/[0.09] text-white shadow-[inset_0_1px_0_rgba(255,255,255,.05)]"
                : "text-[var(--subtle)] hover:text-[var(--muted-strong)]",
              submitting && "cursor-not-allowed opacity-60"
            )}
          >
            <FileJson className="size-3.5" />
            选择文件
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "paste"}
            data-testid="import-paste-tab"
            onClick={() => switchMode("paste")}
            disabled={submitting}
            className={cn(
              "flex h-9 flex-1 items-center justify-center gap-2 rounded-lg text-xs font-medium transition",
              mode === "paste"
                ? "bg-white/[0.09] text-white shadow-[inset_0_1px_0_rgba(255,255,255,.05)]"
                : "text-[var(--subtle)] hover:text-[var(--muted-strong)]",
              submitting && "cursor-not-allowed opacity-60"
            )}
          >
            <ClipboardPaste className="size-3.5" />
            粘贴 JSON
          </button>
        </div>

        {mode === "file" ? (
          <div className="mt-4">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.novaflow.json,application/json"
              className="sr-only"
              data-testid="import-file-input"
              disabled={submitting || readingFile}
              onChange={handleFileInputChange}
            />
            <div
              role="button"
              tabIndex={submitting || readingFile ? -1 : 0}
              aria-label="选择或拖入工作流 JSON 文件"
              aria-disabled={submitting || readingFile}
              data-testid="import-dropzone"
              onClick={() => {
                if (!submitting && !readingFile) fileInputRef.current?.click();
              }}
              onKeyDown={handleDropzoneKeyDown}
              onDragEnter={handleDragEnter}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={cn(
                "flex min-h-[136px] cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed px-5 py-6 text-center transition",
                dragActive
                  ? "border-[var(--accent)]/70 bg-[var(--accent)]/[0.07]"
                  : "border-white/[0.14] bg-white/[0.018] hover:border-white/[0.24] hover:bg-white/[0.03]",
                (submitting || readingFile) && "cursor-not-allowed opacity-60"
              )}
            >
              <span
                className={cn(
                  "grid size-10 place-items-center rounded-xl border transition",
                  dragActive
                    ? "border-[var(--accent)]/30 bg-[var(--accent)]/15 text-[var(--accent)]"
                    : "border-white/[0.08] bg-white/[0.035] text-[var(--muted)]"
                )}
              >
                {readingFile ? (
                  <LoaderCircle className="size-5 animate-spin" />
                ) : (
                  <Upload className="size-5" />
                )}
              </span>
              <span className="mt-2.5 text-xs font-medium text-[var(--muted-strong)]">
                {readingFile
                  ? "正在读取文件…"
                  : selectedFile
                    ? "点击或拖入其他文件以替换"
                    : "点击选择或拖拽工作流文件到此处"}
              </span>
              <span className="mt-1 text-[10px] text-[var(--subtle)]">
                .json / .novaflow.json · 最大 {MAX_FILE_LABEL}
              </span>
            </div>
            {selectedFile ? (
              <div
                className="mt-2 flex items-center gap-2 rounded-xl border border-white/[0.06] bg-white/[0.018] px-3 py-2"
                data-testid="import-selected-file"
              >
                <FileJson className="size-3.5 shrink-0 text-[var(--accent)]" />
                <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-[var(--muted-strong)]">
                  {selectedFile.name}
                </span>
                <span className="shrink-0 text-[10px] text-[var(--subtle)]">{formatBytes(selectedFile.size)}</span>
                <button
                  type="button"
                  onClick={clearSelectedFile}
                  disabled={submitting}
                  aria-label="移除所选文件"
                  data-testid="import-file-clear"
                  className="grid size-6 shrink-0 place-items-center rounded-md text-[var(--subtle)] transition hover:bg-white/[0.06] hover:text-white disabled:opacity-50"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="mt-4 space-y-2.5">
            <Textarea
              value={pasteText}
              onChange={(event) => handlePasteChange(event.target.value)}
              onKeyDown={(event) => {
                if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                  event.preventDefault();
                  handlePasteParse();
                }
              }}
              placeholder={'粘贴工作流分享 JSON，例如：\n{\n  "format": "novaflow.workflow",\n  "formatVersion": 1,\n  ...\n}'}
              className="min-h-[190px] resize-y font-mono text-[11px] leading-5"
              spellCheck={false}
              disabled={submitting}
              aria-label="工作流分享 JSON"
              data-testid="import-json-textarea"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10px] text-[var(--subtle)]">
                粘贴完整 JSON 后点击解析；最大 {MAX_FILE_LABEL}。Ctrl / ⌘ + Enter 也可解析。
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handlePasteParse}
                disabled={submitting || readingFile}
                data-testid="import-parse-button"
              >
                <Sparkles className="size-3.5" />
                解析并预览
              </Button>
            </div>
          </div>
        )}

        {error ? (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-red-400/20 bg-red-500/[0.07] px-3.5 py-3"
            data-testid="import-errors"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-red-300" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-red-200" data-testid="import-error-title">
                  {error.title}
                </div>
                {error.details.length > 0 ? (
                  <ul className="mt-1.5 space-y-1 text-[11px] leading-5 text-red-100/75">
                    {error.details.map((detail, index) => (
                      <li key={`${index}-${detail}`} className="flex gap-1.5 break-words">
                        <span className="shrink-0 text-red-300/70">•</span>
                        <span>{detail}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}

        {preview ? (
          <div className="mt-5 space-y-4" data-testid="import-preview">
            <div className="rounded-2xl border border-[var(--accent)]/20 bg-[var(--accent)]/[0.035] p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-[var(--accent)]/12 text-[var(--accent)]">
                    <CheckCircle2 className="size-3.5" />
                  </span>
                  <div>
                    <div className="text-xs font-semibold text-[var(--muted-strong)]">已成功解析，可以导入</div>
                    <div className="mt-0.5 text-[10px] leading-4 text-[var(--subtle)]">
                      导入会创建一个全新的工作流，不会覆盖已有项目或修改原工作流。
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {preview.legacy ? (
                    <span data-testid="import-legacy-badge">
                      <Badge className="border-amber-300/25 bg-amber-300/[0.08] text-amber-200">
                        旧版格式
                      </Badge>
                    </span>
                  ) : (
                    <span data-testid="import-format-badge">
                      <Badge className="border-[var(--accent)]/25 bg-[var(--accent)]/[0.07] text-[var(--accent)]">
                        novaflow.workflow v1
                      </Badge>
                    </span>
                  )}
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <PreviewStat
                  icon={<Layers3 className="size-3" />}
                  label="节点"
                  value={String(preview.nodeCount)}
                  testId="import-preview-node-count"
                />
                <PreviewStat
                  icon={<Cable className="size-3" />}
                  label="连接"
                  value={String(preview.edgeCount)}
                  testId="import-preview-edge-count"
                />
                <PreviewStat
                  icon={<Workflow className="size-3" />}
                  label="原版本"
                  value={`v${preview.version}`}
                  testId="import-preview-version"
                />
                <PreviewStat
                  icon={<Clock3 className="size-3" />}
                  label="导出时间"
                  value={formatExportedAt(preview.exportedAt)}
                  title={preview.exportedAt}
                  testId="import-preview-exported-at"
                />
              </div>

              {preview.legacy ? (
                <p className="mt-3 text-[10px] leading-4 text-amber-100/70">
                  这是旧版 Studio 导出的工作流（没有 format 字段），已按兼容模式解析；旧版文件不包含导出时间和素材清单。
                </p>
              ) : null}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="工作流名称" hint={`${nameOverride.trim().length}/100 · 可修改`}>
                <Input
                  value={nameOverride}
                  onChange={(event) => setNameOverride(event.target.value)}
                  maxLength={100}
                  disabled={submitting}
                  placeholder="导入后的工作流名称"
                  aria-invalid={!nameOverride.trim()}
                  data-testid="import-name-input"
                />
                {!nameOverride.trim() ? (
                  <span className="block text-[10px] text-red-300">名称不能为空。</span>
                ) : null}
              </Field>
              <Field
                label="导入到团队"
                hint={teams.length > 0 ? `${teams.length} 个可选团队` : "未加入团队"}
              >
                <Select
                  value={teamId}
                  onChange={(event) => setTeamId(event.target.value)}
                  disabled={submitting}
                  data-testid="import-team-select"
                >
                  <option value="">个人工作流（不加入团队）</option>
                  {teams.map((team) => (
                    <option key={team.id} value={team.id}>
                      {team.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>

            <div className="rounded-xl border border-white/[0.06] bg-white/[0.018] px-3.5 py-3">
              <div className="text-[9px] font-semibold uppercase tracking-[0.1em] text-[var(--subtle)]">
                描述
              </div>
              {preview.description ? (
                <p
                  className="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-[var(--muted-strong)]"
                  data-testid="import-preview-description"
                >
                  {preview.description}
                </p>
              ) : (
                <p className="mt-1 text-xs text-[var(--subtle)]">无描述</p>
              )}
            </div>

            <AssetPreview preview={preview} />

            {preview.warnings.length > 0 ? (
              <div
                className="rounded-xl border border-amber-300/15 bg-amber-300/[0.04] px-3.5 py-3"
                data-testid="import-preview-warnings"
              >
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-100/90">
                  <ShieldCheck className="size-3.5 text-amber-300/80" />
                  解析提示
                </div>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[10px] leading-4 text-amber-100/75">
                  {preview.warnings.map((warning, index) => (
                    <li key={`${index}-${warning}`}>{warning}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="mt-6 flex flex-col-reverse gap-3 border-t border-white/[0.065] pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[10px] leading-4 text-[var(--subtle)]">
            {preview
              ? "确认后将创建一条新工作流并打开它；原项目保持不变。"
              : "先选择文件或粘贴 JSON 并成功解析，才能导入。"}
          </p>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => handleDialogOpenChange(false)}
              disabled={submitting}
              data-testid="import-cancel"
            >
              取消
            </Button>
            <Button
              type="button"
              onClick={() => void submitImport()}
              disabled={!canImport}
              aria-busy={submitting}
              data-testid="import-submit"
            >
              {submitting ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : (
                <Upload className="size-4" />
              )}
              {submitting ? "正在导入..." : "导入为新工作流"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
