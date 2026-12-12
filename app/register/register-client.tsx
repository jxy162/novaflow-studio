"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Eye, EyeOff, LoaderCircle, ShieldCheck, Sparkles } from "lucide-react";
import { Logo } from "@/components/layout/logo";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/primitives";

export function RegisterClient({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [visible, setVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    if (password !== confirm) {
      setError("两次输入的密码不一致");
      return;
    }
    setLoading(true);
    try {
      const response = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "注册失败");
      router.push("/");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "注册失败");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="relative grid min-h-screen overflow-hidden lg:grid-cols-[.92fr_1.08fr]">
      <section className="relative order-2 flex min-h-screen items-center justify-center border-white/[0.065] p-6 lg:order-1 lg:border-r">
        <div className="w-full max-w-[400px] animate-slide-up">
          <Link href="/login" className="mb-9 inline-flex items-center gap-1.5 text-xs text-[var(--muted)] transition hover:text-white">
            <ArrowLeft className="size-3.5" /> 返回登录
          </Link>
          <div className="mb-9">
            <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--accent)]">Create account</p>
            <h1 className="text-3xl font-semibold tracking-[-0.04em]">创建你的工作空间</h1>
            <p className="mt-2 text-sm text-[var(--muted)]">使用用户名和密码注册，工作流与生成资产会自动归属你的账号。</p>
          </div>
          {!enabled ? (
            <div className="rounded-2xl border border-amber-400/15 bg-amber-400/[0.04] p-5 text-sm leading-6 text-amber-100/80">
              当前部署已关闭公开注册。请联系管理员创建账号。
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-5">
              <Field label="用户名" hint="3-32 位">
                <Input
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  placeholder="例如：nova_creator"
                  autoComplete="username"
                  required
                  className="h-11"
                />
              </Field>
              <Field label="密码" hint="至少 8 位">
                <div className="relative">
                  <Input
                    type={visible ? "text" : "password"}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="设置密码"
                    autoComplete="new-password"
                    required
                    className="h-11 pr-11"
                  />
                  <button
                    type="button"
                    onClick={() => setVisible((value) => !value)}
                    className="absolute right-1.5 top-1.5 grid size-8 place-items-center rounded-lg text-[var(--subtle)] transition hover:bg-white/[0.05] hover:text-white"
                  >
                    {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>
              </Field>
              <Field label="确认密码">
                <Input
                  type={visible ? "text" : "password"}
                  value={confirm}
                  onChange={(event) => setConfirm(event.target.value)}
                  placeholder="再次输入密码"
                  autoComplete="new-password"
                  required
                  className="h-11"
                />
              </Field>
              {error ? (
                <div className="rounded-xl border border-red-400/15 bg-red-500/[0.06] px-3.5 py-3 text-sm text-red-300">{error}</div>
              ) : null}
              <Button type="submit" size="lg" className="w-full" disabled={loading}>
                {loading ? <LoaderCircle className="size-4 animate-spin" /> : null}
                {loading ? "正在创建" : "创建账号"}
                {!loading ? <ArrowRight className="size-4" /> : null}
              </Button>
              <p className="text-center text-[10px] leading-5 text-[var(--subtle)]">
                注册即表示你同意由部署管理员制定使用规范。
              </p>
            </form>
          )}
        </div>
      </section>

      <section className="relative order-1 hidden overflow-hidden p-10 lg:order-2 lg:flex lg:flex-col xl:p-16">
        <div className="absolute inset-0 noise-grid opacity-45" />
        <div className="absolute right-0 top-12 size-[32rem] rounded-full bg-[var(--violet)]/[0.07] blur-[110px]" />
        <div className="absolute bottom-0 left-0 size-[26rem] rounded-full bg-[var(--accent)]/[0.055] blur-[100px]" />
        <div className="relative z-10 flex justify-end"><Logo /></div>
        <div className="relative z-10 my-auto max-w-xl">
          <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-[var(--accent)]/20 bg-[var(--accent)]/[0.055] px-3 py-1.5 text-xs text-[var(--accent)]">
            <Sparkles className="size-3.5" /> 多人协作 · 独立用量
          </div>
          <h2 className="text-5xl font-semibold leading-[1.06] tracking-[-0.055em]">
            你的账号，
            <br />
            自己的<span className="text-[var(--accent)]">工作流与用量</span>。
          </h2>
          <div className="mt-10 space-y-4">
            {[
              ["资产隔离", "每个账号只访问自己的工作流、运行记录和媒体资产。"],
              ["Token 用量", "自动记录模型返回的 Token，无法获取时使用透明估算。"],
              ["账户管理", "管理员可调整角色、启用状态与 Token 配额。"]
            ].map(([title, description]) => (
              <div key={title} className="flex gap-3 rounded-2xl border border-white/[0.075] bg-white/[0.022] p-4">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-[var(--accent)]" />
                <div><div className="text-sm font-medium">{title}</div><p className="mt-1 text-xs leading-5 text-[var(--subtle)]">{description}</p></div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </main>
  );
}
