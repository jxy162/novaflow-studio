"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import {
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  LoaderCircle,
  Terminal,
  XCircle
} from "lucide-react";
import { Badge } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { cn, statusClass, statusLabel } from "@/lib/utils";

export type RunLog = {
  id: number | string;
  level: string;
  message: string;
  node_id?: string | null;
  created_at: string;
};

export type ActiveRun = {
  id: string;
  status: string;
  progress: number;
  error?: string | null;
};

export function RunConsole({
  run,
  logs,
  open,
  onToggle,
  onCancel
}: {
  run: ActiveRun | null;
  logs: RunLog[];
  open: boolean;
  onToggle: () => void;
  onCancel: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [logs.length, open]);

  if (!run) return null;

  if (!open) {
    return (
      <button
        onClick={onToggle}
        className="glass absolute bottom-4 right-4 z-30 flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-left shadow-2xl transition hover:border-white/[0.14]"
      >
        <span className="relative flex size-2">
          <span className={cn("absolute inline-flex size-full rounded-full opacity-60", run.status === "running" ? "animate-ping bg-[var(--accent)]" : "bg-[var(--success)]")} />
          <span className={cn("relative inline-flex size-2 rounded-full", run.status === "running" ? "bg-[var(--accent)]" : "bg-[var(--success)]")} />
        </span>
        <span>
          <span className="block text-[10px] font-medium">{run.status === "running" ? `生成中 ${run.progress}%` : statusLabel(run.status)}</span>
          <span className="block text-[8px] text-[var(--subtle)]">点击查看运行日志</span>
        </span>
        <ChevronUp className="size-3.5 text-[var(--subtle)]" />
      </button>
    );
  }

  return (
    <div className="glass absolute bottom-3 right-3 z-30 flex h-[260px] w-[min(480px,calc(100vw-24px))] flex-col overflow-hidden rounded-2xl shadow-[0_24px_80px_rgba(0,0,0,.55)]">
      <div className="flex items-center justify-between border-b border-white/[0.065] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Terminal className="size-3.5 text-[var(--accent)]" />
          <span className="text-[11px] font-medium">运行日志</span>
          <Badge className={statusClass(run.status)}>{statusLabel(run.status)}</Badge>
          {run.status === "running" ? <span className="text-[9px] text-[var(--subtle)]">{run.progress}%</span> : null}
        </div>
        <div className="flex items-center gap-1">
          {run.status === "running" || run.status === "queued" ? (
            <Button variant="danger" size="sm" className="h-7" onClick={onCancel}>
              <Ban className="size-3" /> 取消
            </Button>
          ) : null}
          <Button asChild variant="ghost" size="icon" className="size-7">
            <Link href={`/runs?run=${run.id}`} title="打开完整运行详情">
              <ExternalLink className="size-3" />
            </Link>
          </Button>
          <button onClick={onToggle} className="grid size-7 place-items-center rounded-lg text-[var(--subtle)] hover:bg-white/[0.05] hover:text-white">
            <ChevronDown className="size-3.5" />
          </button>
        </div>
      </div>
      {run.status === "running" ? (
        <div className="h-0.5 bg-white/[0.05]">
          <div className="h-full bg-[var(--accent)] transition-all duration-500" style={{ width: `${run.progress}%` }} />
        </div>
      ) : null}
      <div ref={scrollRef} className="scrollbar-thin flex-1 overflow-y-auto bg-[#0a0c0f]/70 p-3 font-mono text-[9.5px] leading-5">
        {logs.map((log) => (
          <div key={log.id} className="flex gap-2 py-0.5">
            <span className="shrink-0 text-[#4e545e]">
              {new Date(log.created_at).toLocaleTimeString("zh-CN", { hour12: false })}
            </span>
            <span
              className={cn(
                "shrink-0",
                log.level === "success"
                  ? "text-[var(--success)]"
                  : log.level === "error"
                    ? "text-red-400"
                    : log.level === "warning"
                      ? "text-amber-300"
                      : "text-[var(--accent)]"
              )}
            >
              {log.level === "success" ? "✓" : log.level === "error" ? "✕" : log.level === "warning" ? "!" : "›"}
            </span>
            <span className="min-w-0 break-words text-[var(--muted-strong)]">{log.message}</span>
          </div>
        ))}
        {run.status === "running" ? (
          <div className="mt-1 flex items-center gap-2 text-[var(--accent)]">
            <LoaderCircle className="size-3 animate-spin" /> 等待模型或执行节点...
          </div>
        ) : run.status === "succeeded" ? (
          <div className="mt-2 flex items-center gap-2 rounded-lg border border-[var(--success)]/10 bg-[var(--success)]/[0.04] px-2 py-1.5 text-[var(--success)]">
            <CheckCircle2 className="size-3" /> 任务已完成，产出已登记到资产库
          </div>
        ) : run.status === "failed" ? (
          <div className="mt-2 flex items-center gap-2 rounded-lg border border-red-400/10 bg-red-500/[0.04] px-2 py-1.5 text-red-300">
            <XCircle className="size-3" /> {run.error || "任务执行失败"}
          </div>
        ) : null}
      </div>
    </div>
  );
}
