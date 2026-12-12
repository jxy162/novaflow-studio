"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Ban,
  CheckCircle2,
  ChevronRight,
  CircleDashed,
  Clock3,
  Coins,
  Download,
  ExternalLink,
  Film,
  LoaderCircle,
  RefreshCw,
  Search,
  Terminal,
  XCircle
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/primitives";
import { cn, formatDate, runTime, statusClass, statusLabel } from "@/lib/utils";

export type Run = {
  id: string;
  workflow_id: string;
  workflow_name: string;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  progress: number;
  current_node_id: string | null;
  error: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  total_tokens: string | number;
  prompt_tokens: string | number;
  completion_tokens: string | number;
  token_source: string;
  asset_count?: number;
};

type RunEvent = {
  id: number;
  level: "info" | "success" | "warning" | "error";
  node_id: string | null;
  message: string;
  created_at: string;
};

type RunAsset = {
  id: string;
  name: string;
  kind: string;
  url: string;
  thumbnailUrl: string | null;
};

const FILTERS = [
  { value: "all", label: "全部" },
  { value: "running", label: "进行中" },
  { value: "succeeded", label: "已完成" },
  { value: "failed", label: "失败" },
  { value: "cancelled", label: "已取消" }
];

function statusIcon(status: string) {
  if (status === "running") return <LoaderCircle className="size-3.5 animate-spin" />;
  if (status === "succeeded") return <CheckCircle2 className="size-3.5" />;
  if (status === "failed") return <XCircle className="size-3.5" />;
  if (status === "cancelled") return <Ban className="size-3.5" />;
  return <CircleDashed className="size-3.5" />;
}

export function RunsClient({ initialRuns, initialRunId }: { initialRuns: Run[]; initialRunId: string | null }) {
  const [runs, setRuns] = useState(initialRuns);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(initialRunId);
  const [detail, setDetail] = useState<{ run: Run; events: RunEvent[]; assets: RunAsset[] } | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return runs.filter(
      (run) =>
        (filter === "all" || run.status === filter) &&
        (!needle || run.workflow_name.toLowerCase().includes(needle) || run.id.toLowerCase().includes(needle))
    );
  }, [filter, runs, search]);

  const loadRuns = useCallback(async (silent = true) => {
    if (!silent) setRefreshing(true);
    try {
      const response = await fetch("/api/runs?limit=100", { cache: "no-store" });
      const data = await response.json();
      if (response.ok) setRuns(data.runs);
    } finally {
      if (!silent) setRefreshing(false);
    }
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    setLoadingDetail(true);
    try {
      const response = await fetch(`/api/runs/${id}?eventLimit=400`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "无法读取运行详情");
      setDetail(data);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "无法读取运行详情");
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    if (initialRunId) void loadDetail(initialRunId);
  }, [initialRunId, loadDetail]);

  useEffect(() => {
    const hasActive = runs.some((run) => run.status === "queued" || run.status === "running");
    if (!hasActive) return;
    const timer = setInterval(() => void loadRuns(), 3000);
    return () => clearInterval(timer);
  }, [runs, loadRuns]);

  useEffect(() => {
    if (!selectedId) return;
    const detailActive = detail?.run.status === "queued" || detail?.run.status === "running";
    if (!detailActive) return;
    const timer = setInterval(() => void loadDetail(selectedId), 2500);
    return () => clearInterval(timer);
  }, [detail?.run.status, loadDetail, selectedId]);

  function openDetail(id: string) {
    setSelectedId(id);
    setDetail(null);
    void loadDetail(id);
  }

  async function cancelRun(id: string) {
    try {
      const response = await fetch(`/api/runs/${id}/cancel`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "取消失败");
      toast.success("已请求取消任务");
      await Promise.all([loadRuns(), loadDetail(id)]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "取消失败");
    }
  }

  return (
    <>
      <div className="mx-auto max-w-[1480px] px-5 pb-24 pt-7 sm:px-8 lg:px-10 lg:pb-12 lg:pt-9">
        <header className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="mb-2 text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--accent)]">Runs</div>
            <h1 className="text-3xl font-semibold tracking-[-0.045em]">运行记录</h1>
            <p className="mt-1.5 text-sm text-[var(--muted)]">查看每次执行的进度、节点日志和产出资产。</p>
          </div>
          <Button variant="secondary" onClick={() => void loadRuns(false)} disabled={refreshing}>
            <RefreshCw className={cn("size-4", refreshing && "animate-spin")} />
            刷新
          </Button>
        </header>

        <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex gap-1 overflow-x-auto rounded-xl border border-white/[0.075] bg-white/[0.018] p-1">
            {FILTERS.map((item) => (
              <button
                key={item.value}
                onClick={() => setFilter(item.value)}
                className={cn(
                  "h-8 shrink-0 rounded-lg px-3 text-xs transition",
                  filter === item.value ? "bg-white/[0.09] text-white" : "text-[var(--subtle)] hover:text-white"
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="relative w-full md:max-w-72">
            <Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[var(--subtle)]" />
            <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索工作流或 Run ID..." className="pl-9" />
          </div>
        </div>

        {filtered.length ? (
          <div className="panel overflow-hidden rounded-2xl">
            <div className="hidden grid-cols-[1.5fr_.65fr_.65fr_.45fr_32px] gap-4 border-b border-white/[0.065] px-5 py-3 text-[10px] uppercase tracking-[0.12em] text-[var(--subtle)] md:grid">
              <span>工作流</span><span>状态</span><span>开始时间</span><span>产出</span><span />
            </div>
            <div className="divide-y divide-white/[0.05]">
              {filtered.map((run) => (
                <button
                  key={run.id}
                  onClick={() => openDetail(run.id)}
                  className="group grid w-full grid-cols-1 gap-3 px-4 py-4 text-left transition hover:bg-white/[0.02] md:grid-cols-[1.5fr_.65fr_.65fr_.45fr_32px] md:items-center md:gap-4 md:px-5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium">{run.workflow_name}</span>
                      {run.status === "running" ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)]/[0.07] px-2 py-0.5 text-[9px] text-[var(--accent)]">
                          <span className="size-1 animate-pulse rounded-full bg-[var(--accent)]" />
                          {run.progress}%
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-1 flex items-center gap-2 font-mono text-[9px] text-[var(--subtle)]">
                      <span>{run.id.slice(0, 8)}</span>
                      <span>·</span>
                      <span>{runTime(run.created_at)}</span>
                      <span>·</span>
                      <span>{Number(run.total_tokens || 0).toLocaleString("zh-CN")} tokens</span>
                    </div>
                    {run.status === "running" ? (
                      <div className="mt-2 h-0.5 w-full max-w-xs overflow-hidden rounded-full bg-white/[0.06]">
                        <div className="h-full rounded-full bg-[var(--accent)] transition-all duration-500" style={{ width: `${run.progress}%` }} />
                      </div>
                    ) : null}
                  </div>
                  <div>
                    <Badge className={statusClass(run.status)}>
                      {statusIcon(run.status)}
                      {statusLabel(run.status)}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] text-[var(--muted)]">
                    <Clock3 className="size-3 text-[var(--subtle)]" />
                    {run.started_at ? formatDate(run.started_at, true) : "等待开始"}
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] text-[var(--muted)]">
                    <Film className="size-3 text-[var(--subtle)]" />
                    {run.asset_count ?? 0} 个资产
                  </div>
                  <ChevronRight className="hidden size-4 text-[var(--subtle)] transition group-hover:translate-x-0.5 group-hover:text-white md:block" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="panel grid min-h-[380px] place-items-center rounded-2xl text-center">
            <div>
              <div className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl border border-white/[0.08] bg-white/[0.025]">
                <Terminal className="size-5 text-[var(--subtle)]" />
              </div>
              <div className="text-sm font-medium">{search || filter !== "all" ? "没有匹配的运行记录" : "还没有运行记录"}</div>
              <p className="mt-1.5 text-xs text-[var(--subtle)]">打开工作流画布并点击运行。</p>
            </div>
          </div>
        )}
      </div>

      <Dialog
        open={Boolean(selectedId)}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedId(null);
            setDetail(null);
          }
        }}
      >
        <DialogContent className="max-w-5xl p-0">
          {loadingDetail && !detail ? (
            <div className="grid min-h-[420px] place-items-center">
              <LoaderCircle className="size-5 animate-spin text-[var(--accent)]" />
            </div>
          ) : detail ? (
            <div>
              <div className="flex flex-col gap-4 border-b border-white/[0.065] p-6 pr-14 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <DialogTitle>{detail.run.workflow_name}</DialogTitle>
                    <Badge className={statusClass(detail.run.status)}>
                      {statusIcon(detail.run.status)}
                      {statusLabel(detail.run.status)}
                    </Badge>
                    <Badge className="badge-neutral">
                      <Coins className="size-2.5" />
                      {Number(detail.run.total_tokens || 0).toLocaleString("zh-CN")} tokens
                    </Badge>
                  </div>
                  <DialogDescription className="font-mono text-[10px]">{detail.run.id}</DialogDescription>
                </div>
                <div className="flex shrink-0 gap-2">
                  {["queued", "running"].includes(detail.run.status) ? (
                    <Button variant="danger" size="sm" onClick={() => void cancelRun(detail.run.id)}>
                      <Ban className="size-3.5" /> 取消任务
                    </Button>
                  ) : null}
                  <Button asChild variant="secondary" size="sm">
                    <Link href={`/studio/${detail.run.workflow_id}`}>
                      打开画布 <ExternalLink className="size-3.5" />
                    </Link>
                  </Button>
                </div>
              </div>

              <div className="grid max-h-[72vh] overflow-y-auto lg:grid-cols-[1.15fr_.85fr]">
                <div className="border-b border-white/[0.065] p-6 lg:border-b-0 lg:border-r">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-xs font-medium text-[var(--muted-strong)]">生成产出</h3>
                    <span className="text-[10px] text-[var(--subtle)]">{detail.assets.length} 个资产</span>
                  </div>
                  {detail.assets.length ? (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {detail.assets.map((asset) =>
                        asset.kind === "video" ? (
                          <div key={asset.id} className="overflow-hidden rounded-xl border border-white/[0.075] bg-black">
                            <video src={asset.url} poster={asset.thumbnailUrl || undefined} controls loop className="aspect-video w-full" />
                            <div className="flex items-center justify-between gap-2 border-t border-white/[0.065] px-3 py-2">
                              <span className="truncate text-[10px] text-[var(--muted)]">{asset.name}</span>
                              <a href={asset.url} download={asset.name} className="text-[var(--subtle)] hover:text-white">
                                <Download className="size-3.5" />
                              </a>
                            </div>
                          </div>
                        ) : (
                          <div key={asset.id} className="overflow-hidden rounded-xl border border-white/[0.075] bg-black">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={asset.thumbnailUrl || asset.url} alt={asset.name} className="aspect-video w-full object-cover" />
                            <div className="border-t border-white/[0.065] px-3 py-2 text-[10px] text-[var(--muted)]">{asset.name}</div>
                          </div>
                        )
                      )}
                    </div>
                  ) : (
                    <div className="grid min-h-48 place-items-center rounded-xl border border-dashed border-white/[0.08] text-center">
                      <div>
                        <Film className="mx-auto mb-2 size-5 text-[var(--subtle)]" />
                        <div className="text-xs text-[var(--subtle)]">
                          {detail.run.status === "failed" ? "任务失败，没有生成产出" : "等待模型返回结果"}
                        </div>
                      </div>
                    </div>
                  )}

                  {detail.run.error ? (
                    <div className="mt-4 rounded-xl border border-red-400/15 bg-red-500/[0.05] p-3 text-[11px] leading-5 text-red-300">
                      {detail.run.error}
                    </div>
                  ) : null}

                  <div className="mt-6 grid grid-cols-2 gap-3 text-[10px] sm:grid-cols-3">
                    <div className="rounded-xl border border-white/[0.065] bg-white/[0.018] p-3">
                      <div className="text-[var(--subtle)]">创建时间</div>
                      <div className="mt-1 text-[var(--muted-strong)]">{formatDate(detail.run.created_at, true)}</div>
                    </div>
                    <div className="rounded-xl border border-white/[0.065] bg-white/[0.018] p-3">
                      <div className="text-[var(--subtle)]">耗时</div>
                      <div className="mt-1 text-[var(--muted-strong)]">
                        {detail.run.started_at
                          ? `${Math.max(1, Math.round((new Date(detail.run.finished_at || Date.now()).getTime() - new Date(detail.run.started_at).getTime()) / 1000))} 秒`
                          : "尚未开始"}
                      </div>
                    </div>
                    <div className="rounded-xl border border-white/[0.065] bg-white/[0.018] p-3">
                      <div className="text-[var(--subtle)]">Token 用量</div>
                      <div className="mt-1 text-[var(--muted-strong)]">
                        {Number(detail.run.total_tokens || 0).toLocaleString("zh-CN")}
                        <span className="ml-1 text-[8px] text-[var(--subtle)]">
                          {detail.run.token_source === "provider" ? "API 返回" : detail.run.token_source === "estimated" ? "估算" : ""}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex min-h-[420px] flex-col bg-[#0c0e11]">
                  <div className="flex items-center justify-between border-b border-white/[0.065] px-5 py-3">
                    <h3 className="inline-flex items-center gap-2 text-xs font-medium text-[var(--muted-strong)]">
                      <Terminal className="size-3.5" /> 执行日志
                    </h3>
                    {detail.run.status === "running" ? <LoaderCircle className="size-3.5 animate-spin text-[var(--accent)]" /> : null}
                  </div>
                  <div className="scrollbar-thin flex-1 overflow-y-auto p-5 font-mono text-[10px] leading-5">
                    {detail.events.map((event) => (
                      <div key={event.id} className="flex gap-2.5 py-1">
                        <span className="shrink-0 text-[#4d535d]">{new Date(event.created_at).toLocaleTimeString("zh-CN", { hour12: false })}</span>
                        <span
                          className={cn(
                            "shrink-0",
                            event.level === "success"
                              ? "text-[var(--success)]"
                              : event.level === "error"
                                ? "text-red-400"
                                : event.level === "warning"
                                  ? "text-amber-300"
                                  : "text-[var(--muted)]"
                          )}
                        >
                          {event.level === "success" ? "✓" : event.level === "error" ? "✕" : event.level === "warning" ? "!" : "›"}
                        </span>
                        <span className="break-words text-[#b9bec7]">{event.message}</span>
                      </div>
                    ))}
                    {detail.run.status === "running" ? (
                      <div className="mt-2 flex items-center gap-2 text-[var(--accent)]">
                        <span className="inline-block h-3 w-1.5 animate-pulse bg-[var(--accent)]" />
                        Worker 正在执行...
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="grid min-h-[360px] place-items-center text-sm text-[var(--subtle)]">无法读取运行详情</div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

