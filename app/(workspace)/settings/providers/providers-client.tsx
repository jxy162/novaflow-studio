"use client";

import { useMemo, useState } from "react";
import {
  Box,
  Check,
  ChevronRight,
  CircleDot,
  Copy,
  ExternalLink,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  Plus,
  Settings2,
  ShieldCheck,
  Trash2,
  Webhook
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/primitives";
import type { ProviderKind, ProviderPublic } from "@/lib/types";
import { cn, formatDate } from "@/lib/utils";

const KIND_META: Record<ProviderKind, { label: string; description: string; color: string }> = {
  fal: { label: "fal.ai", description: "Queue API，适合 Kling、Veo、Hailuo 等模型", color: "#f4c95d" },
  replicate: { label: "Replicate", description: "官方模型与社区模型预测 API", color: "#56cfe1" },
  runway: { label: "Runway", description: "Gen 系列文生/图生视频 API", color: "#b692ff" },
  custom: { label: "自定义 HTTP", description: "任意创建任务 + 轮询状态的 REST API", color: "#c6ff4a" }
};

const CONFIG_TEMPLATES: Record<ProviderKind, Record<string, unknown>> = {
  fal: {
    defaultModel: "fal-ai/kling-video/v2.5-turbo/pro/text-to-video",
    pollIntervalSeconds: 3,
    timeoutSeconds: 1800,
    fieldMap: {
      prompt: "prompt",
      image: "image_url",
      duration: "duration",
      aspectRatio: "aspect_ratio",
      resolution: "resolution",
      negativePrompt: "negative_prompt",
      seed: "seed"
    }
  },
  replicate: {
    defaultModel: "kwaivgi/kling-v2.5-turbo-pro",
    pollIntervalSeconds: 3,
    timeoutSeconds: 1800,
    fieldMap: {
      prompt: "prompt",
      image: "start_image",
      duration: "duration",
      aspectRatio: "aspect_ratio",
      negativePrompt: "negative_prompt"
    }
  },
  runway: {
    defaultModel: "gen4.5",
    apiVersion: "2024-11-06",
    pollIntervalSeconds: 4,
    timeoutSeconds: 1800
  },
  custom: {
    createUrl: "https://api.example.com/v1/video/generations",
    createMethod: "POST",
    headers: { "X-API-Key": "{{apiKey}}" },
    authType: "none",
    createBody: {
      model: "{{model}}",
      prompt: "{{prompt}}",
      image_url: "{{imageUrl}}",
      duration: "{{duration}}",
      aspect_ratio: "{{aspectRatio}}"
    },
    idPath: "data.task_id",
    statusUrl: "https://api.example.com/v1/video/generations/{{id}}",
    statusMethod: "GET",
    statusPath: "data.status",
    successValues: ["succeeded", "completed"],
    failureValues: ["failed", "error", "cancelled"],
    resultUrlPath: "data.output.video_url",
    usagePath: "data.usage",
    promptTokensPath: "prompt_tokens",
    completionTokensPath: "completion_tokens",
    totalTokensPath: "total_tokens",
    pollIntervalSeconds: 3,
    timeoutSeconds: 1800
  }
};

type FormState = {
  id?: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  apiKey: string;
  configText: string;
};

const EMPTY_FORM: FormState = {
  name: "",
  kind: "fal",
  baseUrl: "",
  apiKey: "",
  configText: JSON.stringify(CONFIG_TEMPLATES.fal, null, 2)
};

export function ProvidersClient({ initialProviders }: { initialProviders: ProviderPublic[] }) {
  const [providers, setProviders] = useState(initialProviders);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const editing = useMemo(() => (form.id ? providers.find((provider) => provider.id === form.id) : null), [form.id, providers]);

  function openCreate() {
    setForm({ ...EMPTY_FORM, configText: JSON.stringify(CONFIG_TEMPLATES.fal, null, 2) });
    setOpen(true);
  }

  function openEdit(provider: ProviderPublic) {
    setForm({
      id: provider.id,
      name: provider.name,
      kind: provider.kind,
      baseUrl: provider.baseUrl || "",
      apiKey: "",
      configText: JSON.stringify(provider.config, null, 2)
    });
    setOpen(true);
  }

  function changeKind(kind: ProviderKind) {
    setForm((current) => ({
      ...current,
      kind,
      baseUrl: "",
      configText: JSON.stringify(CONFIG_TEMPLATES[kind], null, 2)
    }));
  }

  async function save() {
    if (!form.name.trim()) return toast.error("请填写服务名称");
    if (!form.id && !form.apiKey.trim()) return toast.error("请填写 API Key");
    let config: Record<string, unknown>;
    try {
      config = JSON.parse(form.configText || "{}");
      if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error();
    } catch {
      return toast.error("高级配置必须是合法 JSON 对象");
    }
    setSaving(true);
    try {
      const response = await fetch(form.id ? `/api/providers/${form.id}` : "/api/providers", {
        method: form.id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name.trim(),
          kind: form.kind,
          baseUrl: form.baseUrl.trim() || null,
          apiKey: form.apiKey.trim() || undefined,
          config
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "保存失败");
      setProviders((current) =>
        form.id ? current.map((item) => (item.id === form.id ? data.provider : item)) : [...current, data.provider]
      );
      toast.success(form.id ? "模型服务已更新" : "模型服务已连接");
      setOpen(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  async function remove(provider: ProviderPublic) {
    if (deleteId !== provider.id) {
      setDeleteId(provider.id);
      window.setTimeout(() => setDeleteId((current) => (current === provider.id ? null : current)), 3000);
      return;
    }
    try {
      const response = await fetch(`/api/providers/${provider.id}`, { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "删除失败");
      setProviders((current) => current.filter((item) => item.id !== provider.id));
      setDeleteId(null);
      toast.success("模型服务已删除");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "删除失败");
    }
  }

  async function copySample() {
    await navigator.clipboard.writeText(JSON.stringify(CONFIG_TEMPLATES.custom, null, 2));
    toast.success("自定义 API 模板已复制");
  }

  return (
    <>
      <div className="mx-auto max-w-[1280px] px-5 pb-24 pt-7 sm:px-8 lg:px-10 lg:pb-12 lg:pt-9">
        <header className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="mb-2 text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--accent)]">Providers</div>
            <h1 className="text-3xl font-semibold tracking-[-0.045em]">模型服务</h1>
            <p className="mt-1.5 text-sm text-[var(--muted)]">安全保存 API 凭据，并在视频生成节点中按需选择。</p>
          </div>
          <Button size="lg" onClick={openCreate}>
            <Plus className="size-4" /> 连接模型
          </Button>
        </header>

        <div className="mb-6 flex items-start gap-3 rounded-2xl border border-white/[0.075] bg-white/[0.018] p-4">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-[var(--success)]" />
          <div>
            <div className="text-xs font-medium text-[var(--muted-strong)]">密钥使用 AES-256-GCM 加密后存入数据库</div>
            <p className="mt-1 text-[11px] leading-5 text-[var(--subtle)]">
              服务端只在调用模型时解密。API 响应与界面永远不会返回明文 Key；请妥善备份 APP_ENCRYPTION_KEY。
            </p>
          </div>
        </div>

        {providers.length ? (
          <div className="grid gap-3 md:grid-cols-2">
            {providers.map((provider) => {
              const meta = KIND_META[provider.kind];
              const defaultModel = String(provider.config.defaultModel || "");
              return (
                <article key={provider.id} className="panel group rounded-2xl p-5">
                  <div className="flex items-start gap-4">
                    <div
                      className="grid size-11 shrink-0 place-items-center rounded-xl border text-sm font-semibold"
                      style={{
                        borderColor: `${meta.color}26`,
                        background: `${meta.color}0d`,
                        color: meta.color
                      }}
                    >
                      {provider.kind === "custom" ? <Webhook className="size-5" /> : provider.name.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="truncate text-sm font-medium">{provider.name}</h2>
                        <Badge className="badge-success"><LockKeyhole className="size-2.5" /> 已加密</Badge>
                      </div>
                      <div className="mt-0.5 text-[11px] text-[var(--subtle)]">{meta.label}</div>
                    </div>
                    <Button variant="ghost" size="icon" className="size-8" onClick={() => openEdit(provider)}>
                      <Settings2 className="size-3.5" />
                    </Button>
                  </div>
                  <div className="mt-5 space-y-2 rounded-xl border border-white/[0.06] bg-black/15 p-3 text-[10px]">
                    <div className="flex justify-between gap-4">
                      <span className="text-[var(--subtle)]">默认模型</span>
                      <span className="truncate font-mono text-[var(--muted)]">{defaultModel || "在节点中填写"}</span>
                    </div>
                    <div className="flex justify-between gap-4">
                      <span className="text-[var(--subtle)]">Base URL</span>
                      <span className="truncate font-mono text-[var(--muted)]">{provider.baseUrl || "官方默认"}</span>
                    </div>
                    <div className="flex justify-between gap-4">
                      <span className="text-[var(--subtle)]">更新时间</span>
                      <span className="text-[var(--muted)]">{formatDate(provider.updatedAt, true)}</span>
                    </div>
                  </div>
                  <div className="mt-4 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-[10px] text-[var(--subtle)]">
                      <CircleDot className="size-2.5 text-[var(--success)]" />
                      可用于工作流节点
                    </span>
                    <Button
                      variant={deleteId === provider.id ? "danger" : "ghost"}
                      size="sm"
                      onClick={() => void remove(provider)}
                    >
                      <Trash2 className="size-3" />
                      {deleteId === provider.id ? "再次点击确认" : "删除"}
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="panel grid min-h-[340px] place-items-center rounded-2xl text-center">
            <div className="max-w-md p-8">
              <div className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl border border-white/[0.08] bg-white/[0.025]">
                <Box className="size-5 text-[var(--subtle)]" />
              </div>
              <h2 className="text-sm font-medium">还没有连接模型</h2>
              <p className="mt-2 text-xs leading-5 text-[var(--subtle)]">
                添加一个视频模型 API。NovaFlow 会处理创建任务、轮询状态和下载产出。
              </p>
              <Button className="mt-5" onClick={openCreate}><Plus className="size-4" /> 连接第一个模型</Button>
            </div>
          </div>
        )}

        <section className="mt-8 grid gap-4 lg:grid-cols-[1fr_.8fr]">
          <div className="panel rounded-2xl p-5">
            <div className="flex items-center gap-2">
              <Webhook className="size-4 text-[var(--accent)]" />
              <h2 className="text-sm font-medium">自定义 API 协议</h2>
            </div>
            <p className="mt-2 text-[11px] leading-5 text-[var(--muted)]">
              自定义服务通过 JSON 模板描述创建任务、状态轮询和结果提取。支持 <code className="rounded bg-white/[0.06] px-1 font-mono text-[10px]">{`{{prompt}}`}</code>、
              <code className="ml-1 rounded bg-white/[0.06] px-1 font-mono text-[10px]">{`{{imageUrl}}`}</code>、
              <code className="ml-1 rounded bg-white/[0.06] px-1 font-mono text-[10px]">{`{{model}}`}</code>、
              <code className="ml-1 rounded bg-white/[0.06] px-1 font-mono text-[10px]">{`{{duration}}`}</code> 等变量。
              可通过 <code className="rounded bg-white/[0.06] px-1 font-mono text-[10px]">usagePath</code> 提取模型返回的 Token 用量。
            </p>
            <Button variant="secondary" size="sm" className="mt-4" onClick={() => void copySample()}>
              <Copy className="size-3.5" /> 复制配置模板
            </Button>
          </div>
          <div className="rounded-2xl border border-white/[0.065] bg-[#0b0d10] p-5">
            <div className="mb-3 flex items-center gap-2 text-[10px] uppercase tracking-[0.12em] text-[var(--subtle)]">
              <KeyRound className="size-3" /> Runtime flow
            </div>
            <div className="space-y-3 text-[11px]">
              {[
                ["01", "创建任务", "POST createUrl"],
                ["02", "轮询状态", "GET statusUrl + {{id}}"],
                ["03", "提取结果", "resultUrlPath"],
                ["04", "持久化", "下载并登记资产"]
              ].map(([index, title, code]) => (
                <div key={index} className="flex items-center gap-3">
                  <span className="font-mono text-[9px] text-[var(--accent)]">{index}</span>
                  <span className="flex-1 text-[var(--muted)]">{title}</span>
                  <span className="font-mono text-[9px] text-[var(--subtle)]">{code}</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogTitle>{form.id ? "编辑模型服务" : "连接模型服务"}</DialogTitle>
          <DialogDescription>凭据仅用于服务端调用，保存后不会再次显示。</DialogDescription>
          <div className="mt-6 space-y-5">
            <div>
              <div className="mb-2 text-xs font-medium text-[var(--muted-strong)]">服务类型</div>
              <div className="grid gap-2 sm:grid-cols-2">
                {(Object.keys(KIND_META) as ProviderKind[]).map((kind) => (
                  <button
                    key={kind}
                    onClick={() => changeKind(kind)}
                    className={cn(
                      "relative rounded-xl border p-3 text-left transition",
                      form.kind === kind
                        ? "border-[var(--accent)]/40 bg-[var(--accent)]/[0.04]"
                        : "border-white/[0.075] bg-white/[0.018] hover:border-white/[0.14]"
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium">{KIND_META[kind].label}</span>
                      {form.kind === kind ? <Check className="size-3.5 text-[var(--accent)]" /> : <ChevronRight className="size-3.5 text-[var(--subtle)]" />}
                    </div>
                    <div className="mt-1.5 text-[10px] leading-4 text-[var(--subtle)]">{KIND_META[kind].description}</div>
                  </button>
                ))}
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="显示名称">
                <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="例如：fal 生产账号" />
              </Field>
              <Field label="Base URL" hint="留空使用官方">
                <Input value={form.baseUrl} onChange={(event) => setForm({ ...form, baseUrl: event.target.value })} placeholder={form.kind === "custom" ? "可选" : "官方默认"} />
              </Field>
            </div>
            <Field label={form.id ? "API Key" : "API Key"} hint={form.id ? "留空保持不变" : "必填"}>
              <Input
                type="password"
                value={form.apiKey}
                onChange={(event) => setForm({ ...form, apiKey: event.target.value })}
                placeholder={editing?.hasSecret ? "••••••••••••••••（已保存）" : "输入服务商 API Key"}
                autoComplete="new-password"
              />
            </Field>
            <Field label="高级配置（JSON）" hint="fieldMap / 轮询 / 自定义 API">
              <Textarea
                value={form.configText}
                onChange={(event) => setForm({ ...form, configText: event.target.value })}
                className="min-h-56 font-mono text-[11px] leading-5"
                spellCheck={false}
              />
            </Field>
            <div className="flex justify-end gap-2 border-t border-white/[0.065] pt-5">
              <Button variant="ghost" onClick={() => setOpen(false)}>取消</Button>
              <Button onClick={() => void save()} disabled={saving}>
                {saving ? <LoaderCircle className="size-4 animate-spin" /> : <Check className="size-4" />}
                {form.id ? "保存更改" : "保存并连接"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
