import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatDate(value: string | Date | null | undefined, withTime = false) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "short",
    day: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {})
  }).format(date);
}

export function runTime(value: string | Date) {
  const date = new Date(value);
  const diff = Date.now() - date.getTime();
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return formatDate(date);
}

export function formatBytes(value: string | number | null | undefined) {
  const bytes = Number(value || 0);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function formatDuration(seconds: string | number | null | undefined) {
  const value = Number(seconds || 0);
  if (!value) return "—";
  return `${value.toFixed(value < 10 ? 1 : 0)}s`;
}

export function statusLabel(status: string) {
  return (
    {
      queued: "排队中",
      running: "生成中",
      succeeded: "已完成",
      failed: "失败",
      cancelled: "已取消"
    }[status] || status
  );
}

export function statusClass(status: string) {
  return (
    {
      queued: "badge-neutral",
      running: "badge-running",
      succeeded: "badge-success",
      failed: "badge-danger",
      cancelled: "badge-neutral"
    }[status] || "badge-neutral"
  );
}
