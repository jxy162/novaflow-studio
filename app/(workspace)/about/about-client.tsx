"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Download, Github, LoaderCircle, RefreshCw, Rocket, ShieldCheck, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { NovaFlowUpdateState } from "@/types/novaflow-updater";

function bytes(value: number | undefined) {
  const n = Number(value || 0);
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function AboutClient({ desktopMode, packageVersion }: { desktopMode: boolean; packageVersion: string }) {
  const [version, setVersion] = useState(packageVersion);
  const [packaged, setPackaged] = useState(false);
  const [platform, setPlatform] = useState("");
  const [state, setState] = useState<NovaFlowUpdateState>({ status: "idle" });
  const [busy, setBusy] = useState(false);
  const [hasBridge, setHasBridge] = useState(false);

  useEffect(() => {
    const bridge = window.novaflowUpdater;
    setHasBridge(Boolean(bridge));
    if (!bridge) return;
    void bridge.getVersion().then((info) => {
      setVersion(info.version);
      setPackaged(info.packaged);
      setPlatform(info.platform);
    });
    void bridge.getState().then(setState).catch(() => undefined);
    bridge.onStatus(setState);
    return () => bridge.offStatus();
  }, []);

  async function check() {
    const bridge = window.novaflowUpdater;
    if (!bridge) return;
    setBusy(true);
    try {
      const next = await bridge.check();
      setState(next);
      if (next.status === "not-available") toast.success("当前已是最新版本");
      if (next.status === "error") toast.error(next.message || "检查更新失败");
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    const bridge = window.novaflowUpdater;
    if (!bridge) return;
    setBusy(true);
    try {
      setState(await bridge.download());
    } finally {
      setBusy(false);
    }
  }

  async function install() {
    const bridge = window.novaflowUpdater;
    if (!bridge) return;
    await bridge.install();
  }

  const platformLabel = packaged
    ? platform === "darwin"
      ? " · macOS 安装版"
      : platform === "win32"
        ? " · Windows 安装版"
        : " · 桌面安装版"
    : desktopMode
      ? " · 开发模式"
      : " · 网页版";

  const statusText =
    state.status === "checking"
      ? "正在检查 GitHub Release…"
      : state.status === "available"
        ? `发现新版本 v${state.version}`
        : state.status === "downloading"
          ? `正在下载更新 ${Math.round(state.percent || 0)}%`
          : state.status === "downloaded"
            ? `v${state.version} 已下载，重启后安装`
            : state.status === "not-available"
              ? "当前已是最新版本"
              : state.status === "error"
                ? state.message || "更新失败"
                : state.status === "unsupported"
                  ? state.message ||
                    (platform === "darwin"
                      ? "macOS 版本暂不支持应用内自动更新，请从 GitHub Releases 下载最新 DMG。"
                      : "当前平台暂不支持应用内自动更新，请从 GitHub Releases 下载最新版本。")
                  : state.status === "dev"
                    ? "开发模式下不执行自动更新"
                    : "等待检查更新";

  return (
    <div className="mx-auto max-w-4xl px-5 pb-24 pt-7 sm:px-8 lg:pb-12 lg:pt-9">
      <header className="mb-8">
        <div className="mb-2 text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--accent)]">About</div>
        <h1 className="text-3xl font-semibold tracking-[-0.045em]">关于与更新</h1>
        <p className="mt-1.5 text-sm text-[var(--muted)]">NovaFlow Studio 桌面版通过 GitHub Releases 检查和安装更新。</p>
      </header>

      <section className="panel rounded-2xl p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="grid size-12 place-items-center rounded-2xl bg-[var(--accent)]/[0.09] text-[var(--accent)]"><Rocket className="size-6" /></div>
            <div>
              <h2 className="text-lg font-semibold">NovaFlow Studio</h2>
              <p className="mt-1 text-[12px] text-[var(--muted)]">当前版本 v{version}{platformLabel}</p>
            </div>
          </div>
          <a href="https://github.com/jxy162/novaflow-studio/releases" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] px-3 py-2 text-[10px] text-[var(--muted)] transition hover:border-white/[0.14] hover:text-white">
            <Github className="size-3.5" /> GitHub Releases
          </a>
        </div>

        <div className="mt-6 rounded-xl border border-white/[0.07] bg-white/[0.018] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {state.status === "error" ? <TriangleAlert className="size-4 text-red-400" /> : state.status === "downloaded" || state.status === "not-available" ? <CheckCircle2 className="size-4 text-[var(--success)]" /> : state.status === "downloading" || state.status === "checking" || busy ? <LoaderCircle className="size-4 animate-spin text-[var(--accent)]" /> : <ShieldCheck className="size-4 text-[var(--accent)]" />}
              <div>
                <div className="text-[12px] font-medium">{statusText}</div>
                <div className="mt-0.5 text-[10px] text-[var(--subtle)]">{state.status === "downloading" ? `${bytes(state.transferred)} / ${bytes(state.total)}` : state.status === "unsupported" ? "请前往 GitHub Releases 手动下载安装" : "更新包会在应用退出时自动安装"}</div>
              </div>
            </div>
            <div className="flex gap-2">
              {state.status === "available" ? <Button size="sm" variant="secondary" onClick={() => void download()} disabled={busy}><Download className="size-3.5" /> 下载更新</Button> : null}
              {state.status === "downloaded" ? <Button size="sm" onClick={() => void install()}><Rocket className="size-3.5" /> 重启并安装</Button> : null}
              {state.status !== "unsupported" ? <Button size="sm" variant="secondary" onClick={() => void check()} disabled={busy || state.status === "downloading"}><RefreshCw className="size-3.5" /> 检查更新</Button> : null}
            </div>
          </div>
          {state.status === "downloading" ? (
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
              <div className="h-full rounded-full bg-[var(--accent)] transition-all" style={{ width: `${Math.max(2, state.percent || 0)}%` }} />
            </div>
          ) : null}
          {state.releaseNotes ? (
            <div className="mt-4 max-h-44 overflow-y-auto whitespace-pre-wrap rounded-lg border border-white/[0.055] bg-black/20 p-3 text-[10px] leading-5 text-[var(--muted)]">{state.releaseNotes}</div>
          ) : null}
        </div>

        {!hasBridge ? (
          <div className="mt-4 rounded-xl border border-amber-400/10 bg-amber-400/[0.025] p-3 text-[10px] leading-5 text-amber-100/65">
            当前运行的是网页版。GitHub 自动更新仅在内置 Electron 的 Windows 安装版中启用。
          </div>
        ) : null}
      </section>
    </div>
  );
}