"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  Clapperboard,
  Clock3,
  Coins,
  LoaderCircle,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Timer,
  UserRoundCheck,
  Users
} from "lucide-react";
import { ContributionHeatmap } from "@/components/admin/contribution-heatmap";
import { Badge } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/primitives";
import type { AdminHistoryRun, AdminQueueRun } from "@/lib/admin";
import { cn, formatDate, statusClass, statusLabel } from "@/lib/utils";

type Snapshot = {
  stats: {
    users: number;
    active_users: number;
    workflows: number;
    runs_today: number;
    queued: number;
    running: number;
    total_tokens: string;
    month_tokens: string;
    succeeded: number;
    finished: number;
  };
  queue: AdminQueueRun[];
  history: AdminHistoryRun[];
  heatmap: { date: string; runs: number; tokens: string }[];
  topUsers: { id: string; username: string; role: string; runs: number; tokens: string }[];
};

function tokenSourceLabel(source: string) {
  return source === "provider" ? "API 返回" : source === "estimated" ? "透明估算" : "—";
}

function durationText(seconds: string | number | null | undefined) {
  const value = Math.max(0, Number(seconds || 0));
  if (value < 60) return `${Math.round(value)} 秒`;
  if (value < 3600) return `${Math.floor(value / 60)} 分 ${Math.round(value % 60)} 秒`;
  return `${Math.floor(value / 3600)} 小时 ${Math.floor((value % 3600) / 60)} 分`;
}

export function AdminDashboardClient({ initialSnapshot, desktopMode = false }: { initialSnapshot: Snapshot; desktopMode?: boolean }) {
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [refreshing, setRefreshing] = useState(false);
  const [historyFilter, setHistoryFilter] = useState("all");

  async function refresh(silent = true) {
    if (!silent) setRefreshing(true);
    try {
      const response = await fetch("/api/admin/snapshot", { cache: "no-store" });
      const data = await response.json();
      if (response.ok) setSnapshot(data);
    } finally {
      if (!silent) setRefreshing(false);
    }
  }

  useEffect(() => {
    const timer = setInterval(() => void refresh(), 4000);
    return () => clearInterval(timer);
  }, []);

  const successRate = snapshot.stats.finished
    ? Math.round((snapshot.stats.succeeded / snapshot.stats.finished) * 100)
    : 0;
  const history = useMemo(
    () => snapshot.history.filter((run) => historyFilter === "all" || run.status === historyFilter),
    [snapshot.history, historyFilter]
  );

  return (
    <div className="mx-auto max-w-[1480px] px-5 pb-24 pt-7 sm:px-8 lg:px-10 lg:pb-12 lg:pt-9">
      <header className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--accent)]">
            <ShieldCheck className="size-3.5" /> Administration
          </div>
          <h1 className="text-3xl font-semibold tracking-[-0.045em]">队列与生成监控</h1>
          <p className="mt-1.5 text-sm text-[var(--muted)]">全局观察任务队列、Token 消耗、用户活跃度与生成历史。</p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="secondary"><Link href={desktopMode ? "/settings/providers" : "/admin/users"}>{desktopMode ? <Settings2 className="size-4" /> : <Users className="size-4" />} {desktopMode ? "模型配置" : "用户管理"}</Link></Button>
          <Button onClick={() => void refresh(false)} disabled={refreshing}>
            <RefreshCw className={cn("size-4", refreshing && "animate-spin")} /> 刷新
          </Button>
        </div>
      </header>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
        {[
          { label: "排队中", value: snapshot.stats.queued, icon: Clock3, note: "等待 Worker" },
          { label: "执行中", value: snapshot.stats.running, icon: LoaderCircle, note: "正在生成" },
          { label: "今日任务", value: snapshot.stats.runs_today, icon: Clapperboard, note: "今日创建" },
          { label: "活跃用户", value: `${snapshot.stats.active_users}/${snapshot.stats.users}`, icon: UserRoundCheck, note: "启用账号" },
          { label: "本月 Tokens", value: Number(snapshot.stats.month_tokens || 0).toLocaleString("zh-CN"), icon: Coins, note: "本月消耗" },
          { label: "30 天成功率", value: `${successRate}%`, icon: Activity, note: "完成任务" }
        ].map((item) => (
          <div key={item.label} className="panel rounded-2xl p-4">
            <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
              {item.label}
              <item.icon className={cn("size-4 text-[var(--subtle)]", item.label === "执行中" && snapshot.stats.running > 0 && "animate-spin text-[var(--accent)]")} />
            </div>
            <div className="mt-4 text-2xl font-semibold tracking-[-0.04em]">{item.value}</div>
            <div className="mt-1 text-[10px] text-[var(--muted)]">{item.note}</div>
          </div>
        ))}
      </section>

      <div className="mt-5"><ContributionHeatmap data={snapshot.heatmap} /></div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[1.45fr_.75fr]">
        <section className="panel overflow-hidden rounded-2xl">
          <div className="flex items-center justify-between border-b border-white/[0.065] px-5 py-4">
            <div><h2 className="text-sm font-medium">实时队列</h2><p className="mt-1 text-[11px] text-[var(--subtle)]">每 4 秒刷新一次</p></div>
            <Badge className={snapshot.stats.running ? "badge-running" : "badge-neutral"}>{snapshot.stats.queued + snapshot.stats.running} 个任务</Badge>
          </div>
          <div className="hidden grid-cols-[1.1fr_.8fr_.5fr_.55fr] gap-4 border-b border-white/[0.05] px-5 py-2.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--muted)] md:grid">
            <span>工作流 / 用户</span><span>状态</span><span>等待</span><span>进度</span>
          </div>
          <div className="divide-y divide-white/[0.045]">
            {snapshot.queue.map((run) => (
              <div key={run.id} className="grid gap-3 px-5 py-4 md:grid-cols-[1.1fr_.8fr_.5fr_.55fr] md:items-center">
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium">{run.workflow_name}</div>
                  <div className="mt-1 text-[10px] text-[var(--muted)]">@{run.username} · {formatDate(run.created_at, true)}</div>
                </div>
                <Badge className={statusClass(run.status)}>{statusLabel(run.status)}</Badge>
                <div className="inline-flex items-center gap-1 text-[10px] text-[var(--muted)]"><Timer className="size-3 text-[var(--subtle)]" />{durationText(run.queued_seconds)}</div>
                <div>
                  <div className="mb-1 flex items-center justify-between text-[10px] text-[var(--muted)]"><span>{run.progress}%</span><span>{run.current_node_id || "—"}</span></div>
                  <div className="h-1 overflow-hidden rounded-full bg-white/[0.06]"><div className="h-full rounded-full bg-[var(--accent)] transition-all" style={{ width: `${run.progress}%` }} /></div>
                </div>
              </div>
            ))}
            {!snapshot.queue.length ? <div className="px-5 py-12 text-center text-xs text-[var(--subtle)]">队列为空，Worker 当前空闲。</div> : null}
          </div>
        </section>

        <section className="panel rounded-2xl">
          <div className="border-b border-white/[0.065] px-5 py-4"><h2 className="text-sm font-medium">近 30 天 Token 排行</h2><p className="mt-1 text-[11px] text-[var(--subtle)]">按账号累计消耗</p></div>
          <div className="divide-y divide-white/[0.045]">
            {snapshot.topUsers.map((user, index) => (
              <div key={user.id} className="flex items-center gap-3 px-5 py-3.5">
                <span className="w-4 font-mono text-[10px] text-[var(--subtle)]">{index + 1}</span>
                <div className="grid size-7 place-items-center rounded-full bg-white/[0.05] text-[10px] font-medium">{user.username.slice(0, 1).toUpperCase()}</div>
                <div className="min-w-0 flex-1"><div className="truncate text-xs font-medium">{user.username}</div><div className="text-[10px] text-[var(--muted)]">{user.runs} 次生成</div></div>
                <span className="text-[10px] text-[var(--muted)]">{Number(user.tokens).toLocaleString("zh-CN")}</span>
              </div>
            ))}
            {!snapshot.topUsers.length ? <div className="px-5 py-10 text-center text-xs text-[var(--subtle)]">暂无用户</div> : null}
          </div>
        </section>
      </div>

      <section className="panel mt-5 overflow-hidden rounded-2xl">
        <div className="flex flex-col gap-3 border-b border-white/[0.065] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div><h2 className="text-sm font-medium">生成历史</h2><p className="mt-1 text-[11px] text-[var(--subtle)]">所有用户最近 30 条运行记录</p></div>
          <Select value={historyFilter} onChange={(event) => setHistoryFilter(event.target.value)} className="w-full sm:w-36">
            <option value="all">全部状态</option><option value="succeeded">已完成</option><option value="failed">失败</option><option value="cancelled">已取消</option>
          </Select>
        </div>
        <div className="hidden grid-cols-[1.2fr_.6fr_.7fr_.55fr_.55fr_.6fr] gap-4 border-b border-white/[0.05] px-5 py-2.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--muted)] md:grid">
          <span>工作流 / 用户</span><span>状态</span><span>Tokens</span><span>来源</span><span>时间</span><span>Run ID</span>
        </div>
        <div className="divide-y divide-white/[0.045]">
          {history.map((run) => (
            <div key={run.id} className="grid gap-2 px-5 py-3.5 md:grid-cols-[1.2fr_.6fr_.7fr_.55fr_.55fr_.6fr] md:items-center md:gap-4">
              <div className="min-w-0"><div className="truncate text-xs font-medium">{run.workflow_name}</div><div className="mt-0.5 text-[10px] text-[var(--muted)]">@{run.username}</div></div>
              <Badge className={statusClass(run.status)}>{statusLabel(run.status)}</Badge>
              <div className="text-[10px] text-[var(--muted)]">{Number(run.total_tokens || 0).toLocaleString("zh-CN")} <span className="text-[var(--subtle)]">({Number(run.prompt_tokens || 0)} + {Number(run.completion_tokens || 0)})</span></div>
              <span className="text-[10px] text-[var(--muted)]">{tokenSourceLabel(run.token_source)}</span>
              <span className="text-[10px] text-[var(--muted)]">{formatDate(run.created_at, true)}</span>
              <span className="truncate font-mono text-[8px] text-[var(--subtle)]">{run.id.slice(0, 8)}</span>
            </div>
          ))}
          {!history.length ? <div className="px-5 py-12 text-center text-xs text-[var(--subtle)]">暂无生成历史</div> : null}
        </div>
      </section>

      <div className="mt-5 rounded-2xl border border-white/[0.065] bg-white/[0.018] p-4 text-[11px] leading-5 text-[var(--subtle)]">
        <Coins className="mr-1 inline size-3.5 text-[var(--accent)]" />
        总 Token 用量：<span className="text-[var(--muted-strong)]">{Number(snapshot.stats.total_tokens).toLocaleString("zh-CN")}</span>。
        标记为“API 返回”的数值来自模型服务响应；标记为“透明估算”的数值按中英文字符长度估算。
      </div>
    </div>
  );
}

