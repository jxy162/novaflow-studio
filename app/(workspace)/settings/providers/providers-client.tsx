"use client";

import { useMemo, useState } from "react";
import {
  ArrowLeft,
  Box,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleDot,
  Copy,
  ExternalLink,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Webhook,
  X
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/primitives";
import type { ProviderModel, ProviderPublic, ProviderKind } from "@/lib/types";
import {
  PROVIDER_CATEGORIES,
  PROVIDER_PRESETS,
  getProviderModels,
  getProviderPreset,
  type ProviderPreset
} from "@/lib/provider-presets";
import { cn, formatDate } from "@/lib/utils";
import { endpointSummary, prepareProviderConfig, PROVIDER_PROTOCOLS } from "@/lib/providers/config";

const KIND_META: Record<ProviderKind, { label: string; color: string }> = {
  fal: { label: "fal.ai", color: "#f4c95d" },
  replicate: { label: "Replicate", color: "#56cfe1" },
  runway: { label: "Runway", color: "#b692ff" },
  custom: { label: "自定义 HTTP", color: "#c6ff4a" }
};

const CATEGORY_LABEL: Record<string, string> = {
  official: "官方服务",
  models: "模型预设",
  custom: "自定义"
};

type ProviderForm = {
  id?: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  apiKey: string;
  notes: string;
  category: string;
  presetId: string;
  websiteUrl: string;
  modelsUrl: string;
  defaultModel: string;
  models: ProviderModel[];
  configText: string;
  isDefault: boolean;
};

const EMPTY_FORM: ProviderForm = {
  name: "",
  kind: "fal",
  baseUrl: "",
  apiKey: "",
  notes: "",
  category: "custom",
  presetId: "",
  websiteUrl: "",
  modelsUrl: "",
  defaultModel: "",
  models: [],
  configText: "{}",
  isDefault: false
};

function formFromPreset(preset: ProviderPreset): ProviderForm {
  return {
    name: preset.name,
    kind: preset.kind,
    baseUrl: preset.baseUrl,
    apiKey: "",
    notes: "",
    category: preset.category,
    presetId: preset.id,
    websiteUrl: preset.websiteUrl,
    modelsUrl: String(preset.config.modelsUrl || ""),
    defaultModel: String(preset.config.defaultModel || preset.models.find((model) => model.recommended)?.id || preset.models[0]?.id || ""),
    models: structuredClone(preset.models),
    configText: JSON.stringify(preset.config, null, 2),
    isDefault: false
  };
}

export function ProvidersClient({ initialProviders }: { initialProviders: ProviderPublic[] }) {
  const [providers, setProviders] = useState(initialProviders);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"preset" | "form">("preset");
  const [presetSearch, setPresetSearch] = useState("");
  const [presetCategory, setPresetCategory] = useState("all");
  const [preset, setPreset] = useState<ProviderPreset | null>(null);
  const [form, setForm] = useState<ProviderForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [discovered, setDiscovered] = useState<ProviderModel[]>([]);
  const [selectedDiscovered, setSelectedDiscovered] = useState<Set<string>>(new Set());
  const [discoverSearch, setDiscoverSearch] = useState("");
  const [discoverSource, setDiscoverSource] = useState("");

  const parsedConfig = useMemo<Record<string, unknown>>(() => {
    try {
      const value = JSON.parse(form.configText || "{}");
      return value && typeof value === "object" && !Array.isArray(value) ? value : {};
    } catch {
      return {};
    }
  }, [form.configText]);

  const mediaInputValue = useMemo<Record<string, unknown>>(() => {
    const value = parsedConfig.mediaInput;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  }, [parsedConfig]);

  function updateMediaInput(patch: Record<string, unknown>) {
    setForm((current) => {
      let base: Record<string, unknown> = {};
      try {
        const value = JSON.parse(current.configText || "{}");
        if (value && typeof value === "object" && !Array.isArray(value)) base = value;
      } catch {}
      const media = base.mediaInput && typeof base.mediaInput === "object" && !Array.isArray(base.mediaInput)
        ? (base.mediaInput as Record<string, unknown>)
        : {};
      return { ...current, configText: JSON.stringify({ ...base, mediaInput: { ...media, ...patch } }, null, 2) };
    });
  }

  function updateAdvancedConfig(patch: Record<string, unknown>) {
    setForm((current) => {
      let base: Record<string, unknown> = {};
      try {
        const value = JSON.parse(current.configText || "{}");
        if (value && typeof value === "object" && !Array.isArray(value)) base = value;
      } catch {}
      return { ...current, configText: JSON.stringify({ ...base, ...patch }, null, 2) };
    });
  }

  function deriveCustomUrls() {
    const base = form.baseUrl.trim().replace(/\/+$/, "");
    if (!base) return toast.error("请先填写 Base URL");
    let current: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(form.configText || "{}");
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) current = parsed;
    } catch {}
    const prepared = prepareProviderConfig("custom", base, {
      ...current,
      protocol: current.protocol || "auto",
      apiBaseUrl: base
    });
    if (prepared.error) return toast.error(prepared.error);
    setForm((value) => ({
      ...value,
      modelsUrl: String(prepared.config.modelsUrl || value.modelsUrl || ""),
      configText: JSON.stringify(prepared.config, null, 2)
    }));
    const summary = endpointSummary(prepared.config, form.defaultModel);
    const imageUrl = (summary.image as { createUrl?: string } | undefined)?.createUrl || "";
    const videoUrl = (summary.video as { createUrl?: string } | undefined)?.createUrl || "";
    toast.success(
      `已识别协议：${prepared.protocol || "generic-http"}${imageUrl ? "，图片端点已补齐" : ""}${videoUrl ? "，视频端点已补齐" : ""}`
    );
  }

  function endpointConfig(kind: "image" | "video") {
    const value = parsedConfig[kind];
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  }

  function updateEndpoint(kind: "image" | "video", patch: Record<string, unknown>) {
    updateAdvancedConfig({ [kind]: { ...endpointConfig(kind), ...patch } });
  }

  function updateAuth(patch: Record<string, unknown>) {
    const auth = parsedConfig.auth && typeof parsedConfig.auth === "object" && !Array.isArray(parsedConfig.auth)
      ? (parsedConfig.auth as Record<string, unknown>)
      : {};
    updateAdvancedConfig({ auth: { ...auth, ...patch } });
  }

  const defaultProvider = providers.find((provider) => provider.isDefault) || providers[0] || null;
  const totalModels = providers.reduce((sum, provider) => sum + getProviderModels(provider.config).length, 0);
  const filteredProviders = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return providers.filter((provider) => {
      const categoryMatch = category === "all" || provider.category === category;
      const models = getProviderModels(provider.config);
      const searchMatch =
        !needle ||
        provider.name.toLowerCase().includes(needle) ||
        provider.notes.toLowerCase().includes(needle) ||
        models.some((model) => `${model.name} ${model.id}`.toLowerCase().includes(needle));
      return categoryMatch && searchMatch;
    });
  }, [category, providers, search]);
  const presets = useMemo(() => {
    const needle = presetSearch.trim().toLowerCase();
    return [...PROVIDER_PRESETS]
      .sort((a, b) => (a.category === "custom" ? -1 : b.category === "custom" ? 1 : 0))
      .filter((item) => {
        const categoryMatch = presetCategory === "all" || item.category === presetCategory;
        const searchMatch =
          !needle ||
          `${item.name} ${item.shortName} ${item.description} ${item.kind} ${item.models.map((model) => `${model.name} ${model.id}`).join(" ")}`
            .toLowerCase()
            .includes(needle);
        return categoryMatch && searchMatch;
      });
  }, [presetCategory, presetSearch]);

  async function loadProviders() {
    const response = await fetch("/api/providers", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "读取模型服务失败");
    setProviders(data.providers);
    return data.providers as ProviderPublic[];
  }

  function resetDiscovery() {
    setDiscovered([]);
    setSelectedDiscovered(new Set());
    setDiscoverSearch("");
    setDiscoverSource("");
  }

  function openCreate() {
    setPreset(null);
    setForm(EMPTY_FORM);
    setStep("preset");
    setPresetSearch("");
    setPresetCategory("all");
    resetDiscovery();
    setOpen(true);
  }

  function choosePreset(item: ProviderPreset) {
    setPreset(item);
    setForm({ ...formFromPreset(item), isDefault: providers.length === 0 });
    resetDiscovery();
    setStep("form");
  }

  function openEdit(provider: ProviderPublic) {
    const storedPreset = getProviderPreset(String(provider.config.presetId || ""));
    const { defaultModel, models, presetId, websiteUrl, ...advanced } = provider.config;
    setPreset(storedPreset);
    resetDiscovery();
    setForm({
      id: provider.id,
      name: provider.name,
      kind: provider.kind,
      baseUrl: provider.baseUrl || "",
      apiKey: "",
      notes: provider.notes,
      category: provider.category,
      presetId: String(presetId || ""),
      websiteUrl: String(websiteUrl || ""),
      modelsUrl: String(provider.config.modelsUrl || ""),
      defaultModel: String(defaultModel || getProviderModels(provider.config)[0]?.id || ""),
      models: getProviderModels(provider.config),
      configText: JSON.stringify(advanced, null, 2),
      isDefault: provider.isDefault
    });
    setStep("form");
    setOpen(true);
  }

  async function fetchRemoteModels() {
    let advanced: Record<string, unknown>;
    try {
      advanced = JSON.parse(form.configText || "{}");
      if (!advanced || typeof advanced !== "object" || Array.isArray(advanced)) throw new Error();
    } catch {
      return toast.error("高级配置必须是合法 JSON 对象");
    }
    setDiscovering(true);
    resetDiscovery();
    try {
      const response = await fetch("/api/providers/discover-models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          providerId: form.id,
          kind: form.kind,
          baseUrl: form.baseUrl.trim() || null,
          apiKey: form.apiKey.trim() || undefined,
          config: {
            ...advanced,
            modelsUrl: form.modelsUrl.trim() || undefined,
            websiteUrl: form.websiteUrl.trim() || undefined
          }
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "拉取模型列表失败");
      const fetched = data.models as ProviderModel[];
      setDiscovered(fetched);
      setSelectedDiscovered(new Set(fetched.map((model) => model.id)));
      setDiscoverSource(String(data.sourceUrl || ""));
      setForm((current) => ({ ...current, modelsUrl: String(data.sourceUrl || current.modelsUrl) }));
      toast.success(`获取到 ${fetched.length} 个模型`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "拉取模型列表失败");
    } finally {
      setDiscovering(false);
    }
  }

  function importDiscoveredModels() {
    const selected = discovered.filter((model) => selectedDiscovered.has(model.id));
    if (!selected.length) return toast.error("请至少选择一个模型");
    const existing = new Map(form.models.map((model) => [model.id, model]));
    for (const model of selected) {
      if (!existing.has(model.id)) existing.set(model.id, model);
    }
    const models = [...existing.values()];
    setForm({
      ...form,
      models,
      defaultModel: form.defaultModel || selected.find((model) => model.recommended)?.id || selected[0].id
    });
    resetDiscovery();
    toast.success(`已导入 ${selected.length} 个模型`);
  }

  async function saveProvider() {
    if (!form.name.trim()) return toast.error("请填写配置名称");
    if (!form.id && !form.apiKey.trim()) return toast.error("请填写 API Key");
    let advanced: Record<string, unknown>;
    try {
      advanced = JSON.parse(form.configText || "{}");
      if (!advanced || typeof advanced !== "object" || Array.isArray(advanced)) throw new Error();
    } catch {
      return toast.error("高级配置必须是合法 JSON 对象");
    }
    const prepared = prepareProviderConfig(form.kind, form.baseUrl, advanced);
    if (prepared.error) return toast.error(prepared.error);
    advanced = prepared.config;
    const config = {
      ...advanced,
      presetId: form.presetId || undefined,
      websiteUrl: form.websiteUrl || undefined,
      modelsUrl: form.modelsUrl.trim() || undefined,
      defaultModel: form.defaultModel || form.models[0]?.id || "",
      models: form.models
    };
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
          notes: form.notes.trim(),
          category: form.category,
          isDefault: form.isDefault,
          config
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "保存失败");
      await loadProviders();
      toast.success(form.id ? "模型配置已更新" : "模型配置已添加");
      setOpen(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  async function setDefault(provider: ProviderPublic) {
    if (provider.isDefault) return;
    try {
      const response = await fetch(`/api/providers/${provider.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isDefault: true })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "切换失败");
      await loadProviders();
      toast.success(`默认模型配置已切换为「${provider.name}」`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "切换失败");
    }
  }

  async function duplicateProvider(provider: ProviderPublic) {
    try {
      const response = await fetch(`/api/providers/${provider.id}/duplicate`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "复制失败");
      await loadProviders();
      toast.success("已创建配置副本");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "复制失败");
    }
  }

  async function moveProvider(provider: ProviderPublic, direction: -1 | 1) {
    const index = providers.findIndex((item) => item.id === provider.id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= providers.length) return;
    const reordered = [...providers];
    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
    setProviders(reordered.map((item, sortIndex) => ({ ...item, sortIndex })));
    try {
      const response = await fetch("/api/providers/reorder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: reordered.map((item) => item.id) })
      });
      if (!response.ok) throw new Error((await response.json()).error || "排序失败");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "排序失败");
      await loadProviders();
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
      if (!response.ok) throw new Error((await response.json()).error || "删除失败");
      setDeleteId(null);
      await loadProviders();
      toast.success("模型配置已删除");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "删除失败");
    }
  }

  return (
    <>
      <div className="mx-auto max-w-[1320px] px-5 pb-24 pt-7 sm:px-8 lg:px-10 lg:pb-12 lg:pt-9">
        <header className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--accent)]">
              <Sparkles className="size-3.5" /> Provider profiles
            </div>
            <h1 className="text-3xl font-semibold tracking-[-0.045em]">模型配置</h1>
            <p className="mt-1.5 text-sm text-[var(--muted)]">预设模板、配置档案、模型目录与默认服务一键切换。</p>
          </div>
          <Button size="lg" onClick={openCreate}><Plus className="size-4" /> 添加配置</Button>
        </header>

        <div className="mb-5 grid gap-3 md:grid-cols-3">
          <div className="panel rounded-2xl p-4">
            <div className="text-[10px] uppercase tracking-[0.12em] text-[var(--subtle)]">当前默认</div>
            <div className="mt-2 flex items-center gap-2 text-sm font-medium"><Star className="size-4 fill-[var(--accent)] text-[var(--accent)]" />{defaultProvider?.name || "尚未配置"}</div>
            <div className="mt-1 text-[10px] text-[var(--subtle)]">新建视频节点时自动使用</div>
          </div>
          <div className="panel rounded-2xl p-4">
            <div className="text-[10px] uppercase tracking-[0.12em] text-[var(--subtle)]">配置档案</div>
            <div className="mt-2 text-2xl font-semibold">{providers.length}</div>
            <div className="mt-1 text-[10px] text-[var(--subtle)]">可独立编辑、复制和排序</div>
          </div>
          <div className="panel rounded-2xl p-4">
            <div className="text-[10px] uppercase tracking-[0.12em] text-[var(--subtle)]">可用模型</div>
            <div className="mt-2 text-2xl font-semibold">{totalModels}</div>
            <div className="mt-1 text-[10px] text-[var(--subtle)]">来自所有配置的模型目录</div>
          </div>
        </div>

        <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex gap-1 overflow-x-auto rounded-xl border border-white/[0.075] bg-white/[0.018] p-1">
            {PROVIDER_CATEGORIES.map((item) => (
              <button key={item.id} onClick={() => setCategory(item.id)} className={cn("h-9 shrink-0 whitespace-nowrap rounded-lg px-3 text-[11px] font-medium transition", category === item.id ? "bg-white/[0.09] text-white" : "text-[var(--subtle)] hover:text-white")}>
                {item.label}
              </button>
            ))}
          </div>
          <div className="relative w-full lg:max-w-sm">
            <Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[var(--subtle)]" />
            <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索配置或模型 ID" className="pl-9" />
          </div>
        </div>

        {filteredProviders.length ? (
          <div className="grid gap-3 md:grid-cols-2">
            {filteredProviders.map((provider, index) => {
              const meta = KIND_META[provider.kind];
              const models = getProviderModels(provider.config);
              const defaultModel = String(provider.config.defaultModel || models[0]?.id || "");
              const websiteUrl = String(provider.config.websiteUrl || "");
              const modelsUrl = String(provider.config.modelsUrl || "");
              return (
                <article key={provider.id} className={cn("panel group rounded-2xl p-5 transition", provider.isDefault && "border-[var(--accent)]/25 bg-[linear-gradient(135deg,rgba(198,255,74,.035),rgba(255,255,255,.008))]")}>
                  <div className="flex items-start gap-4">
                    <div className="grid size-11 shrink-0 place-items-center rounded-xl border text-sm font-semibold" style={{ borderColor: `${meta.color}26`, background: `${meta.color}0f`, color: meta.color }}>
                      {provider.kind === "custom" ? <Webhook className="size-5" /> : provider.name.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="truncate text-sm font-medium">{provider.name}</h2>
                        {provider.isDefault ? <Badge className="badge-running"><Star className="size-2.5 fill-current" /> 默认</Badge> : null}
                        <Badge className="badge-neutral">{CATEGORY_LABEL[provider.category] || provider.category}</Badge>
                        {websiteUrl ? <a href={websiteUrl} target="_blank" rel="noreferrer" className="text-[var(--subtle)] transition hover:text-[var(--accent)]" title="打开官网"><ExternalLink className="size-3.5" /></a> : null}
                      </div>
                      <div className="mt-1 text-[10px] text-[var(--subtle)]">{meta.label} · {models.length} 个模型</div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button onClick={() => void moveProvider(provider, -1)} disabled={index === 0} className="grid size-7 place-items-center rounded-lg text-[var(--subtle)] hover:bg-white/[0.05] hover:text-white disabled:opacity-20" title="上移"><ChevronUp className="size-3.5" /></button>
                      <button onClick={() => void moveProvider(provider, 1)} disabled={index === filteredProviders.length - 1} className="grid size-7 place-items-center rounded-lg text-[var(--subtle)] hover:bg-white/[0.05] hover:text-white disabled:opacity-20" title="下移"><ChevronDown className="size-3.5" /></button>
                    </div>
                  </div>

                  {provider.notes ? <p className="mt-4 line-clamp-2 text-[11px] leading-5 text-[var(--muted)]">{provider.notes}</p> : null}
                  {provider.configError ? <div className="mt-3 rounded-lg border border-red-400/20 bg-red-400/[0.05] px-3 py-2 text-[10px] leading-4 text-red-200">{provider.configError}</div> : null}
                  {provider.endpointErrors?.image || provider.endpointErrors?.video ? (
                    <div className="mt-2 rounded-lg border border-amber-400/15 bg-amber-400/[0.04] px-3 py-2 text-[9px] leading-4 text-amber-100/80">
                      {provider.endpointErrors?.image ? <div>图片端点：{provider.endpointErrors.image}</div> : null}
                      {provider.endpointErrors?.video ? <div>视频端点：{provider.endpointErrors.video}</div> : null}
                    </div>
                  ) : null}

                  <div className="mt-4 space-y-2 rounded-xl border border-white/[0.06] bg-black/15 p-3 text-[10px]">
                    <div className="flex justify-between gap-4"><span className="text-[var(--subtle)]">默认模型</span><span className="truncate font-mono text-[var(--muted-strong)]" title={defaultModel || "未设置"}>{defaultModel || "未设置"}</span></div>
                    <div className="flex justify-between gap-4"><span className="text-[var(--subtle)]">Base URL</span><span className="truncate font-mono text-[var(--muted-strong)]" title={provider.baseUrl || "官方默认"}>{provider.baseUrl || "官方默认"}</span></div>
                    <div className="flex justify-between gap-4"><span className="text-[var(--subtle)]">协议</span><span className="truncate font-mono text-[var(--muted-strong)]" title={String(provider.protocol || provider.config.protocol || provider.kind)}>{String(provider.protocol || provider.config.protocol || provider.kind)}</span></div>
                    <div className="flex justify-between gap-4"><span className="text-[var(--subtle)]">模型列表</span><span className="truncate font-mono text-[var(--muted-strong)]" title={modelsUrl || "服务商默认 /models"}>{modelsUrl || "服务商默认 /models"}</span></div>
                    <div className="flex justify-between gap-4"><span className="text-[var(--subtle)]">密钥</span><span className="inline-flex items-center gap-1 text-[var(--success)]"><LockKeyhole className="size-2.5" /> {provider.hasSecret ? "已加密" : "未设置"}</span></div>
                  </div>

                  {models.length ? (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {models.slice(0, 3).map((model) => <span key={model.id} className="rounded-md border border-white/[0.06] bg-white/[0.025] px-2 py-1 text-[10px] text-[var(--muted-strong)]" title={model.id}>{model.name}</span>)}
                      {models.length > 3 ? <span className="px-1 py-1 text-[10px] text-[var(--muted)]">+{models.length - 3}</span> : null}
                    </div>
                  ) : null}

                  <div className="mt-4 flex items-center justify-between border-t border-white/[0.055] pt-3">
                    <button onClick={() => void setDefault(provider)} className={cn("inline-flex items-center gap-1.5 text-[10px] transition", provider.isDefault ? "text-[var(--accent)]" : "text-[var(--subtle)] hover:text-white")}>
                      <CircleDot className="size-3" />{provider.isDefault ? "当前默认配置" : "设为默认"}
                    </button>
                    <div className="flex items-center gap-1">
                      <Button variant="ghost" size="icon" className="size-8" onClick={() => void duplicateProvider(provider)} title="复制配置"><Copy className="size-3.5" /></Button>
                      <Button variant="ghost" size="icon" className="size-8" onClick={() => openEdit(provider)} title="编辑"><Pencil className="size-3.5" /></Button>
                      <Button variant={deleteId === provider.id ? "danger" : "ghost"} size="sm" className="h-8" onClick={() => void remove(provider)}>{deleteId === provider.id ? "确认删除" : <Trash2 className="size-3.5" />}</Button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="panel grid min-h-[380px] place-items-center rounded-2xl text-center">
            <div className="max-w-md p-8">
              <div className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl border border-white/[0.08] bg-white/[0.025]"><Box className="size-5 text-[var(--subtle)]" /></div>
              <h2 className="text-sm font-medium">{providers.length ? "没有匹配的配置" : "从预设创建第一份模型配置"}</h2>
              <p className="mt-2 text-xs leading-5 text-[var(--subtle)]">预设会自动填写协议、端点和模型目录，通常只需要补充 API Key。</p>
              <Button className="mt-5" onClick={openCreate}><Plus className="size-4" /> 添加模型配置</Button>
            </div>
          </div>
        )}

        <div className="mt-6 rounded-2xl border border-white/[0.065] bg-white/[0.018] p-5 text-[11px] leading-5 text-[var(--subtle)]">
          <ShieldCheck className="mr-1 inline size-3.5 text-[var(--success)]" />
          配置参考 CC Switch 的 Provider Profile 方案：预设模板负责协议和端点，配置档案负责密钥与模型目录，默认配置可在不改动工作流的情况下切换；API Key 仍使用 AES-256-GCM 加密存储。
        </div>
      </div>

      <Dialog open={open} onOpenChange={(value) => { setOpen(value); if (!value) setStep("preset"); }}>
        <DialogContent className={step === "preset" ? "max-w-4xl" : "max-w-3xl"}>
          {step === "preset" ? (
            <>
              <DialogTitle>选择配置预设</DialogTitle>
              <DialogDescription>像 CC Switch 一样先选官方或模型预设，再填写密钥。找不到合适项时使用自定义 HTTP。</DialogDescription>
              <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex gap-1 overflow-x-auto">
                  {PROVIDER_CATEGORIES.map((item) => <button key={item.id} onClick={() => setPresetCategory(item.id)} className={cn("h-9 shrink-0 whitespace-nowrap rounded-lg px-3 text-[11px] font-medium transition", presetCategory === item.id ? "bg-white/[0.09] text-white" : "text-[var(--subtle)] hover:text-white")}>{item.label}</button>)}
                </div>
                <div className="relative sm:w-64"><Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[var(--subtle)]" /><Input value={presetSearch} onChange={(event) => setPresetSearch(event.target.value)} placeholder="搜索预设或模型" className="pl-9" /></div>
              </div>
              <div className="scrollbar-thin mt-4 grid max-h-[58vh] gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                {presets.map((item) => (
                  <button key={item.id} onClick={() => choosePreset(item)} className="group relative rounded-xl border border-white/[0.075] bg-white/[0.018] p-4 text-left transition hover:border-[var(--accent)]/35 hover:bg-white/[0.035]">
                    <div className="flex items-start gap-3">
                      <div className="grid size-9 shrink-0 place-items-center rounded-lg text-xs font-semibold" style={{ background: `${item.color}12`, color: item.color }}>{item.shortName.slice(0, 1)}</div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2"><span className="text-xs font-medium">{item.name}</span><Badge className="badge-neutral">{CATEGORY_LABEL[item.category]}</Badge></div>
                        <p className="mt-1.5 text-[10px] leading-4 text-[var(--subtle)]">{item.description}</p>
                        <div className="mt-2 flex items-center gap-2 text-[10px] text-[var(--muted)]"><span>{item.kind}</span><span>·</span><span>{item.models.length} 个模型</span>{item.category === "custom" ? <span>· 自定义协议</span> : null}</div>
                      </div>
                      <ChevronRight className="mt-2 size-4 text-[var(--subtle)] transition group-hover:translate-x-0.5 group-hover:text-[var(--accent)]" />
                    </div>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              <div className="mb-2 flex items-center justify-between">
                <div>
                  <DialogTitle>{form.id ? "编辑模型配置" : "配置档案"}</DialogTitle>
                  <DialogDescription>{preset ? preset.description : "自定义模型服务配置"}</DialogDescription>
                </div>
                <Button variant="ghost" size="sm" onClick={() => setStep("preset")}><ArrowLeft className="size-3.5" /> 更换预设</Button>
              </div>
              {preset ? <div className="mt-4 flex items-center gap-3 rounded-xl border border-white/[0.07] bg-white/[0.025] p-3"><div className="grid size-8 place-items-center rounded-lg text-xs font-semibold" style={{ background: `${preset.color}12`, color: preset.color }}>{preset.shortName.slice(0, 1)}</div><div className="flex-1"><div className="text-xs font-medium">{preset.name}</div><div className="text-[10px] text-[var(--muted)]">{preset.kind} · {preset.baseUrl || "自定义端点"}</div></div>{preset.websiteUrl ? <a href={preset.websiteUrl} target="_blank" rel="noreferrer" className="text-[var(--subtle)] hover:text-white"><ExternalLink className="size-3.5" /></a> : null}</div> : null}

              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <Field label="配置名称"><Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="例如：fal 生产账号" /></Field>
                <Field label="Base URL" hint="可被预设覆盖"><Input value={form.baseUrl} onChange={(event) => setForm({ ...form, baseUrl: event.target.value })} placeholder={form.kind === "custom" ? "自定义协议中配置" : "官方默认"} /></Field>
                <Field label="官网地址" hint="控制台 / 文档"><div className="relative"><ExternalLink className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[var(--subtle)]" /><Input value={form.websiteUrl} onChange={(event) => setForm({ ...form, websiteUrl: event.target.value })} placeholder="https://..." className="pl-9" /></div></Field>
                <Field label="API Key" hint={form.id ? "留空保持不变" : "必填"}><div className="relative"><KeyRound className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[var(--subtle)]" /><Input type="password" value={form.apiKey} onChange={(event) => setForm({ ...form, apiKey: event.target.value })} placeholder={form.id ? "••••••••（已保存）" : "输入服务商 API Key"} className="pl-9" /></div></Field>
                <Field label="默认模型"><Select value={form.defaultModel} onChange={(event) => setForm({ ...form, defaultModel: event.target.value })}><option value="">请选择</option>{form.models.map((model) => <option key={model.id} value={model.id}>{model.name}</option>)}{form.defaultModel && !form.models.some((model) => model.id === form.defaultModel) ? <option value={form.defaultModel}>{form.defaultModel}</option> : null}</Select></Field>
                <Field label="备注" className="sm:col-span-2"><Input value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} placeholder="账号、套餐、用途或额度说明" /></Field>
                <Field label="模型列表 API" hint="留空使用服务商默认" className="sm:col-span-2"><Input value={form.modelsUrl} onChange={(event) => setForm({ ...form, modelsUrl: event.target.value })} placeholder="https://api.example.com/v1/models" className="font-mono text-[10px]" /></Field>
              </div>

              {form.kind === "custom" ? (
                <div className="mt-5 rounded-2xl border border-[#ff8a65]/20 bg-[#ff8a65]/[0.025] p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-[#ffb38f]">通用模型协议</div>
                      <p className="mt-1 max-w-2xl text-[10px] leading-4 text-[var(--subtle)]">
                        图片与视频分别配置。留空时由系统按协议、Base URL 和模型 ID 自动补齐；手动填写的值优先。所有字段也可在下方高级 JSON 中编辑。
                      </p>
                    </div>
                    <Button variant="secondary" size="sm" onClick={deriveCustomUrls}>系统自动补齐</Button>
                  </div>

                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <Field label="协议" hint="auto 会按域名识别">
                      <Select value={String(parsedConfig.protocol || "auto")} onChange={(event) => updateAdvancedConfig({ protocol: event.target.value })}>
                        {PROVIDER_PROTOCOLS.map((value) => <option key={value} value={value}>{value}</option>)}
                      </Select>
                    </Field>
                    <Field label="API Base URL" hint="用于模型列表与自动推导">
                      <Input value={String(parsedConfig.apiBaseUrl || form.baseUrl || "")} onChange={(event) => updateAdvancedConfig({ apiBaseUrl: event.target.value })} placeholder="https://provider.example.com/v1" className="font-mono text-[10px]" />
                    </Field>
                  </div>

                  {(["image", "video"] as const).map((mediaKind) => {
                    const endpoint = endpointConfig(mediaKind);
                    const title = mediaKind === "image" ? "图片生成" : "视频生成";
                    return (
                      <div key={mediaKind} className="mt-4 rounded-xl border border-white/[0.07] bg-black/15 p-3">
                        <div className="mb-3 flex items-center justify-between gap-2">
                          <div className="text-[10px] font-semibold text-[var(--muted-strong)]">{title}端点</div>
                          <label className="flex items-center gap-1.5 text-[9px] text-[var(--subtle)]">
                            <input type="checkbox" checked={endpoint.enabled !== false} onChange={(event) => updateEndpoint(mediaKind, { enabled: event.target.checked })} className="accent-[var(--accent)]" />
                            启用
                          </label>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <Field label="创建任务 URL" className="sm:col-span-2">
                            <Input value={String(endpoint.createUrl || "")} onChange={(event) => updateEndpoint(mediaKind, { createUrl: event.target.value })} placeholder={mediaKind === "image" ? "https://.../images/generations" : "https://.../videos/generations"} className="font-mono text-[10px]" />
                          </Field>
                          <Field label="状态查询 URL" className="sm:col-span-2" hint="支持 {{id}}，留空表示同步返回">
                            <Input value={String(endpoint.statusUrl || "")} onChange={(event) => updateEndpoint(mediaKind, { statusUrl: event.target.value })} placeholder="https://.../tasks/{{id}}" className="font-mono text-[10px]" />
                          </Field>
                          <Field label="任务 ID 路径"><Input value={String(endpoint.idPath || "")} onChange={(event) => updateEndpoint(mediaKind, { idPath: event.target.value })} placeholder="output.task_id / data.id" className="font-mono text-[10px]" /></Field>
                          <Field label="状态字段路径"><Input value={String(endpoint.statusPath || "")} onChange={(event) => updateEndpoint(mediaKind, { statusPath: event.target.value })} placeholder="output.task_status / data.status" className="font-mono text-[10px]" /></Field>
                          <Field label="结果 URL 路径" className="sm:col-span-2" hint="逗号分隔，按顺序尝试">
                            <Input
                              value={Array.isArray(endpoint.resultUrlPaths) ? endpoint.resultUrlPaths.join(", ") : Array.isArray(parsedConfig[`${mediaKind}ResultUrlPaths`]) ? (parsedConfig[`${mediaKind}ResultUrlPaths`] as unknown[]).join(", ") : ""}
                              onChange={(event) => updateEndpoint(mediaKind, { resultUrlPaths: event.target.value.split(",").map((item) => item.trim()).filter(Boolean) })}
                              placeholder={mediaKind === "image" ? "data.0.url, output.results.0.url" : "output.video_url, data.video_url"}
                              className="font-mono text-[10px]"
                            />
                          </Field>
                          <Field label="创建方法"><Select value={String(endpoint.createMethod || "POST")} onChange={(event) => updateEndpoint(mediaKind, { createMethod: event.target.value })}><option value="POST">POST</option><option value="GET">GET</option></Select></Field>
                          <Field label="状态方法"><Select value={String(endpoint.statusMethod || "GET")} onChange={(event) => updateEndpoint(mediaKind, { statusMethod: event.target.value })}><option value="GET">GET</option><option value="POST">POST</option></Select></Field>
                          <Field label="成功状态" hint="逗号分隔"><Input value={Array.isArray(endpoint.successValues) ? endpoint.successValues.join(", ") : "succeeded, SUCCEEDED"} onChange={(event) => updateEndpoint(mediaKind, { successValues: event.target.value.split(",").map((item) => item.trim()).filter(Boolean) })} className="font-mono text-[10px]" /></Field>
                          <Field label="失败状态" hint="逗号分隔"><Input value={Array.isArray(endpoint.failureValues) ? endpoint.failureValues.join(", ") : "failed, FAILED, cancelled"} onChange={(event) => updateEndpoint(mediaKind, { failureValues: event.target.value.split(",").map((item) => item.trim()).filter(Boolean) })} className="font-mono text-[10px]" /></Field>
                        </div>
                      </div>
                    );
                  })}

                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <Field label="认证方式">
                      <Select value={String((parsedConfig.auth as Record<string, unknown> | undefined)?.type || parsedConfig.authType || "bearer")} onChange={(event) => updateAuth({ type: event.target.value })}>
                        <option value="bearer">Bearer</option>
                        <option value="header">自定义 Header</option>
                        <option value="query">Query 参数</option>
                        <option value="none">不认证</option>
                      </Select>
                    </Field>
                    <Field label="认证 Header"><Input value={String((parsedConfig.auth as Record<string, unknown> | undefined)?.header || parsedConfig.authHeader || "Authorization")} onChange={(event) => updateAuth({ header: event.target.value })} placeholder="Authorization" className="font-mono text-[10px]" /></Field>
                    <Field label="认证前缀"><Input value={String((parsedConfig.auth as Record<string, unknown> | undefined)?.prefix ?? parsedConfig.authPrefix ?? "Bearer ")} onChange={(event) => updateAuth({ prefix: event.target.value })} placeholder="Bearer " className="font-mono text-[10px]" /></Field>
                    <Field label="Query 参数名"><Input value={String((parsedConfig.auth as Record<string, unknown> | undefined)?.queryParam || parsedConfig.authQueryParam || "api_key")} onChange={(event) => updateAuth({ queryParam: event.target.value })} className="font-mono text-[10px]" /></Field>
                    <Field label="轮询间隔（秒）"><Input type="number" min={1} max={60} value={Number(parsedConfig.pollIntervalSeconds) || 3} onChange={(event) => updateAdvancedConfig({ pollIntervalSeconds: Number(event.target.value) })} /></Field>
                    <Field label="超时（秒）"><Input type="number" min={30} max={7200} value={Number(parsedConfig.timeoutSeconds) || 1800} onChange={(event) => updateAdvancedConfig({ timeoutSeconds: Number(event.target.value) })} /></Field>
                  </div>
                </div>
              ) : null}

              <div className="mt-5">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <div><div className="text-xs font-medium text-[var(--muted-strong)]">模型目录</div><div className="mt-0.5 text-[10px] text-[var(--muted)]">可从服务商实时拉取，再选择导入档案</div></div>
                  <div className="flex gap-2">
                    <Button variant="secondary" size="sm" onClick={() => void fetchRemoteModels()} disabled={discovering}>{discovering ? <LoaderCircle className="size-3 animate-spin" /> : <Webhook className="size-3" />}拉取模型列表</Button>
                    <Button variant="subtle" size="sm" onClick={() => setForm({ ...form, models: [...form.models, { id: "", name: "", mode: "unknown", defaultDuration: 5, aspectRatio: "16:9", resolution: "720p" }] })}><Plus className="size-3" /> 手动添加</Button>
                  </div>
                </div>
                {discovered.length ? (
                  <div className="mb-3 rounded-xl border border-[var(--accent)]/15 bg-[var(--accent)]/[0.025] p-3">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <div><div className="text-[10px] font-medium text-[var(--accent)]">已获取 {discovered.length} 个模型</div><div className="mt-0.5 max-w-xl truncate font-mono text-[8px] text-[var(--subtle)]">{discoverSource}</div></div>
                      <div className="flex gap-2">
                        <Button variant="ghost" size="sm" onClick={() => setSelectedDiscovered(new Set(discovered.map((model) => model.id)))}>全选</Button>
                        <Button size="sm" onClick={importDiscoveredModels}><Plus className="size-3" /> 导入 {selectedDiscovered.size} 个</Button>
                      </div>
                    </div>
                    <div className="relative mt-3"><Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[var(--subtle)]" /><Input value={discoverSearch} onChange={(event) => setDiscoverSearch(event.target.value)} placeholder="筛选获取到的模型" className="pl-9" /></div>
                    <div className="scrollbar-thin mt-2 grid max-h-44 gap-1.5 overflow-y-auto sm:grid-cols-2">
                      {discovered.filter((model) => !discoverSearch.trim() || `${model.id} ${model.name}`.toLowerCase().includes(discoverSearch.trim().toLowerCase())).map((model) => {
                        const selected = selectedDiscovered.has(model.id);
                        const exists = form.models.some((item) => item.id === model.id);
                        return (
                          <button key={model.id} type="button" disabled={exists} onClick={() => { const next = new Set(selectedDiscovered); if (selected) next.delete(model.id); else next.add(model.id); setSelectedDiscovered(next); }} className={cn("flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition", exists ? "border-white/[0.04] opacity-40" : selected ? "border-[var(--accent)]/25 bg-[var(--accent)]/[0.04]" : "border-white/[0.06] bg-black/10 hover:border-white/[0.12]")}>
                            <span className={cn("grid size-4 shrink-0 place-items-center rounded border", selected || exists ? "border-[var(--accent)] bg-[var(--accent)] text-black" : "border-white/[0.12]")}>{selected || exists ? <Check className="size-2.5" /> : null}</span>
                            <span className="min-w-0"><span className="block truncate text-[9px] text-[var(--muted-strong)]">{model.name}</span><span className="block truncate font-mono text-[8px] text-[var(--subtle)]">{model.id}</span></span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
                <div className="scrollbar-thin max-h-[32vh] space-y-2 overflow-y-auto pr-1">
                  {form.models.map((model, index) => (
                    <div key={index} className="rounded-xl border border-white/[0.065] bg-white/[0.018] p-3">
                      <div className="flex items-center gap-2">
                        <Input value={model.id} onChange={(event) => setForm({ ...form, models: form.models.map((item, i) => i === index ? { ...item, id: event.target.value } : item) })} placeholder="模型 ID，例如 fal-ai/..." className="font-mono text-[10px]" />
                        <button onClick={() => setForm({ ...form, models: form.models.filter((_, i) => i !== index) })} className="grid size-8 shrink-0 place-items-center rounded-lg text-[var(--subtle)] hover:bg-red-500/[0.08] hover:text-red-400"><X className="size-3.5" /></button>
                      </div>
                      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                        <Input value={model.name} onChange={(event) => setForm({ ...form, models: form.models.map((item, i) => i === index ? { ...item, name: event.target.value } : item) })} placeholder="显示名称" />
                        <Select value={model.mode || "unknown"} onChange={(event) => setForm({ ...form, models: form.models.map((item, i) => i === index ? { ...item, mode: event.target.value as ProviderModel["mode"] } : item) })}><option value="unknown">未识别 / 手动指定</option><option value="both">文生 / 图生视频</option><option value="text-to-video">文生视频</option><option value="image-to-video">图生视频</option><option value="text-to-image">文生图片</option><option value="image-to-image">图生图片</option><option value="image-both">文生 / 图生图片</option><option value="text">文本 / Agent</option><option value="audio">音频</option></Select>
                        <Input type="number" min={1} max={60} value={model.defaultDuration || 5} onChange={(event) => setForm({ ...form, models: form.models.map((item, i) => i === index ? { ...item, defaultDuration: Number(event.target.value) } : item) })} placeholder="秒" />
                        <button onClick={() => setForm({ ...form, models: form.models.map((item, i) => i === index ? { ...item, recommended: !item.recommended } : item) })} className={cn("rounded-xl border px-2 text-[10px] transition", model.recommended ? "border-[var(--accent)]/25 bg-[var(--accent)]/[0.05] text-[var(--accent)]" : "border-white/[0.08] text-[var(--subtle)]")}><Star className={cn("mr-1 inline size-3", model.recommended && "fill-current")} />推荐</button>
                      </div>
                    </div>
                  ))}
                  {!form.models.length ? <div className="rounded-xl border border-dashed border-white/[0.08] px-4 py-8 text-center text-[10px] text-[var(--subtle)]">暂无模型，可从节点中手动输入模型 ID，或添加模型档案。</div> : null}
                </div>
              </div>

              {form.kind === "custom" ? (
                <div className="mt-5 rounded-xl border border-white/[0.065] bg-white/[0.018] p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="text-[11px] font-medium text-[var(--muted-strong)]">媒体输入</div>
                      <div className="mt-1 text-[9px] leading-4 text-[var(--subtle)]">本地参考图在发送给模型前如何处理。阿里云 / Token Plan 的 wan 系列自动使用 base64。</div>
                    </div>
                    <Select
                      value={String(mediaInputValue.mode || "auto")}
                      onChange={(event) => updateMediaInput({ mode: event.target.value })}
                      className="w-44"
                    >
                      <option value="auto">自动选择</option>
                      <option value="base64">内联 base64</option>
                      <option value="public-url">公网 URL</option>
                      <option value="dashscope-upload">DashScope 临时上传</option>
                      <option value="passthrough">原样透传</option>
                    </Select>
                  </div>
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    <Field label="公网媒体根地址" hint="publicBaseUrl，可选">
                      <Input
                        value={String(mediaInputValue.publicBaseUrl || "")}
                        onChange={(event) => updateMediaInput({ publicBaseUrl: event.target.value })}
                        placeholder="https://media.example.com"
                        className="font-mono text-[10px]"
                      />
                    </Field>
                    <Field label="最大内联大小 (MB)" hint="默认 20">
                      <Input
                        type="number"
                        min={1}
                        max={512}
                        value={String(mediaInputValue.maxInlineMb || 20)}
                        onChange={(event) => updateMediaInput({ maxInlineMb: Number(event.target.value) })}
                        className="font-mono text-[10px]"
                      />
                    </Field>
                  </div>
                  {String(mediaInputValue.mode || "auto") === "dashscope-upload" ? (
                    <div className="mt-3">
                      <Field label="上传策略地址" hint="留空则按服务商自动推断；Token Plan 请使用 base64 或公网 URL">
                        <Input
                        value={String(mediaInputValue.uploadPolicyUrl || "")}
                        onChange={(event) => updateMediaInput({ uploadPolicyUrl: event.target.value })}
                        placeholder="https://dashscope.aliyuncs.com/api/v1/uploads"
                        className="font-mono text-[10px]"
                        />
                      </Field>
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="mt-5"><Field label="高级配置（JSON）" hint="fieldMap / 轮询 / 自定义 API"><Textarea value={form.configText} onChange={(event) => setForm({ ...form, configText: event.target.value })} className="min-h-40 font-mono text-[10px] leading-5" spellCheck={false} /></Field></div>
              <label className="mt-4 flex cursor-pointer items-center gap-2 text-[11px] text-[var(--muted)]"><input type="checkbox" checked={form.isDefault} onChange={(event) => setForm({ ...form, isDefault: event.target.checked })} className="size-3.5 accent-[var(--accent)]" />保存后设为默认模型配置</label>

              <div className="mt-5 flex justify-end gap-2 border-t border-white/[0.065] pt-5">
                <Button variant="ghost" onClick={() => setOpen(false)}>取消</Button>
                <Button onClick={() => void saveProvider()} disabled={saving}>{saving ? <LoaderCircle className="size-4 animate-spin" /> : <Check className="size-4" />}{form.id ? "保存配置" : "添加配置"}</Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
