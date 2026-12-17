"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import {
  ArrowUpRight,
  Bot,
  CircleDot,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  Pencil,
  Plus,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  TriangleAlert
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Badge, Field, Input, Select } from "@/components/ui/primitives";
import type { AgentLlmProfilePublic } from "@/lib/agent/llm-config";
import {
  AGENT_LLM_PRESETS,
  AGENT_LLM_PROVIDER_KINDS,
  agentLlmProviderLabel,
  type AgentLlmProviderKind
} from "@/lib/agent/providers";
import { cn } from "@/lib/utils";

type ProfileForm = {
  presetId: string;
  name: string;
  provider: AgentLlmProviderKind;
  baseUrl: string;
  model: string;
  apiKey: string;
  clearApiKey: boolean;
  temperature: string;
  supportsVision: boolean;
  supportsAudio: boolean;
  isEnabled: boolean;
  isDefault: boolean;
};

const EMPTY_FORM: ProfileForm = {
  presetId: "",
  name: "",
  provider: "openai-compatible",
  baseUrl: "",
  model: "",
  apiKey: "",
  clearApiKey: false,
  temperature: "0.2",
  supportsVision: true,
  supportsAudio: false,
  isEnabled: true,
  isDefault: false
};

function profileTemperature(config: Record<string, unknown> | undefined): number {
  const value = Number(config?.temperature);
  return Number.isFinite(value) ? Math.min(2, Math.max(0, value)) : 0.2;
}

function formFromProfile(profile: AgentLlmProfilePublic): ProfileForm {
  const matchedPreset = AGENT_LLM_PRESETS.find(
    (preset) => preset.provider === profile.provider && preset.baseUrl === profile.baseUrl && preset.model === profile.model
  );
  return {
    presetId: matchedPreset?.id ?? "",
    name: profile.name,
    provider: profile.provider,
    baseUrl: profile.baseUrl,
    model: profile.model,
    apiKey: "",
    clearApiKey: false,
    temperature: String(profileTemperature(profile.config)),
    supportsVision: profile.config?.supportsVision !== false,
    supportsAudio: profile.config?.supportsAudio === true,
    isEnabled: profile.isEnabled,
    isDefault: profile.isDefault
  };
}

function sortProfiles(profiles: AgentLlmProfilePublic[]): AgentLlmProfilePublic[] {
  return [...profiles].sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    if (a.isEnabled !== b.isEnabled) return a.isEnabled ? -1 : 1;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

function baseUrlPlaceholder(provider: AgentLlmProviderKind): string {
  switch (provider) {
    case "anthropic":
      return "留空使用 Anthropic 官方端点";
    case "google":
      return "留空使用 Google 官方端点";
    case "ollama":
      return "http://127.0.0.1:11434";
    default:
      return "https://api.example.com/v1";
  }
}

function modelPlaceholder(provider: AgentLlmProviderKind): string {
  switch (provider) {
    case "anthropic":
      return "claude-sonnet-4-5";
    case "google":
      return "gemini-2.5-flash";
    case "ollama":
      return "qwen2.5vl:7b";
    default:
      return "gpt-4.1-mini";
  }
}

function OptionCard({
  checked,
  onChange,
  label,
  description,
  testId
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description: string;
  testId: string;
}) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 transition",
        checked
          ? "border-[var(--accent)]/25 bg-[var(--accent)]/[0.04]"
          : "border-white/[0.07] bg-white/[0.018] hover:border-white/[0.12]"
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        data-testid={testId}
        className="mt-0.5 size-3.5 shrink-0 accent-[var(--accent)]"
      />
      <span className="min-w-0">
        <span className="block text-[11px] font-medium text-[var(--muted-strong)]">{label}</span>
        <span className="mt-0.5 block text-[10px] leading-4 text-[var(--subtle)]">{description}</span>
      </span>
    </label>
  );
}

export function AgentSettingsClient({ initialProfiles }: { initialProfiles: AgentLlmProfilePublic[] }) {
  const [profiles, setProfiles] = useState<AgentLlmProfilePublic[]>(() => sortProfiles(initialProfiles));
  const [open, setOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<AgentLlmProfilePublic | null>(null);
  const [form, setForm] = useState<ProfileForm>({ ...EMPTY_FORM });
  const [saving, setSaving] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AgentLlmProfilePublic | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [hiddenBaseUrls, setHiddenBaseUrls] = useState<Set<string>>(() => new Set());
  const [showApiKey, setShowApiKey] = useState(false);

  const enabledProfiles = profiles.filter((profile) => profile.isEnabled);
  const effectiveProfile = enabledProfiles.find((profile) => profile.isDefault) ?? enabledProfiles[0] ?? null;
  const defaultProfile = profiles.find((profile) => profile.isDefault) ?? null;
  const enabledCount = enabledProfiles.length;
  const selectedPreset = AGENT_LLM_PRESETS.find((preset) => preset.id === form.presetId) ?? null;
  const editingHasKey = Boolean(editingProfile?.hasApiKey);
  const hasEffectiveKey = Boolean(form.apiKey.trim()) || (editingHasKey && !form.clearApiKey);
  const needsApiKey = form.provider !== "ollama";

  function updateForm(patch: Partial<ProfileForm>) {
    setForm((current) => ({ ...current, ...patch }));
  }

  function applySavedProfile(saved: AgentLlmProfilePublic) {
    setProfiles((current) => {
      const withDefaultsCleared = saved.isDefault
        ? current.map((item) => (item.id === saved.id ? item : { ...item, isDefault: false }))
        : current;
      const exists = withDefaultsCleared.some((item) => item.id === saved.id);
      const next = exists
        ? withDefaultsCleared.map((item) => (item.id === saved.id ? saved : item))
        : [...withDefaultsCleared, saved];
      return sortProfiles(next);
    });
  }

  async function reloadProfiles() {
    const response = await fetch("/api/agent/llm-profiles", { cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "读取配置列表失败");
    if (Array.isArray(data.profiles)) setProfiles(data.profiles as AgentLlmProfilePublic[]);
  }

  function openCreate() {
    setEditingProfile(null);
    setForm({ ...EMPTY_FORM, isDefault: profiles.length === 0 });
    setShowApiKey(false);
    setOpen(true);
  }

  function openEdit(profile: AgentLlmProfilePublic) {
    setEditingProfile(profile);
    setForm(formFromProfile(profile));
    setShowApiKey(false);
    setOpen(true);
  }

  function handleDialogOpenChange(nextOpen: boolean) {
    if (!nextOpen && saving) return;
    setOpen(nextOpen);
  }

  function handlePresetChange(presetId: string) {
    if (!presetId) {
      updateForm({ presetId: "" });
      return;
    }
    const preset = AGENT_LLM_PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    setForm((current) => {
      const autoName = !current.name.trim() || AGENT_LLM_PRESETS.some((item) => item.label === current.name);
      return {
        ...current,
        presetId: preset.id,
        name: autoName ? preset.label : current.name,
        provider: preset.provider,
        baseUrl: preset.baseUrl,
        model: preset.model,
        supportsVision: preset.supportsVision
      };
    });
  }

  function handleProviderChange(provider: AgentLlmProviderKind) {
    setForm((current) => {
      const previousPreset = AGENT_LLM_PRESETS.find((item) => item.id === current.presetId);
      const switchingPresetProvider = Boolean(previousPreset && previousPreset.provider !== provider);
      return {
        ...current,
        provider,
        presetId: switchingPresetProvider ? "" : current.presetId,
        baseUrl:
          switchingPresetProvider && current.baseUrl === previousPreset?.baseUrl ? "" : current.baseUrl
      };
    });
  }

  function handleClearApiKeyChange(checked: boolean) {
    setForm((current) => ({ ...current, clearApiKey: checked, apiKey: checked ? "" : current.apiKey }));
  }

  function toggleBaseUrl(id: string) {
    setHiddenBaseUrls((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const name = form.name.trim();
    const model = form.model.trim();
    const baseUrl = form.baseUrl.trim();
    if (!name) return toast.error("请填写配置名称");
    if (!model) return toast.error("请填写模型名称");
    if (form.provider === "openai-compatible" && !baseUrl) return toast.error("OpenAI 兼容服务需要填写 Base URL");
    if (baseUrl) {
      try {
        const parsed = new URL(baseUrl);
        if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("invalid protocol");
      } catch {
        return toast.error("Base URL 必须是有效的 http(s) 地址");
      }
    }
    let temperature = 0.2;
    if (form.temperature.trim() !== "") {
      temperature = Number(form.temperature);
      if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
        return toast.error("Temperature 需为 0 到 2 之间的数字");
      }
    }
    const payload: Record<string, unknown> = {
      name,
      provider: form.provider,
      baseUrl,
      model,
      config: {
        ...(editingProfile?.config ?? {}),
        temperature,
        supportsVision: form.supportsVision,
        supportsAudio: form.supportsAudio
      },
      isEnabled: form.isEnabled,
      isDefault: form.isDefault
    };
    if (form.apiKey.trim()) payload.apiKey = form.apiKey.trim();
    if (editingProfile && form.clearApiKey) payload.clearApiKey = true;

    setSaving(true);
    try {
      const response = await fetch(
        editingProfile ? `/api/agent/llm-profiles/${editingProfile.id}` : "/api/agent/llm-profiles",
        {
          method: editingProfile ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        }
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "保存失败");
      if (data.profile) {
        applySavedProfile(data.profile as AgentLlmProfilePublic);
      } else {
        void reloadProfiles().catch(() => undefined);
      }
      setOpen(false);
      toast.success(editingProfile ? "AI 助手配置已更新" : "AI 助手配置已添加");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  async function toggleEnabled(profile: AgentLlmProfilePublic) {
    if (pendingId) return;
    setPendingId(profile.id);
    try {
      const response = await fetch(`/api/agent/llm-profiles/${profile.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isEnabled: !profile.isEnabled })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "切换启用状态失败");
      if (data.profile) applySavedProfile(data.profile as AgentLlmProfilePublic);
      toast.success(profile.isEnabled ? `已停用「${profile.name}」` : `已启用「${profile.name}」`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "切换启用状态失败");
    } finally {
      setPendingId(null);
    }
  }

  async function setDefault(profile: AgentLlmProfilePublic) {
    if (pendingId || (profile.isDefault && profile.isEnabled)) return;
    setPendingId(profile.id);
    try {
      const response = await fetch(`/api/agent/llm-profiles/${profile.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isDefault: true, isEnabled: true })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "设为默认失败");
      if (data.profile) applySavedProfile(data.profile as AgentLlmProfilePublic);
      toast.success(
        profile.isEnabled ? `默认配置已切换为「${profile.name}」` : `已将「${profile.name}」设为默认并启用`
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "设为默认失败");
    } finally {
      setPendingId(null);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget || deleting) return;
    const target = deleteTarget;
    setDeleting(true);
    try {
      const response = await fetch(`/api/agent/llm-profiles/${target.id}`, { method: "DELETE" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "删除失败");
      setDeleteTarget(null);
      setProfiles((current) => current.filter((item) => item.id !== target.id));
      try {
        await reloadProfiles();
      } catch {
        // The deletion succeeded; keep the locally filtered list if the refresh fails.
      }
      toast.success(`已删除「${target.name}」`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "删除失败");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      <div className="mx-auto max-w-[1180px] px-5 pb-24 pt-7 sm:px-8 lg:px-10 lg:pb-12 lg:pt-9" data-testid="agent-settings-page">
        <header className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--accent)]">
              <Sparkles className="size-3.5" /> AI Assistant
            </div>
            <h1 className="text-3xl font-semibold tracking-[-0.045em]">AI 助手配置</h1>
            <p className="mt-1.5 text-sm text-[var(--muted)]">
              管理 Studio 节点编辑器中「AI 助手」使用的 LLM 服务。支持 OpenAI 兼容、Anthropic、Google Gemini 与 Ollama。
            </p>
          </div>
          <Button size="lg" onClick={openCreate} data-testid="agent-profile-add">
            <Plus className="size-4" /> 新增服务
          </Button>
        </header>

        <div className="mb-5 grid gap-3 md:grid-cols-3">
          <div className="panel rounded-2xl p-4" data-testid="agent-effective-profile">
            <div className="text-[10px] uppercase tracking-[0.12em] text-[var(--subtle)]">当前生效</div>
            {effectiveProfile ? (
              <>
                <div className="mt-2 flex items-center gap-2 text-sm font-medium">
                  <Star className="size-4 shrink-0 fill-[var(--accent)] text-[var(--accent)]" />
                  <span className="truncate" title={effectiveProfile.name}>{effectiveProfile.name}</span>
                </div>
                <div
                  className="mt-1 truncate text-[10px] text-[var(--subtle)]"
                  title={`${agentLlmProviderLabel(effectiveProfile.provider)} · ${effectiveProfile.model}`}
                >
                  {agentLlmProviderLabel(effectiveProfile.provider)} · {effectiveProfile.model}
                </div>
                <div className="mt-1 text-[10px] text-[var(--subtle)]">
                  {effectiveProfile.isDefault ? "节点编辑器默认使用" : "未指定默认，自动使用首个启用配置"}
                </div>
              </>
            ) : (
              <>
                <div className="mt-2 flex items-center gap-2 text-sm font-medium text-[var(--muted)]">
                  <CircleDot className="size-4" /> 尚未配置可用模型
                </div>
                <div className="mt-1 text-[10px] text-[var(--subtle)]">节点编辑器中的「AI 助手」暂不可用</div>
              </>
            )}
          </div>
          <div className="panel rounded-2xl p-4">
            <div className="text-[10px] uppercase tracking-[0.12em] text-[var(--subtle)]">已配置服务</div>
            <div className="mt-2 text-2xl font-semibold">{profiles.length}</div>
            <div className="mt-1 text-[10px] text-[var(--subtle)]">可独立编辑、启停或删除</div>
          </div>
          <div className="panel rounded-2xl p-4">
            <div className="text-[10px] uppercase tracking-[0.12em] text-[var(--subtle)]">已启用</div>
            <div className="mt-2 text-2xl font-semibold">{enabledCount}</div>
            <div className="mt-1 text-[10px] text-[var(--subtle)]">默认配置优先，其余作为回退</div>
          </div>
        </div>

        <section
          className="mb-5 flex flex-col gap-3 rounded-2xl border border-[var(--accent)]/15 bg-[var(--accent)]/[0.025] p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"
          data-testid="agent-studio-hint"
        >
          <div className="flex items-start gap-3">
            <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-[var(--accent)]/[0.08] text-[var(--accent)]">
              <Bot className="size-4" />
            </div>
            <div>
              <h2 className="text-xs font-semibold">在 Studio 节点编辑器中使用「AI 助手」</h2>
              <p className="mt-1 max-w-2xl text-[11px] leading-5 text-[var(--muted)]">
                打开任意工作流的 Studio 节点编辑器，在「AI 助手」中会自动使用此处默认启用的模型。首次使用前请先配置模型与密钥；
                API Key 只在服务端加密保存，不会返回浏览器。
              </p>
            </div>
          </div>
          <Button asChild variant="secondary" size="sm" className="shrink-0">
            <Link href="/projects">
              前往项目 <ArrowUpRight className="size-3.5" />
            </Link>
          </Button>
        </section>

        {defaultProfile && !defaultProfile.isEnabled ? (
          <div
            className="mb-4 flex items-start gap-2 rounded-xl border border-amber-400/15 bg-amber-400/[0.04] px-3 py-2 text-[11px] leading-5 text-amber-100/80"
            data-testid="agent-default-disabled-warning"
          >
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
            <span>
              默认配置「{defaultProfile.name}」已停用
              {effectiveProfile
                ? `，当前回退使用「${effectiveProfile.name}」。`
                : "，且没有其他已启用配置，AI 助手暂不可用。"}
            </span>
          </div>
        ) : null}

        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-xs font-semibold text-[var(--muted-strong)]">已配置的 LLM 服务</h2>
          <span className="text-[10px] text-[var(--subtle)]">
            {profiles.length} 个配置 · {enabledCount} 个启用
          </span>
        </div>

        {profiles.length ? (
          <div className="grid gap-3 md:grid-cols-2" data-testid="agent-profiles-list">
            {profiles.map((profile) => {
              const config = profile.config || {};
              const supportsVision = config.supportsVision !== false;
              const supportsAudio = config.supportsAudio === true;
              const revealed = !hiddenBaseUrls.has(profile.id);
              const pending = pendingId === profile.id;
              const isCurrentDefault = profile.isDefault && profile.isEnabled;
              return (
                <article
                  key={profile.id}
                  data-testid={`agent-profile-card-${profile.id}`}
                  data-profile-id={profile.id}
                  className={cn(
                    "panel group rounded-2xl p-5 transition",
                    isCurrentDefault &&
                      "border-[var(--accent)]/25 bg-[linear-gradient(135deg,rgba(198,255,74,.035),rgba(255,255,255,.008))]"
                  )}
                >
                  <div className="flex items-start gap-4">
                    <div className="grid size-11 shrink-0 place-items-center rounded-xl border border-white/[0.08] bg-white/[0.03] text-[var(--accent)]">
                      <Bot className="size-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="truncate text-sm font-medium" title={profile.name}>
                          {profile.name}
                        </h2>
                        {profile.isDefault ? (
                          <Badge className="badge-running">
                            <Star className="size-2.5 fill-current" /> 默认
                          </Badge>
                        ) : null}
                        {profile.isEnabled ? (
                          <Badge className="badge-success">已启用</Badge>
                        ) : (
                          <Badge className="badge-neutral">已停用</Badge>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-[var(--subtle)]">
                        <span>{agentLlmProviderLabel(profile.provider)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate font-mono" title={profile.model}>
                          {profile.model}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={profile.isEnabled}
                      aria-label={profile.isEnabled ? `停用「${profile.name}」` : `启用「${profile.name}」`}
                      title={profile.isEnabled ? "点击停用" : "点击启用"}
                      data-testid={`agent-profile-enabled-${profile.id}`}
                      disabled={pending}
                      onClick={() => void toggleEnabled(profile)}
                      className={cn(
                        "relative h-5 w-9 shrink-0 rounded-full border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/60 disabled:cursor-wait disabled:opacity-50",
                        profile.isEnabled
                          ? "border-[var(--accent)]/40 bg-[var(--accent)]/25"
                          : "border-white/[0.14] bg-white/[0.06]"
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "absolute top-[3px] size-3.5 rounded-full shadow transition-all",
                          profile.isEnabled
                            ? "left-[19px] bg-[var(--accent)]"
                            : "left-[3px] bg-[var(--subtle)]"
                        )}
                      />
                    </button>
                  </div>

                  <div className="mt-4 space-y-2 rounded-xl border border-white/[0.06] bg-black/15 p-3 text-[10px]">
                    <div className="flex items-start justify-between gap-4">
                      <span className="shrink-0 text-[var(--subtle)]">模型</span>
                      <span className="truncate font-mono text-[var(--muted-strong)]" title={profile.model}>
                        {profile.model}
                      </span>
                    </div>
                    <div className="flex items-start justify-between gap-4">
                      <span className="shrink-0 text-[var(--subtle)]">Base URL</span>
                      <span className="flex min-w-0 items-center gap-1">
                        <span
                          data-testid={`agent-profile-base-url-${profile.id}`}
                          className="truncate font-mono text-[var(--muted-strong)]"
                          title={revealed ? profile.baseUrl || "服务商默认端点" : "Base URL 已隐藏"}
                        >
                          {!profile.baseUrl ? "官方默认" : revealed ? profile.baseUrl : "••••••••••••"}
                        </span>
                        {profile.baseUrl ? (
                          <button
                            type="button"
                            onClick={() => toggleBaseUrl(profile.id)}
                            aria-label={revealed ? `隐藏「${profile.name}」的 Base URL` : `显示「${profile.name}」的 Base URL`}
                            aria-pressed={revealed}
                            title={revealed ? "隐藏 Base URL" : "显示 Base URL"}
                            data-testid={`agent-profile-base-url-toggle-${profile.id}`}
                            className="grid size-5 shrink-0 place-items-center rounded-md text-[var(--subtle)] transition hover:bg-white/[0.06] hover:text-white"
                          >
                            {revealed ? <EyeOff className="size-3" /> : <Eye className="size-3" />}
                          </button>
                        ) : null}
                      </span>
                    </div>
                    <div className="flex items-start justify-between gap-4">
                      <span className="shrink-0 text-[var(--subtle)]">密钥</span>
                      <span
                        className={cn(
                          "inline-flex items-center gap-1",
                          profile.hasApiKey ? "text-[var(--success)]" : "text-[var(--subtle)]"
                        )}
                      >
                        <LockKeyhole className="size-2.5" />
                        {profile.hasApiKey
                          ? "已保存（服务端加密）"
                          : profile.provider === "ollama"
                            ? "Ollama 无需密钥"
                            : "未设置"}
                      </span>
                    </div>
                    <div className="flex items-start justify-between gap-4">
                      <span className="shrink-0 text-[var(--subtle)]">参数</span>
                      <span className="flex flex-wrap items-center justify-end gap-1 text-[var(--muted)]">
                        <span className="rounded-md border border-white/[0.06] bg-white/[0.025] px-1.5 py-0.5 font-mono">
                          temperature {profileTemperature(config)}
                        </span>
                        {supportsVision ? (
                          <span className="rounded-md border border-white/[0.06] bg-white/[0.025] px-1.5 py-0.5">视觉</span>
                        ) : null}
                        {supportsAudio ? (
                          <span className="rounded-md border border-white/[0.06] bg-white/[0.025] px-1.5 py-0.5">音频</span>
                        ) : null}
                      </span>
                    </div>
                  </div>

                  {profile.isDefault && !profile.isEnabled ? (
                    <div className="mt-3 rounded-lg border border-amber-400/15 bg-amber-400/[0.04] px-3 py-2 text-[10px] leading-4 text-amber-100/80">
                      默认配置已停用，AI 助手会回退到其他已启用配置。
                    </div>
                  ) : null}

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.055] pt-3">
                    <button
                      type="button"
                      onClick={() => void setDefault(profile)}
                      disabled={pending || isCurrentDefault}
                      title={!isCurrentDefault && !profile.isEnabled ? "设为默认并启用" : undefined}
                      data-testid={`agent-profile-set-default-${profile.id}`}
                      className={cn(
                        "inline-flex items-center gap-1.5 text-[10px] transition disabled:cursor-default",
                        isCurrentDefault
                          ? "text-[var(--accent)]"
                          : "text-[var(--subtle)] hover:text-white disabled:opacity-60"
                      )}
                    >
                      {pending ? (
                        <LoaderCircle className="size-3 animate-spin" />
                      ) : (
                        <CircleDot className="size-3" />
                      )}
                      {isCurrentDefault ? "当前默认" : "设为默认"}
                    </button>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-8"
                        onClick={() => openEdit(profile)}
                        disabled={pending}
                        data-testid={`agent-profile-edit-${profile.id}`}
                      >
                        <Pencil className="size-3.5" /> 编辑
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-8 text-red-300 hover:bg-red-500/10 hover:text-red-200"
                        onClick={() => setDeleteTarget(profile)}
                        disabled={pending}
                        data-testid={`agent-profile-delete-${profile.id}`}
                      >
                        <Trash2 className="size-3.5" /> 删除
                      </Button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="panel grid min-h-[340px] place-items-center rounded-2xl text-center" data-testid="agent-profiles-empty">
            <div className="max-w-md p-8">
              <div className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl border border-white/[0.08] bg-white/[0.025]">
                <Bot className="size-5 text-[var(--subtle)]" />
              </div>
              <h2 className="text-sm font-medium">尚未配置 AI 助手模型</h2>
              <p className="mt-2 text-xs leading-5 text-[var(--subtle)]">
                从预设开始，填写模型与 API Key，即可在 Studio 节点编辑器中使用「AI 助手」。
              </p>
              <Button className="mt-5" onClick={openCreate} data-testid="agent-profile-add-empty">
                <Plus className="size-4" /> 新增服务
              </Button>
            </div>
          </div>
        )}

        <div className="mt-6 rounded-2xl border border-white/[0.065] bg-white/[0.018] p-5 text-[11px] leading-5 text-[var(--subtle)]">
          <ShieldCheck className="mr-1 inline size-3.5 text-[var(--success)]" />
          API Key 采用 AES-256-GCM 服务端加密保存；配置读取接口只返回 hasApiKey 标记，不会返回密钥明文。支持 OpenAI
          兼容、Anthropic、Google Gemini 与 Ollama。
        </div>
      </div>

      <Dialog open={open} onOpenChange={handleDialogOpenChange}>
        <DialogContent className="max-w-2xl">
          <form onSubmit={handleSave} data-testid="agent-profile-form" noValidate>
            <DialogTitle className="pr-8">{editingProfile ? "编辑 AI 助手配置" : "新增 AI 助手配置"}</DialogTitle>
            <DialogDescription>
              {editingProfile
                ? "修改后保存即生效；API Key 留空表示保留已保存的密钥。"
                : "从预设开始自动填充，或手动填写任意 OpenAI 兼容 / Anthropic / Google / Ollama 服务。"}
            </DialogDescription>

            <div className="mt-5">
              <Field label="服务预设" hint="选择后自动填充，可继续调整">
                <Select
                  value={form.presetId}
                  onChange={(event) => handlePresetChange(event.target.value)}
                  data-testid="agent-profile-preset"
                >
                  <option value="">不套用预设（手动填写）</option>
                  {AGENT_LLM_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label}
                    </option>
                  ))}
                </Select>
              </Field>
              {selectedPreset ? (
                <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-[var(--subtle)]">
                  <span>{selectedPreset.description}</span>
                  <span aria-hidden="true">·</span>
                  <span>{selectedPreset.requiresApiKey ? "通常需要 API Key" : "无需 API Key"}</span>
                  {selectedPreset.supportsVision ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>支持视觉</span>
                    </>
                  ) : null}
                </p>
              ) : (
                <p className="mt-1.5 text-[10px] text-[var(--subtle)]">
                  选择预设会自动填入 Provider、Base URL、模型与视觉能力建议。
                </p>
              )}
            </div>

            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <Field label="配置名称">
                <Input
                  value={form.name}
                  onChange={(event) => updateForm({ name: event.target.value })}
                  placeholder="例如：DeepSeek 生产账号"
                  autoComplete="off"
                  maxLength={100}
                  data-testid="agent-profile-name"
                />
              </Field>
              <Field label="服务商 / Provider">
                <Select
                  value={form.provider}
                  onChange={(event) => handleProviderChange(event.target.value as AgentLlmProviderKind)}
                  data-testid="agent-profile-provider"
                >
                  {AGENT_LLM_PROVIDER_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {agentLlmProviderLabel(kind)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field
                label="Base URL"
                hint={form.provider === "openai-compatible" ? "必填，兼容 /v1 接口" : "留空使用官方默认端点"}
                className="sm:col-span-2"
              >
                <Input
                  value={form.baseUrl}
                  onChange={(event) => updateForm({ baseUrl: event.target.value })}
                  placeholder={baseUrlPlaceholder(form.provider)}
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={500}
                  className="font-mono text-[11px]"
                  data-testid="agent-profile-base-url-input"
                />
              </Field>
              <Field label="模型 ID" hint="服务端实际请求的模型名称">
                <Input
                  value={form.model}
                  onChange={(event) => updateForm({ model: event.target.value })}
                  placeholder={modelPlaceholder(form.provider)}
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={200}
                  className="font-mono text-[11px]"
                  data-testid="agent-profile-model"
                />
              </Field>
              <Field label="Temperature（温度）" hint="0 – 2，默认 0.2">
                <Input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={2}
                  step={0.1}
                  value={form.temperature}
                  onChange={(event) => updateForm({ temperature: event.target.value })}
                  placeholder="0.2"
                  data-testid="agent-profile-temperature"
                />
              </Field>
              <div className="space-y-2 sm:col-span-2">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[12px] font-semibold text-[var(--muted-strong)]">API Key</span>
                  <span className="text-[10px] font-medium text-[var(--subtle)]">
                    {editingProfile && editingProfile.hasApiKey
                      ? "已保存密钥；留空表示保留原密钥"
                      : "只提交到服务端并加密保存，不会返回明文"}
                  </span>
                </div>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[var(--subtle)]" />
                  <Input
                    type={showApiKey ? "text" : "password"}
                    value={form.apiKey}
                    onChange={(event) => updateForm({ apiKey: event.target.value })}
                    disabled={form.clearApiKey}
                    placeholder={
                      form.clearApiKey
                        ? "保存后将清除已保存的密钥"
                        : editingProfile?.hasApiKey
                          ? "留空表示保留已保存的密钥"
                          : "输入服务商 API Key"
                    }
                    autoComplete="new-password"
                    spellCheck={false}
                    maxLength={2000}
                    className="pl-9 pr-11 font-mono text-[11px]"
                    data-testid="agent-profile-api-key"
                  />
                  {!form.clearApiKey ? (
                    <button
                      type="button"
                      onClick={() => setShowApiKey((visible) => !visible)}
                      aria-label={showApiKey ? "隐藏 API Key" : "显示 API Key"}
                      aria-pressed={showApiKey}
                      title={showApiKey ? "隐藏 API Key" : "显示 API Key"}
                      data-testid="agent-profile-api-key-toggle"
                      className="absolute right-1.5 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-lg text-[var(--subtle)] transition hover:bg-white/[0.06] hover:text-white"
                    >
                      {showApiKey ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                    </button>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {editingHasKey ? (
                    <label className="flex cursor-pointer items-center gap-1.5 text-[10px] text-[var(--muted)]">
                      <input
                        type="checkbox"
                        checked={form.clearApiKey}
                        onChange={(event) => handleClearApiKeyChange(event.target.checked)}
                        data-testid="agent-profile-clear-api-key"
                        className="size-3.5 accent-[var(--accent)]"
                      />
                      清除已保存的 API Key
                    </label>
                  ) : (
                    <span className="text-[10px] text-[var(--subtle)]">
                      {editingProfile ? "当前未保存 API Key" : "尚未保存 API Key"}
                    </span>
                  )}
                  {needsApiKey && !hasEffectiveKey ? (
                    <span className="inline-flex items-center gap-1 text-[10px] text-amber-200/80">
                      <TriangleAlert className="size-3" /> 服务商要求鉴权时需填写 API Key
                    </span>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="mt-5">
              <div className="mb-2 text-[11px] font-semibold text-[var(--muted-strong)]">模型能力与启用状态</div>
              <div className="grid gap-2 sm:grid-cols-2">
                <OptionCard
                  checked={form.supportsVision}
                  onChange={(checked) => updateForm({ supportsVision: checked })}
                  label="支持图像输入（视觉）"
                  description="允许 AI 助手向模型发送参考图"
                  testId="agent-profile-supports-vision"
                />
                <OptionCard
                  checked={form.supportsAudio}
                  onChange={(checked) => updateForm({ supportsAudio: checked })}
                  label="支持音频输入"
                  description="允许 AI 助手向模型发送音频"
                  testId="agent-profile-supports-audio"
                />
                <OptionCard
                  checked={form.isEnabled}
                  onChange={(checked) => updateForm({ isEnabled: checked })}
                  label="启用此配置"
                  description="停用后不会用于 AI 助手"
                  testId="agent-profile-enabled"
                />
                <OptionCard
                  checked={form.isDefault}
                  onChange={(checked) => updateForm({ isDefault: checked })}
                  label="设为默认配置"
                  description="节点编辑器优先使用默认且启用的模型"
                  testId="agent-profile-default"
                />
              </div>
            </div>

            <div className="mt-4 flex items-start gap-2 rounded-xl border border-white/[0.06] bg-white/[0.018] p-3 text-[10px] leading-4 text-[var(--subtle)]">
              <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-[var(--success)]" />
              <span>
                API Key 仅提交至服务端并以 AES-256-GCM 加密保存，保存后不会返回浏览器；编辑时留空表示保留原密钥，勾选「清除已保存的
                API Key」可移除。
              </span>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2 border-t border-white/[0.06] pt-4">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setOpen(false)}
                disabled={saving}
                data-testid="agent-profile-cancel"
              >
                取消
              </Button>
              <Button type="submit" disabled={saving} data-testid="agent-profile-save">
                {saving ? <LoaderCircle className="size-3.5 animate-spin" /> : null}
                {editingProfile ? "保存修改" : "保存配置"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !deleting) setDeleteTarget(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogTitle className="pr-8">删除 AI 助手配置</DialogTitle>
          <DialogDescription>
            确认删除「{deleteTarget?.name}」吗？此操作不可撤销。
            {deleteTarget?.isDefault ? " 若还有其他已启用配置，服务端会自动指定新的默认配置。" : ""}
          </DialogDescription>
          <div className="mt-5 flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setDeleteTarget(null)}
              disabled={deleting}
              data-testid="agent-profile-delete-cancel"
            >
              取消
            </Button>
            <Button
              type="button"
              variant="danger"
              onClick={() => void confirmDelete()}
              disabled={deleting}
              data-testid="agent-profile-delete-confirm"
            >
              {deleting ? <LoaderCircle className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
              确认删除
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
