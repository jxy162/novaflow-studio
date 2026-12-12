"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Eye, EyeOff, LoaderCircle, Sparkles, Workflow, Zap } from "lucide-react";
import { Logo } from "@/components/layout/logo";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/primitives";

export function LoginClient({ registrationEnabled }: { registrationEnabled: boolean }) {
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier, password })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "登录失败");
      router.push("/");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "登录失败");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="relative grid min-h-screen overflow-hidden lg:grid-cols-[1.08fr_.92fr]">
      <section className="relative hidden overflow-hidden border-r border-white/[0.065] p-10 lg:flex lg:flex-col xl:p-16">
        <div className="absolute inset-0 noise-grid opacity-50" />
        <div className="absolute -left-40 top-24 size-[34rem] rounded-full bg-[var(--accent)]/[0.055] blur-[100px]" />
        <div className="absolute -bottom-64 right-0 size-[38rem] rounded-full bg-[var(--violet)]/[0.07] blur-[120px]" />
        <div className="relative z-10 flex items-center justify-between">
          <Logo />
          <span className="rounded-full border border-white/10 bg-white/[0.035] px-3 py-1.5 text-[10px] font-medium uppercase tracking-[0.16em] text-[var(--muted)]">
            Self-hosted video ops
          </span>
        </div>
        <div className="relative z-10 my-auto max-w-2xl py-20">
          <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-[var(--accent)]/20 bg-[var(--accent)]/[0.055] px-3 py-1.5 text-xs text-[var(--accent)]">
            <Sparkles className="size-3.5" />
            节点工作流 · 多模型接入
          </div>
          <h1 className="max-w-xl text-5xl font-semibold leading-[1.05] tracking-[-0.055em] text-[#f5f6f1] xl:text-6xl">
            把视频创意，
            <br />
            编排成一条<span className="text-[var(--accent)]">可复用</span>的<br />
            生产线。
          </h1>
          <p className="mt-6 max-w-lg text-[15px] leading-7 text-[var(--muted)]">
            连接 fal、Replicate、Runway，或接入你自己的视频 API。以节点搭建、批量运行、持续产出。
          </p>
          <div className="mt-12 grid max-w-xl gap-3 sm:grid-cols-3">
            {[
              { icon: Workflow, label: "可视工作流", value: "DAG 编排" },
              { icon: Zap, label: "异步执行", value: "队列 + Worker" },
              { icon: Sparkles, label: "用量追踪", value: "Token 统计" }
            ].map((item) => (
              <div key={item.label} className="rounded-2xl border border-white/[0.075] bg-white/[0.025] p-4">
                <item.icon className="mb-5 size-4 text-[var(--accent)]" />
                <div className="text-sm font-medium">{item.value}</div>
                <div className="mt-0.5 text-xs text-[var(--subtle)]">{item.label}</div>
              </div>
            ))}
          </div>
        </div>
        <div className="relative z-10 flex items-center gap-3 text-[11px] text-[var(--subtle)]">
          <span className="size-1.5 rounded-full bg-[var(--success)] shadow-[0_0_10px_var(--success)]" />
          Your models. Your assets. Your infrastructure.
        </div>
      </section>

      <section className="relative flex min-h-screen items-center justify-center p-6">
        <div className="absolute right-6 top-6 lg:hidden">
          <Logo />
        </div>
        <div className="w-full max-w-[390px] animate-slide-up">
          <div className="mb-9">
            <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--accent)]">
              Studio access
            </p>
            <h2 className="text-3xl font-semibold tracking-[-0.04em]">欢迎回来</h2>
            <p className="mt-2 text-sm text-[var(--muted)]">登录你的 NovaFlow 工作空间</p>
          </div>
          <form onSubmit={submit} className="space-y-5">
            <Field label="用户名或邮箱">
              <Input
                type="text"
                value={identifier}
                onChange={(event) => setIdentifier(event.target.value)}
                placeholder="用户名"
                autoComplete="username"
                required
                className="h-11"
              />
            </Field>
            <Field label="密码">
              <div className="relative">
                <Input
                  type={visible ? "text" : "password"}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="输入密码"
                  autoComplete="current-password"
                  required
                  className="h-11 pr-11"
                />
                <button
                  type="button"
                  onClick={() => setVisible((value) => !value)}
                  className="absolute right-1.5 top-1.5 grid size-8 place-items-center rounded-lg text-[var(--subtle)] transition hover:bg-white/[0.05] hover:text-white"
                  aria-label={visible ? "隐藏密码" : "显示密码"}
                >
                  {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </Field>
            {error ? (
              <div className="rounded-xl border border-red-400/15 bg-red-500/[0.06] px-3.5 py-3 text-sm text-red-300">
                {error}
              </div>
            ) : null}
            <Button type="submit" size="lg" className="w-full" disabled={loading}>
              {loading ? <LoaderCircle className="size-4 animate-spin" /> : null}
              {loading ? "正在验证" : "进入工作台"}
              {!loading ? <ArrowRight className="size-4" /> : null}
            </Button>
          </form>
          {registrationEnabled ? (
            <p className="mt-6 text-center text-xs text-[var(--subtle)]">
              还没有账号？
              <Link href="/register" className="ml-1 font-medium text-[var(--accent)] hover:underline">
                创建账号
              </Link>
            </p>
          ) : null}
          <p className="mt-6 text-center text-[11px] leading-5 text-[var(--subtle)]">
            会话使用 HttpOnly、SameSite Cookie 保护。
          </p>
        </div>
      </section>
    </main>
  );
}
