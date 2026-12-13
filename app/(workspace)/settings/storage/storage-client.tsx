"use client";

import { useState } from "react";
import { FolderOpen, HardDrive, LoaderCircle, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/primitives";

type Settings = {
  mediaRoot: string;
  workflowDir: string;
  generatedDir: string;
  uploadDir: string;
  thumbnailDir: string;
};

export function StorageSettingsClient({ initial }: { initial: Settings }) {
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      const response = await fetch("/api/settings/storage", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mediaRoot: form.mediaRoot,
          workflowDir: form.workflowDir,
          generatedDir: form.generatedDir
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "保存失败");
      setForm(data.settings);
      toast.success("存储位置已更新");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-4xl px-5 pb-24 pt-7 sm:px-8 lg:pb-12 lg:pt-9">
      <header className="mb-8">
        <div className="mb-2 text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--accent)]">Storage</div>
        <h1 className="text-3xl font-semibold tracking-[-0.045em]">存储设置</h1>
        <p className="mt-1.5 text-sm text-[var(--muted)]">自定义工作流快照、生成视频和媒体根目录。线上部署时请确保 Web 与 Worker 容器挂载相同路径。</p>
      </header>

      <section className="panel rounded-2xl p-5 sm:p-6">
        <div className="mb-5 flex items-center gap-3">
          <div className="grid size-10 place-items-center rounded-xl bg-[var(--accent)]/[0.08] text-[var(--accent)]"><HardDrive className="size-5" /></div>
          <div>
            <h2 className="text-sm font-semibold">目录位置</h2>
            <p className="mt-0.5 text-[11px] text-[var(--subtle)]">支持绝对路径。相对路径会基于媒体根目录解析。</p>
          </div>
        </div>

        <div className="space-y-4">
          <Field label="媒体根目录" hint="上传、缩略图与默认生成目录的父目录">
            <Input value={form.mediaRoot} onChange={(event) => setForm({ ...form, mediaRoot: event.target.value })} placeholder="D:\\NovaFlow\\media" className="font-mono text-[11px]" />
          </Field>
          <Field label="工作流文件目录" hint="自动保存 JSON 快照">
            <Input value={form.workflowDir} onChange={(event) => setForm({ ...form, workflowDir: event.target.value })} placeholder="D:\\NovaFlow\\workflows" className="font-mono text-[11px]" />
          </Field>
          <Field label="生成视频目录" hint="新生成的视频、图片与抽帧">
            <Input value={form.generatedDir} onChange={(event) => setForm({ ...form, generatedDir: event.target.value })} placeholder="D:\\NovaFlow\\renders" className="font-mono text-[11px]" />
          </Field>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-white/[0.06] bg-white/[0.018] p-3">
            <div className="flex items-center gap-1.5 text-[10px] text-[var(--subtle)]"><FolderOpen className="size-3" /> 上传目录</div>
            <div className="mt-1 break-all font-mono text-[10px] text-[var(--muted)]">{form.uploadDir}</div>
          </div>
          <div className="rounded-xl border border-white/[0.06] bg-white/[0.018] p-3">
            <div className="flex items-center gap-1.5 text-[10px] text-[var(--subtle)]"><FolderOpen className="size-3" /> 缩略图目录</div>
            <div className="mt-1 break-all font-mono text-[10px] text-[var(--muted)]">{form.thumbnailDir}</div>
          </div>
        </div>

        <div className="mt-6 flex justify-end">
          <Button onClick={() => void save()} disabled={saving}>
            {saving ? <LoaderCircle className="size-3.5 animate-spin" /> : <Save className="size-3.5" />}
            保存设置
          </Button>
        </div>
      </section>
    </div>
  );
}