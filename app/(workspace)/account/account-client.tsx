"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  CheckCircle2,
  Clapperboard,
  FolderKanban,
  Images,
  KeyRound,
  LoaderCircle,
  Save,
  ShieldCheck,
  UserRound
} from "lucide-react";
import { toast } from "sonner";
import type { SessionUser } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/primitives";
import { Field, Input } from "@/components/ui/primitives";
import { cn, formatDate, statusClass, statusLabel } from "@/lib/utils";

type Summary = {
  workflows: number;
  runs: number;
  assets: number;
  used: string;
  month_used: string;
  token_limit: string;
  succeeded: number;
  finished: number;
  created_at: string;
  last_login_at: string | null;
};

type Run = {
  id: string;
  workflow_name: string;
  status: string;
  total_tokens: string;
  token_source: string;
  created_at: string;
};

export function AccountClient({
  user,
  summary,
  runs
}: {
  user: SessionUser;
  summary: Summary;
  runs: Run[];
}) {
  const router = useRouter();
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email || "");
  const [savingProfile, setSavingProfile] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);
  const tokenLimit = Number(summary?.token_limit || 0);
  const used = Number(summary?.used || 0);
  const monthUsed = Number(summary?.month_used || 0);
  const percent = tokenLimit > 0 ? Math.min(100, (used / tokenLimit) * 100) : 0;
  const successRate = summary?.finished ? Math.round((summary.succeeded / summary.finished) * 100) : 0;

  async function saveProfile() {
    setSavingProfile(true);
    try {
      const response = await fetch("/api/account", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email: email.trim() || null })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "保存失败");
      toast.success("账户资料已更新");
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSavingProfile(false);
    }
  }

  async function changePassword() {
    if (newPassword !== confirmPassword) return toast.error("两次输入的新密码不一致");
    setSavingPassword(true);
    try {
      const response = await fetch("/api/account/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "修改失败");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      toast.success("密码已更新");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "修改失败");
    } finally {
      setSavingPassword(false);
    }
  }

  return (
    <div className="mx-auto max-w-[1280px] px-5 pb-24 pt-7 sm:px-8 lg:px-10 lg:pb-12 lg:pt-9">
      <header className="mb-8">
        <div className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--accent)]">
          <UserRound className="size-3.5" /> Account
        </div>
        <h1 className="text-3xl font-semibold tracking-[-0.045em]">账户设置</h1>
        <p className="mt-1.5 text-sm text-[var(--muted)]">管理个人资料、密码、Token 用量与生成记录。</p>
      </header>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: "工作流", value: summary?.workflows || 0, icon: FolderKanban },
          { label: "运行任务", value: summary?.runs || 0, icon: Clapperboard },
          { label: "媒体资产", value: summary?.assets || 0, icon: Images },
          { label: "成功率", value: `${successRate}%`, icon: Activity }
        ].map((item) => (
          <div key={item.label} className="panel rounded-2xl p-4">
            <div className="flex items-center justify-between text-xs text-[var(--muted)]">
              {item.label}
              <item.icon className="size-4 text-[var(--subtle)]" />
            </div>
            <div className="mt-4 text-2xl font-semibold tracking-[-0.04em]">{item.value}</div>
          </div>
        ))}
      </section>

      <div className="mt-5 grid gap-5 xl:grid-cols-[1fr_.9fr]">
        <div className="space-y-5">
          <section className="panel rounded-2xl p-5">
            <div className="mb-5 flex items-start justify-between">
              <div>
                <h2 className="text-sm font-medium">个人资料</h2>
                <p className="mt-1 text-[11px] text-[var(--subtle)]">用户名不可修改，可维护显示名称与邮箱。</p>
              </div>
              <Badge className={user.role === "admin" ? "badge-running" : "badge-neutral"}>
                {user.role === "admin" ? <><ShieldCheck className="size-2.5" /> 管理员</> : "普通用户"}
              </Badge>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="用户名" hint="唯一">
                <Input value={user.username} readOnly className="opacity-60" />
              </Field>
              <Field label="显示名称">
                <Input value={name} onChange={(event) => setName(event.target.value)} />
              </Field>
              <Field label="邮箱" hint="可选">
                <Input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@example.com" />
              </Field>
              <Field label="加入时间">
                <Input value={formatDate(summary?.created_at, true)} readOnly className="opacity-60" />
              </Field>
            </div>
            <div className="mt-5 flex justify-end">
              <Button onClick={() => void saveProfile()} disabled={savingProfile}>
                {savingProfile ? <LoaderCircle className="size-4 animate-spin" /> : <Save className="size-4" />}
                保存资料
              </Button>
            </div>
          </section>

          <section className="panel rounded-2xl p-5">
            <div className="mb-5 flex items-center gap-2">
              <KeyRound className="size-4 text-[var(--accent)]" />
              <div>
                <h2 className="text-sm font-medium">修改密码</h2>
                <p className="mt-1 text-[11px] text-[var(--subtle)]">密码至少 8 位；修改后当前会话仍然有效。</p>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="当前密码"><Input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} /></Field>
              <Field label="新密码"><Input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /></Field>
              <Field label="确认新密码"><Input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} /></Field>
            </div>
            <div className="mt-5 flex justify-end">
              <Button variant="secondary" onClick={() => void changePassword()} disabled={savingPassword || !currentPassword || !newPassword}>
                {savingPassword ? <LoaderCircle className="size-4 animate-spin" /> : <KeyRound className="size-4" />}
                更新密码
              </Button>
            </div>
          </section>
        </div>

        <div className="space-y-5">
          <section className="panel rounded-2xl p-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-medium">Token 用量</h2>
                <p className="mt-1 text-[11px] text-[var(--subtle)]">本月消耗 {monthUsed.toLocaleString("zh-CN")} tokens</p>
              </div>
              <Badge className={tokenLimit > 0 && percent >= 90 ? "badge-danger" : "badge-success"}>
                {tokenLimit > 0 ? `${percent.toFixed(1)}%` : "不限量"}
              </Badge>
            </div>
            <div className="mt-5 text-3xl font-semibold tracking-[-0.05em]">{used.toLocaleString("zh-CN")}</div>
            <div className="mt-1 text-[10px] text-[var(--subtle)]">
              {tokenLimit > 0 ? `配额 ${tokenLimit.toLocaleString("zh-CN")} tokens` : "当前账号未设置 Token 配额"}
            </div>
            <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
              <div
                className={cn("h-full rounded-full transition-all", percent >= 90 ? "bg-[var(--danger)]" : "bg-[var(--accent)]")}
                style={{ width: tokenLimit > 0 ? `${percent}%` : "0%" }}
              />
            </div>
            <div className="mt-5 flex items-center gap-2 rounded-xl border border-white/[0.06] bg-white/[0.018] p-3 text-[10px] leading-4 text-[var(--subtle)]">
              <CheckCircle2 className="size-3.5 shrink-0 text-[var(--success)]" />
              优先使用模型 API 返回的真实 Token；未返回时显示估算值。
            </div>
          </section>

          <section className="panel rounded-2xl">
            <div className="flex items-center justify-between border-b border-white/[0.065] px-5 py-4">
              <h2 className="text-sm font-medium">最近生成</h2>
              <Link href="/runs" className="text-[10px] text-[var(--subtle)] hover:text-white">全部记录</Link>
            </div>
            <div className="divide-y divide-white/[0.05]">
              {runs.map((run) => (
                <Link key={run.id} href={`/runs?run=${run.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-white/[0.02]">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium">{run.workflow_name}</div>
                    <div className="mt-1 text-[9px] text-[var(--subtle)]">{formatDate(run.created_at, true)}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] text-[var(--muted)]">{Number(run.total_tokens || 0).toLocaleString("zh-CN")} tokens</div>
                    <Badge className={cn("mt-1", statusClass(run.status))}>{statusLabel(run.status)}</Badge>
                  </div>
                </Link>
              ))}
              {!runs.length ? <div className="px-5 py-10 text-center text-xs text-[var(--subtle)]">还没有生成记录</div> : null}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
