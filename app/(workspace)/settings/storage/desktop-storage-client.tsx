"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CheckCircle2,
  FolderOpen,
  HardDrive,
  Images,
  LoaderCircle,
  MoveRight,
  Save,
  ShieldCheck,
  TriangleAlert,
  Workflow
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/primitives";

type DesktopStorageOverview = {
  assetRoot: string;
  workflowDir: string;
  generatedDir: string;
  generatedUsesDefaultSubdir: boolean;
  stats: {
    assetCount: number;
    assetBytes: number;
    workflowCount: number;
    workflowSnapshotCount: number;
    activeRuns: number;
  };
};

type MigrationSummary = {
  from: { assetRoot: string; generatedDir: string; workflowDir: string };
  to: { assetRoot: string; generatedDir: string; workflowDir: string };
  filesMoved: number;
  bytesMoved: number;
  assetRecordsUpdated: number;
  workflowSnapshotsUpdated: number;
  warnings: string[];
};

type StorageField = "assetRoot" | "workflowDir";

function formatBytes(value: number) {
  const n = Math.max(0, Number(value || 0));
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function DesktopStorageSettingsClient({ initial }: { initial: DesktopStorageOverview }) {
  const router = useRouter();
  const [overview, setOverview] = useState(initial);
  const [form, setForm] = useState(() => ({ assetRoot: initial.assetRoot, workflowDir: initial.workflowDir }));
  const [picking, setPicking] = useState<StorageField | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<MigrationSummary | null>(null);

  const normalizedForm = useMemo(
    () => ({ assetRoot: form.assetRoot.trim(), workflowDir: form.workflowDir.trim() }),
    [form]
  );
  const assetChanged = normalizedForm.assetRoot !== overview.assetRoot;
  const workflowChanged = normalizedForm.workflowDir !== overview.workflowDir;
  const changed = assetChanged || workflowChanged;
  const hasRequiredPaths = Boolean(normalizedForm.assetRoot && normalizedForm.workflowDir);
  const canSubmit = changed && hasRequiredPaths && !migrating;

  async function chooseDirectory(field: StorageField) {
    const bridge = window.novaflowDesktop;
    if (!bridge?.chooseDirectory) {
      toast.error("当前环境无法打开系统文件夹选择器，请直接输入绝对路径");
      return;
    }
    setPicking(field);
    try {
      const picked = await bridge.chooseDirectory({
        title: field === "assetRoot" ? "选择资产库内容保存位置" : "选择工作流保存位置",
        buttonLabel: "选择此文件夹",
        defaultPath: form[field] || undefined
      });
      if (picked.error) toast.error(picked.error);
      else if (!picked.canceled && picked.path) {
        setForm((current) => ({ ...current, [field]: picked.path as string }));
        setResult(null);
        setError(null);
      }
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "选择文件夹失败");
    } finally {
      setPicking(null);
    }
  }

  function openConfirmation() {
    if (!changed) {
      toast.info("保存位置没有变化，无需迁移");
      return;
    }
    if (!hasRequiredPaths) {
      toast.error("请填写资产库内容保存位置和工作流保存位置");
      return;
    }
    setError(null);
    setConfirmOpen(true);
  }

  async function confirmMigration() {
    if (migrating) return;
    setMigrating(true);
    setError(null);
    try {
      const response = await fetch("/api/desktop/storage/migrate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(normalizedForm)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "迁移保存位置失败");
      setOverview(data.overview as DesktopStorageOverview);
      setForm({
        assetRoot: (data.overview as DesktopStorageOverview).assetRoot,
        workflowDir: (data.overview as DesktopStorageOverview).workflowDir
      });
      setResult(data.migration as MigrationSummary);
      setConfirmOpen(false);
      toast.success("保存位置已更新，文件迁移完成");
      router.refresh();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "迁移保存位置失败";
      setError(message);
      toast.error(message);
    } finally {
      setMigrating(false);
    }
  }

  const activeRuns = overview.stats.activeRuns;

  return (
    <div
      className="mx-auto max-w-5xl px-5 pb-24 pt-7 sm:px-8 lg:pb-12 lg:pt-9"
      data-desktop-storage-settings
    >
      <header className="mb-8">
        <div className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--accent)]">
          <HardDrive className="size-3.5" /> Local Storage
        </div>
        <h1 className="text-3xl font-semibold tracking-[-0.045em]">本地存储位置</h1>
        <p className="mt-1.5 max-w-3xl text-sm leading-6 text-[var(--muted)]">
          仅本地桌面版可用。可将资产库内容与工作流快照保存到自定义文件夹；更改位置时会迁移现有文件并更新全部记录，线上 Web 版存储设置保持不变。
        </p>
        <p className="mt-1 text-[11px] leading-5 text-[var(--subtle)]">
          仅迁移资产库文件与工作流 JSON 快照；数据库、模型配置与登录凭据仍保存在应用数据目录。
        </p>
      </header>

      <div className="mb-5 flex items-start gap-3 rounded-2xl border border-[var(--accent)]/[0.18] bg-[var(--accent)]/[0.045] p-4">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-[var(--accent)]" />
        <div className="text-[11px] leading-5 text-[var(--muted-strong)]">
          迁移会先复制并校验每个文件，全部成功后才切换保存位置并清理旧文件；如果复制或写入失败，新位置会回滚，原文件保持不动。
          <span className="mt-0.5 block text-[var(--subtle)]">
            目标文件夹必须为空或尚未创建。迁移前请等待运行中的任务结束，迁移期间不要关闭应用。
          </span>
        </div>
      </div>

      {activeRuns > 0 ? (
        <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] px-4 py-3 text-[11px] leading-5 text-amber-200">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          当前有 {activeRuns} 个正在运行或排队的任务，需要等任务结束后才能迁移保存位置。
        </div>
      ) : null}

      <section className="panel rounded-2xl p-5 sm:p-6" aria-label="本地存储位置设置">
        <div className="mb-5 flex items-center gap-3">
          <div className="grid size-10 place-items-center rounded-xl bg-[var(--accent)]/[0.08] text-[var(--accent)]">
            <FolderOpen className="size-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold">保存位置</h2>
            <p className="mt-0.5 text-[11px] text-[var(--subtle)]">选择两个独立的文件夹；支持绝对路径，也可以直接编辑路径。</p>
          </div>
        </div>

        <div className="space-y-5">
          <div className="rounded-2xl border border-white/[0.07] bg-white/[0.018] p-4 sm:p-5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#7dd3fc]/[0.08] text-[#7dd3fc]">
                  <Images className="size-4.5" />
                </div>
                <div>
                  <label htmlFor="desktop-asset-root" className="text-[13px] font-semibold text-[var(--text)]">
                    资产库内容保存位置
                  </label>
                  <p className="mt-1 text-[11px] leading-5 text-[var(--subtle)]">
                    上传文件、缩略图与生成内容（uploads / generated / thumbnails）。
                  </p>
                </div>
              </div>
              <span className="shrink-0 rounded-full border border-white/[0.06] bg-white/[0.025] px-2.5 py-1 text-[10px] text-[var(--muted)]">
                {overview.stats.assetCount} 个资产 · {formatBytes(overview.stats.assetBytes)}
              </span>
            </div>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <Input
                id="desktop-asset-root"
                aria-label="资产库内容保存位置"
                value={form.assetRoot}
                onChange={(event) => {
                  setForm((current) => ({ ...current, assetRoot: event.target.value }));
                  setResult(null);
                  setError(null);
                }}
                placeholder="D:\\NovaFlow\\assets"
                className="h-10 flex-1 font-mono text-[11px]"
                disabled={migrating}
                spellCheck={false}
              />
              <Button
                type="button"
                variant="secondary"
                className="h-10 shrink-0"
                onClick={() => void chooseDirectory("assetRoot")}
                disabled={migrating || picking !== null}
                aria-label="选择资产库内容文件夹"
              >
                {picking === "assetRoot" ? <LoaderCircle className="size-4 animate-spin" /> : <FolderOpen className="size-4" />}
                选择文件夹
              </Button>
            </div>
            {assetChanged ? (
              <p className="mt-2 flex items-center gap-1.5 font-mono text-[10px] text-[var(--accent)]">
                <MoveRight className="size-3 shrink-0" />
                {overview.assetRoot} → {normalizedForm.assetRoot || "（未填写）"}
              </p>
            ) : null}
            {!overview.generatedUsesDefaultSubdir ? (
              <p className="mt-2 flex items-start gap-1.5 text-[10px] leading-4 text-amber-200/80">
                <TriangleAlert className="mt-0.5 size-3 shrink-0" />
                当前生成内容目录位于资产库根目录之外：<span className="break-all font-mono">{overview.generatedDir}</span>。更改资产库位置时，生成内容会一并迁入新位置的 generated 子目录。
              </p>
            ) : null}
          </div>

          <div className="rounded-2xl border border-white/[0.07] bg-white/[0.018] p-4 sm:p-5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-[var(--accent)]/[0.08] text-[var(--accent)]">
                  <Workflow className="size-4.5" />
                </div>
                <div>
                  <label htmlFor="desktop-workflow-dir" className="text-[13px] font-semibold text-[var(--text)]">
                    工作流保存位置
                  </label>
                  <p className="mt-1 text-[11px] leading-5 text-[var(--subtle)]">
                    自动保存与导出的工作流 JSON 快照。
                  </p>
                </div>
              </div>
              <span className="shrink-0 rounded-full border border-white/[0.06] bg-white/[0.025] px-2.5 py-1 text-[10px] text-[var(--muted)]">
                {overview.stats.workflowCount} 个工作流 · {overview.stats.workflowSnapshotCount} 个快照
              </span>
            </div>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <Input
                id="desktop-workflow-dir"
                aria-label="工作流保存位置"
                value={form.workflowDir}
                onChange={(event) => {
                  setForm((current) => ({ ...current, workflowDir: event.target.value }));
                  setResult(null);
                  setError(null);
                }}
                placeholder="D:\\NovaFlow\\workflows"
                className="h-10 flex-1 font-mono text-[11px]"
                disabled={migrating}
                spellCheck={false}
              />
              <Button
                type="button"
                variant="secondary"
                className="h-10 shrink-0"
                onClick={() => void chooseDirectory("workflowDir")}
                disabled={migrating || picking !== null}
                aria-label="选择工作流文件夹"
              >
                {picking === "workflowDir" ? <LoaderCircle className="size-4 animate-spin" /> : <FolderOpen className="size-4" />}
                选择文件夹
              </Button>
            </div>
            {workflowChanged ? (
              <p className="mt-2 flex items-center gap-1.5 font-mono text-[10px] text-[var(--accent)]">
                <MoveRight className="size-3 shrink-0" />
                {overview.workflowDir} → {normalizedForm.workflowDir || "（未填写）"}
              </p>
            ) : null}
          </div>
        </div>

        <div className="mt-6 flex flex-col gap-3 border-t border-white/[0.06] pt-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[11px] leading-5 text-[var(--subtle)]">
            {changed
              ? "保存前会先确认迁移范围；不会改动线上 Web 端设置。"
              : "修改上方路径后即可迁移并保存。"}
          </p>
          <Button type="button" onClick={openConfirmation} disabled={!canSubmit} data-testid="desktop-storage-save">
            <Save className="size-3.5" />
            迁移并保存
          </Button>
        </div>
      </section>

      {result ? (
        <section className="mt-5 rounded-2xl border border-[var(--success)]/20 bg-[var(--success)]/[0.055] p-4 sm:p-5" aria-live="polite">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-[var(--success)]" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold">文件迁移完成</h2>
              <p className="mt-1 text-[11px] leading-5 text-[var(--muted-strong)]">
                已迁移 {result.filesMoved} 个文件（{formatBytes(result.bytesMoved)}），更新 {result.assetRecordsUpdated} 条资产记录与 {result.workflowSnapshotsUpdated} 个工作流快照路径。
              </p>
              <div className="mt-2 flex flex-col gap-1 font-mono text-[10px] text-[var(--subtle)]">
                <span className="break-all">资产库：{result.to.assetRoot}</span>
                <span className="break-all">工作流：{result.to.workflowDir}</span>
              </div>
              {result.warnings.length ? (
                <div className="mt-2 rounded-lg border border-amber-400/20 bg-amber-400/[0.05] px-3 py-2 text-[10px] leading-4 text-amber-200">
                  {result.warnings.map((warning) => (
                    <p key={warning} className="break-all">{warning}</p>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}

      <Dialog
        open={confirmOpen}
        onOpenChange={(open) => {
          if (migrating) return;
          setConfirmOpen(open);
          if (!open) setError(null);
        }}
      >
        <DialogContent className="max-w-[540px]" data-testid="desktop-storage-confirm">
          <DialogTitle>迁移并保存新位置？</DialogTitle>
          <DialogDescription>
            现有文件会复制到新位置并逐个校验；全部成功后才切换保存位置并清理旧文件。如果失败，新位置会回滚，原文件不受影响。
          </DialogDescription>

          <div className="mt-5 space-y-3">
            {assetChanged ? (
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
                <div className="text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--subtle)]">资产库内容</div>
                <div className="mt-2 flex flex-col gap-1 font-mono text-[10px] leading-4">
                  <span className="break-all text-[var(--muted)]">{overview.assetRoot}</span>
                  <span className="flex items-center gap-1 text-[var(--accent)]"><ArrowRight className="size-3 shrink-0" /> 迁移至</span>
                  <span className="break-all text-[var(--text)]">{normalizedForm.assetRoot}</span>
                </div>
              </div>
            ) : null}
            {workflowChanged ? (
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
                <div className="text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--subtle)]">工作流快照</div>
                <div className="mt-2 flex flex-col gap-1 font-mono text-[10px] leading-4">
                  <span className="break-all text-[var(--muted)]">{overview.workflowDir}</span>
                  <span className="flex items-center gap-1 text-[var(--accent)]"><ArrowRight className="size-3 shrink-0" /> 迁移至</span>
                  <span className="break-all text-[var(--text)]">{normalizedForm.workflowDir}</span>
                </div>
              </div>
            ) : null}
            <div className="flex items-start gap-2 rounded-xl border border-amber-400/20 bg-amber-400/[0.055] px-3 py-2.5 text-[10px] leading-5 text-amber-200">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
              <span>
                将迁移 {overview.stats.assetCount} 个资产记录（{formatBytes(overview.stats.assetBytes)}）和 {overview.stats.workflowCount} 个工作流。迁移期间请不要运行新任务、上传文件或关闭应用。
              </span>
            </div>
            {activeRuns > 0 ? (
              <p className="text-[10px] text-red-300">当前有 {activeRuns} 个运行中或排队任务，需等待结束后才能迁移。</p>
            ) : null}
            {error ? (
              <p className="rounded-xl border border-red-400/20 bg-red-500/[0.07] px-3 py-2 text-[11px] leading-5 text-red-200" role="alert">
                {error}
              </p>
            ) : null}
          </div>

          <div className="mt-6 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setConfirmOpen(false)} disabled={migrating}>
              取消
            </Button>
            <Button type="button" onClick={() => void confirmMigration()} disabled={migrating} data-testid="desktop-storage-confirm-button">
              {migrating ? <LoaderCircle className="size-3.5 animate-spin" /> : <Save className="size-3.5" />}
              {migrating ? "正在迁移，请勿关闭应用…" : "确认迁移并保存"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
