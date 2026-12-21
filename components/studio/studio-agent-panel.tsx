"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Film,
  Image as ImageIcon,
  LoaderCircle,
  Plus,
  Send,
  Sparkles,
  TriangleAlert,
  Video,
  Volume2,
  WandSparkles,
  X
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { WorkflowGraph } from "@/lib/types";
import type { StoryboardPromptMode, StoryboardShot, StoryboardSummary } from "@/lib/storyboard";
import { StoryboardProposal, type StoryboardProposalMetadata } from "./storyboard-proposal";
import type { StudioAsset } from "./types";

export type AgentSolutionItem = {
  id: string;
  ordinal: number;
  title: string;
  summary: string;
  highlights: string[];
  graph: WorkflowGraph;
  baseVersion: number;
  status: "proposed" | "applied" | "dismissed" | string;
  createdAt?: string;
  storyboard?: { title: string; description: string; shots: StoryboardShot[] } | null;
  storyboardId?: string | null;
};

type AgentMessageItem = {
  id: string;
  role: "user" | "assistant" | string;
  content: string;
  metadata?: StoryboardProposalMetadata;
  createdAt?: string;
  solutions?: AgentSolutionItem[];
};

type AgentConversationSummary = {
  id: string;
  title: string;
  updatedAt?: string;
  createdAt?: string;
};

type Availability = {
  loaded: boolean;
  available: boolean;
  label?: string;
};

const QUICK_PROMPTS = [
  "根据当前节点补全一条可执行的成片流程",
  "优化当前剪辑时间轴的节奏和转场",
  "为当前视频流程增加 3D 运镜设计",
  "把人物定义与白模站位加入当前视频生成节点"
];

const STORYBOARD_SAMPLE = [
  "# 雨夜追踪 分镜表",
  "",
  "| 镜号 | 景别 | 运镜 | 时长(秒) | 画面描述 | 台词 | 人物 | 白模 |",
  "| --- | --- | --- | ---: | --- | --- | --- | --- |",
  "| 01 | 远景 | 推镜 | 5 | 雨夜天台，霓虹倒影，林夏撑伞走入画面 | 林夏：终于到了。 | 林夏、周屿 | 天台对峙 |",
  "| 02 | 中景 | 固定 | 4 | 林夏在左、周屿在右，隔着一盏旧灯对视 | 周屿：你迟到了。 | 林夏、周屿 | 天台对峙 |"
].join("\n");

function formatWhen(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
}

function assetIcon(kind: string) {
  if (kind === "image") return ImageIcon;
  if (kind === "audio") return Volume2;
  return Video;
}

export function StudioAgentPanel({
  open,
  onClose,
  workflowId,
  version,
  getGraph,
  assets,
  canEdit,
  onApplySolution,
  initialMode = "workflow",
  initialStoryboardId = null
}: {
  open: boolean;
  onClose: () => void;
  workflowId: string;
  version: number;
  getGraph: () => WorkflowGraph;
  assets: StudioAsset[];
  canEdit: boolean;
  onApplySolution: (solution: AgentSolutionItem) => Promise<boolean>;
  initialMode?: "workflow" | "storyboard";
  initialStoryboardId?: string | null;
}) {
  const [conversations, setConversations] = useState<AgentConversationSummary[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AgentMessageItem[]>([]);
  const [workflowRequirement, setWorkflowRequirement] = useState("");
  const [storyboardRequirement, setStoryboardRequirement] = useState("");
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([]);
  const [assetPickerOpen, setAssetPickerOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [availability, setAvailability] = useState<Availability>({ loaded: false, available: true });
  const [mode, setMode] = useState<"workflow" | "storyboard">(initialMode);
  const requirement = mode === "storyboard" ? storyboardRequirement : workflowRequirement;
  const setRequirement = mode === "storyboard" ? setStoryboardRequirement : setWorkflowRequirement;
  const [storyboardSource, setStoryboardSource] = useState<"existing" | "paste">(initialStoryboardId ? "existing" : "paste");
  const [storyboards, setStoryboards] = useState<StoryboardSummary[]>([]);
  const [storyboardListError, setStoryboardListError] = useState<string | null>(null);
  const [listRefresh, setListRefresh] = useState(0);
  const [promptMode, setPromptMode] = useState<StoryboardPromptMode>("missing");
  const [sourceCollapsed, setSourceCollapsed] = useState(false);
  const [storyboardsLoading, setStoryboardsLoading] = useState(false);
  const [selectedStoryboardId, setSelectedStoryboardId] = useState(initialStoryboardId || "");
  const [storyboardMarkdown, setStoryboardMarkdown] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const loadedOnceRef = useRef(false);
  const busy = loading || loadingHistory || Boolean(applyingId);
  const selectedBoard = storyboards.find((item) => item.id === selectedStoryboardId);
  const hasModel = !availability.loaded || availability.available;
  const effectiveMode = hasModel ? promptMode : "local";
  const needsPrompts = storyboardSource === "paste" || !selectedBoard || selectedBoard.promptCount < selectedBoard.shotCount;
  const usesModel = effectiveMode === "rewrite" || (effectiveMode === "missing" && needsPrompts);

  async function loadConversation(id: string) {
    setError(null);
    setLoadingHistory(true);
    try {
      const response = await fetch(`/api/workflows/${workflowId}/agent?conversationId=${encodeURIComponent(id)}`, {
        cache: "no-store"
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "读取历史对话失败");
      setMessages(Array.isArray(data.messages) ? data.messages : []);
      setSourceCollapsed(true);
      setConversationId(id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "读取历史对话失败");
    } finally {
      setLoadingHistory(false);
    }
  }

  async function loadConversations() {
    setLoadingHistory(true);
    try {
      const response = await fetch(`/api/workflows/${workflowId}/agent`, { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "读取对话历史失败");
      const list: AgentConversationSummary[] = Array.isArray(data.conversations) ? data.conversations : [];
      setConversations(list);
      // Deep-linked storyboard conversions should start a fresh conversation;
      // otherwise submitting would append to an unrelated previous thread and
      // its already-applied proposals would appear above the new result.
      if (list.length && !conversationId && !initialStoryboardId && initialMode !== "storyboard") {
        await loadConversation(list[0].id);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "读取对话历史失败");
    } finally {
      setLoadingHistory(false);
    }
  }

  useEffect(() => {
    if (!open || loadedOnceRef.current) return;
    loadedOnceRef.current = true;
    void loadConversations();
    void fetch("/api/agent/availability", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return null;
        return response.json();
      })
      .then((data) => {
        if (!data) return;
        const label = data.defaultProfile ? `${data.defaultProfile.name} · ${data.defaultProfile.model}` : undefined;
        setAvailability({ loaded: true, available: Boolean(data.available), label });
      })
      .catch(() => setAvailability({ loaded: true, available: true }));
  }, [open, workflowId]);

  useEffect(() => {
    if (!open) return;
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages, loading, open]);

  useEffect(() => {
    if (!open) setAssetPickerOpen(false);
  }, [open]);

  useEffect(() => {
    if (!open || mode !== "storyboard" || storyboardSource !== "existing") return;
    const controller = new AbortController();
    setStoryboardsLoading(true);
    setStoryboardListError(null);
    void fetch("/api/storyboards?view=summary&limit=200", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "读取分镜表失败");
        if (!controller.signal.aborted) setStoryboards(data.storyboards);
      })
      .catch(() => {
        if (!controller.signal.aborted) setStoryboardListError("读取分镜表失败");
      })
      .finally(() => {
        if (!controller.signal.aborted) setStoryboardsLoading(false);
      });
    return () => controller.abort();
  }, [mode, open, storyboardSource, listRefresh]);

  async function submit(event?: React.FormEvent) {
    event?.preventDefault();
    const text = requirement.trim();
    const isStoryboard = mode === "storyboard";
    const chosenStoryboardId = storyboardSource === "existing" ? selectedStoryboardId.trim() : "";
    const markdown = storyboardSource === "paste" ? storyboardMarkdown.trim() : "";
    if (busy || !canEdit) return;
    if (isStoryboard && chosenStoryboardId && (storyboardsLoading || storyboardListError || !selectedBoard?.shotCount)) return;
    if (!isStoryboard && (!text || (availability.loaded && !availability.available))) return;
    if (isStoryboard && !chosenStoryboardId && !markdown) {
      setError("请选择一份已有分镜表，或粘贴分镜 Markdown 内容");
      return;
    }
    setLoading(true);
    if (isStoryboard) setSourceCollapsed(true);
    setError(null);
    try {
      const response = await fetch(
        isStoryboard ? `/api/workflows/${workflowId}/agent/storyboard?view=compact` : `/api/workflows/${workflowId}/agent`,
        {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          isStoryboard
            ? {
                ...(chosenStoryboardId ? { storyboardId: chosenStoryboardId } : { storyboardMarkdown: markdown }),
                ...(text && usesModel ? { requirement: text } : {}),
                promptMode: effectiveMode,
                version,
                ...(conversationId ? { conversationId } : {})
              }
            : {
                requirement: text,
                graph: getGraph(),
                version,
                ...(conversationId ? { conversationId } : {}),
                ...(selectedAssetIds.length ? { assetIds: selectedAssetIds } : {})
              }
        )
        }
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || (isStoryboard ? "AI 助手转化分镜失败" : "AI 助手生成方案失败"));
      const nextConversation: AgentConversationSummary | undefined = data.conversation;
      if (nextConversation?.id) {
        setConversationId(nextConversation.id);
        setConversations((current) => {
          const rest = current.filter((item) => item.id !== nextConversation.id);
          return [nextConversation, ...rest];
        });
      }
      const userMessage: AgentMessageItem = data.userMessage || {
        id: `local-user-${Date.now()}`,
        role: "user",
        content: text
      };
      const assistantMessage: AgentMessageItem = {
        ...(data.message || { id: `local-assistant-${Date.now()}`, role: "assistant", content: "" }),
        role: "assistant",
        solutions: data.solutions ?? data.message?.solutions ?? []
      };
      setMessages((current) => [...current, userMessage, assistantMessage]);
      setRequirement("");
      if (!isStoryboard) setSelectedAssetIds([]);
      setAssetPickerOpen(false);
    } catch (cause) {
      if (isStoryboard) setSourceCollapsed(false);
      const message = cause instanceof Error ? cause.message : "AI 助手生成方案失败";
      setError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  }

  async function applySolution(solution: AgentSolutionItem) {
    if (busy || !canEdit) return;
    setApplyingId(solution.id);
    setError(null);
    try {
      const applied = await onApplySolution(solution);
      if (!applied) throw new Error("方案已载入画布，但保存失败；请检查版本或网络后重试保存");
      const statusResponse = await fetch(`/api/agent/solutions/${solution.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "applied" })
      });
      const statusData = await statusResponse.json().catch(() => ({}));
      if (!statusResponse.ok) {
        throw new Error(`画布已保存，方案同步失败。${statusData.error || "请重试"}`);
      }
      const savedSolution = (statusData.solution || {}) as Partial<AgentSolutionItem>;
      const storyboardId = savedSolution.storyboardId ?? solution.storyboardId ?? null;
      if (storyboardId) setListRefresh((value) => value + 1);
      setMessages((current) =>
        current.map((message) => ({
          ...message,
          solutions: message.solutions?.map((item) =>
            item.id === solution.id
              ? { ...item, status: savedSolution.status || "applied", storyboardId: storyboardId || item.storyboardId || null }
              : item
          )
        }))
      );
      toast.success(
        storyboardId
          ? `已应用「${solution.title}」并同步分镜表，可继续调整或点击运行`
          : `已应用「${solution.title}」，可继续调整或点击运行`
      );
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "应用方案失败";
      setError(message);
      toast.error(message);
    } finally {
      setApplyingId(null);
    }
  }

  function newConversation() {
    setConversationId(null);
    setMessages([]);
    setSourceCollapsed(false);
    setError(null);
    setWorkflowRequirement("");
    setStoryboardRequirement("");
    setSelectedAssetIds([]);
    setAssetPickerOpen(false);
  }

  function toggleAsset(assetId: string) {
    setSelectedAssetIds((current) => {
      if (current.includes(assetId)) return current.filter((id) => id !== assetId);
      if (current.length >= 6) {
        toast.info("最多同时关联 6 个素材");
        return current;
      }
      return [...current, assetId];
    });
  }

  if (!open) return null;

  const selectedAssets = assets.filter((asset) => selectedAssetIds.includes(asset.id));
  const disabled =
    busy || !canEdit || (mode === "workflow" && !hasModel);
  const storyboardReady =
    mode === "storyboard" &&
    (storyboardSource === "existing"
      ? !storyboardsLoading && !storyboardListError && Boolean(selectedBoard?.shotCount)
      : Boolean(storyboardMarkdown.trim()));
  const submitDisabled =
    disabled || (mode === "storyboard" ? !storyboardReady : !requirement.trim());

  return (
    <aside
      className="absolute bottom-3 right-3 top-3 z-40 flex w-[min(440px,calc(100%-24px))] flex-col overflow-hidden rounded-2xl border border-white/[0.12] bg-[#0d0f12]/97 text-xs shadow-[0_32px_120px_rgba(0,0,0,.7)] backdrop-blur-2xl"
      aria-label="AI 助手"
      data-studio-agent=""
      data-testid="studio-agent-panel"
    >
      <div className="flex shrink-0 items-center gap-2.5 border-b border-white/[0.07] px-4 py-3">
        <div className="grid size-8 place-items-center rounded-xl bg-[var(--accent)]/[0.1] text-[var(--accent)]">
          <Bot className="size-4.5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-[12px] font-semibold">
            AI 助手
          </div>
          <div className="mt-0.5 truncate text-[9px] text-[var(--subtle)]">
            {availability.label ? availability.label : "读取画布与素材，生成可选方案，由你决定是否应用"}
          </div>
        </div>
        <button
          type="button"
          onClick={newConversation}
          disabled={busy}
          className="grid size-7 place-items-center rounded-lg text-[var(--subtle)] transition hover:bg-white/[0.05] hover:text-white"
          title="新对话"
          aria-label="新对话"
        >
          <Plus className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={onClose}
          className="grid size-7 place-items-center rounded-lg text-[var(--subtle)] transition hover:bg-white/[0.05] hover:text-white"
          title="关闭 AI 助手"
          aria-label="关闭 AI 助手"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="flex shrink-0 gap-1 border-b border-white/[0.055] px-4 py-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => { setMode("workflow"); setError(null); }}
          className={cn(
            "flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[10.5px] font-medium transition",
            mode === "workflow"
              ? "bg-white/[0.075] text-white"
              : "text-[var(--subtle)] hover:bg-white/[0.035] hover:text-[var(--muted-strong)]"
          )}
          data-testid="agent-mode-workflow"
        >
          <WandSparkles className="size-3" /> 工作流方案
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => { setMode("storyboard"); setSourceCollapsed(false); setError(null); }}
          className={cn(
            "flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[10.5px] font-medium transition",
            mode === "storyboard"
              ? "bg-[var(--accent)]/[0.12] text-[var(--accent)]"
              : "text-[var(--subtle)] hover:bg-white/[0.035] hover:text-[var(--muted-strong)]"
          )}
          data-testid="agent-mode-storyboard"
        >
          <Film className="size-3" /> 分镜成片
        </button>
      </div>

      {conversations.length > 0 ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-white/[0.055] px-4 py-2">
          <span className="shrink-0 text-[9px] text-[var(--subtle)]">历史对话</span>
          <select
            value={conversationId || ""}
            onChange={(event) => {
              const next = event.target.value;
              if (!next) {
                newConversation();
                return;
              }
              void loadConversation(next);
            }}
            className="min-w-0 flex-1 rounded-md border border-white/[0.07] bg-white/[0.025] px-2 py-1 text-[10px] text-[var(--muted-strong)] outline-none"
            aria-label="历史对话"
            disabled={busy}
          >
            <option value="">新对话</option>
            {conversations.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title || "未命名对话"} · {formatWhen(item.updatedAt)}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <div ref={scrollRef} className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {!messages.length && !loadingHistory ? (
          <div className="flex min-h-full flex-col justify-center">
            {mode === "workflow" ? (
              <>
                <div className="mx-auto grid size-12 place-items-center rounded-2xl border border-[var(--accent)]/15 bg-[var(--accent)]/[0.06] text-[var(--accent)]">
                  <Sparkles className="size-5" />
                </div>
                <h3 className="mt-4 text-center text-sm font-semibold">描述目标，生成多套方案</h3>
                <p className="mx-auto mt-2 max-w-[320px] text-center text-[11px] leading-5 text-[var(--subtle)]">
                  助手会读取当前画布、节点目录、可用模型、人物定义与白模设计，返回 2–3 个可执行方案；你选择后才会应用到画布。
                </p>
                <div className="mt-5 flex flex-col gap-2">
                  {QUICK_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => setRequirement(prompt)}
                      className="rounded-xl border border-white/[0.06] bg-white/[0.018] px-3 py-2.5 text-left text-[11px] leading-5 text-[var(--muted)] transition hover:border-[var(--accent)]/20 hover:bg-[var(--accent)]/[0.04] hover:text-[var(--text)]"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className="mx-auto grid size-12 place-items-center rounded-2xl border border-[var(--accent)]/20 bg-[var(--accent)]/[0.06] text-[var(--accent)]">
                  <Film className="size-5" />
                </div>
                <h3 className="mt-4 text-center text-sm font-semibold">从分镜生成工作流</h3>
                <p className="mx-auto mt-2 max-w-[330px] text-center text-[11px] leading-5 text-[var(--subtle)]">
                  选择分镜表或粘贴 Markdown。默认保留已有提示词，你可以先逐镜核对，再把方案应用到画布。
                </p>
                <div className="mt-5 flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => { setStoryboardSource("paste"); setStoryboardMarkdown(STORYBOARD_SAMPLE); setRequirement("雨夜霓虹、电影感写实风格，镜头节奏克制"); }}
                    className="rounded-xl border border-[var(--accent)]/20 bg-[var(--accent)]/[0.055] px-3 py-2.5 text-left text-[11px] leading-5 text-[var(--muted-strong)] transition hover:bg-[var(--accent)]/[0.09]"
                  >
                    试用两镜示例《雨夜追踪》
                  </button>
                  <Link href="/storyboards" className="rounded-xl border border-white/[0.06] bg-white/[0.018] px-3 py-2.5 text-[11px] text-[var(--muted)] transition hover:border-white/[0.14] hover:text-white">
                    导入或编辑分镜表 ↗
                  </Link>
                </div>
              </>
            )}
          </div>
        ) : null}

        {loadingHistory ? (
          <div className="flex items-center justify-center gap-2 py-8 text-[11px] text-[var(--subtle)]">
            <LoaderCircle className="size-4 animate-spin" /> 读取历史对话…
          </div>
        ) : null}

        <div className="space-y-4">
          {messages.map((message) => {
            if (message.role === "user") {
              return (
                <div key={message.id} className="flex justify-end">
                  <div className="max-w-[88%] rounded-2xl rounded-tr-md border border-[var(--accent)]/15 bg-[var(--accent)]/[0.075] px-3.5 py-2.5">
                    <p className="whitespace-pre-wrap text-[11px] leading-5 text-[var(--muted-strong)]">{message.content}</p>
                    {message.createdAt ? <div className="mt-1 text-right text-[8px] text-[var(--subtle)]">{formatWhen(message.createdAt)}</div> : null}
                  </div>
                </div>
              );
            }
            return (
              <div key={message.id} className="space-y-3">
                {message.content ? (
                  <div className="flex gap-2.5">
                    <div className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-lg bg-[var(--accent)]/[0.1] text-[var(--accent)]">
                      <Bot className="size-3.5" />
                    </div>
                    <p className="whitespace-pre-wrap pt-0.5 text-[11px] leading-5 text-[var(--muted-strong)]">{message.content}</p>
                  </div>
                ) : null}
                {(() => {
                  const proposal = (message.solutions || []).map((solution) => solution.storyboard).find(Boolean);
                  if (!proposal) return null;
                  return (
                    <StoryboardProposal
                      proposal={proposal}
                      storyboardId={message.solutions?.find((solution) => solution.storyboardId)?.storyboardId}
                      metadata={message.metadata}
                    />
                  );
                })()}
                {(message.solutions || []).map((solution) => {
                  const applied = solution.status === "applied";
                  const isApplying = applyingId === solution.id;
                  const details = (
                    <>
                      <p className="my-2 text-[11px] leading-5 text-[var(--muted)]">{solution.summary}</p>
                      {solution.highlights?.length ? (
                        <ul className="list-disc space-y-1 pl-4 text-[11px] leading-4 text-[var(--muted-strong)] marker:text-[var(--accent)]">
                          {solution.highlights.map((item) => <li key={item}>{item}</li>)}
                        </ul>
                      ) : null}
                    </>
                  );
                  return (
                    <div
                      key={solution.id}
                      className="overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.018]"
                      data-testid={`agent-solution-${solution.id}`}
                    >
                      <div className="px-3.5 pt-3">
                        {solution.storyboard ? (
                          <details>
                            <summary className="cursor-pointer font-medium text-[var(--muted-strong)]">
                              {message.metadata?.videoTarget
                                ? `视频模型 · ${message.metadata.videoTarget.providerName} / ${message.metadata.videoTarget.modelName}`
                                : "查看工作流结构"}
                            </summary>
                            {details}
                          </details>
                        ) : (
                          <>
                            <div className="flex items-start gap-2.5">
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[var(--accent)]/[0.1] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                                {applied ? <CheckCircle2 className="size-3" /> : <Sparkles className="size-3" />}
                                方案 {solution.ordinal + 1}
                              </span>
                              <h4 className="font-semibold leading-5">{solution.title}</h4>
                            </div>
                            {details}
                          </>
                        )}
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2 px-3.5 text-[10px] text-[var(--muted)]">
                        <span>{solution.graph?.nodes?.length ?? 0} 节点 · {solution.graph?.edges?.length ?? 0} 连接</span>
                        <span>基于 v{solution.baseVersion}</span>
                        {solution.baseVersion !== version && !applied ? (
                          <span className="inline-flex items-center gap-1 text-amber-300">
                            <TriangleAlert className="size-3" /> 画布已变化，应用将覆盖当前图
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/[0.055] px-3.5 py-2.5">
                        <span className={cn("text-[9px]", applied ? "text-[var(--success)]" : "text-[var(--subtle)]")}>
                          {applied
                            ? solution.storyboardId
                              ? "已应用到画布 · 分镜表已同步"
                              : solution.storyboard
                                ? "已应用到画布 · 分镜表同步中"
                                : "已应用到画布"
                            : solution.storyboard
                              ? "应用会替换当前画布并保存分镜表"
                              : "确认应用后才会修改当前工作流"}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant={applied ? "secondary" : "default"}
                          disabled={!canEdit || busy}
                          onClick={() => void applySolution(solution)}
                          data-testid={`agent-apply-${solution.id}`}
                        >
                          {isApplying ? <LoaderCircle className="size-3 animate-spin" /> : applied ? <CheckCircle2 className="size-3" /> : <ArrowRight className="size-3" />}
                          {isApplying ? "应用中…" : applied ? "再次应用" : solution.storyboard ? "应用方案 + 分镜表" : "应用此方案"}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>

        {loading ? (
          <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-[var(--accent)]/10 bg-[var(--accent)]/[0.035] px-3.5 py-3">
            <LoaderCircle className="mt-0.5 size-4 shrink-0 animate-spin text-[var(--accent)]" />
            <div>
              <div className="text-[11px] font-medium text-[var(--muted-strong)]">
                {mode === "storyboard" ? "正在分析分镜并生成提示词与工作流…" : "正在分析画布与素材并生成方案…"}
              </div>
              <div className="mt-0.5 text-[9px] leading-4 text-[var(--subtle)]">
                {mode === "storyboard"
                  ? usesModel ? "按镜头分批处理，长分镜可能需要几分钟。应用前可预览全部提示词。" : "使用已有提示词和本地模板，无需调用 AI 模型。"
                  : "LangChain 正在调用只读工具读取节点目录、模型与素材。生成不会修改工作流。"}
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <form
        onSubmit={submit}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (!submitDisabled && !(mode === "storyboard" && sourceCollapsed)) void submit();
          }
        }}
        className="scrollbar-thin max-h-[64%] shrink-0 overflow-y-auto border-t border-white/[0.07] bg-[#0a0c0f]/75 p-3"
      >
        {!canEdit ? (
          <div className="mb-2 flex items-start gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-[10px] leading-4 text-[var(--subtle)]">
            <TriangleAlert className="mt-0.5 size-3 shrink-0" /> 当前只有查看权限；可以浏览历史方案，但不能生成或应用修改。
          </div>
        ) : mode === "workflow" && availability.loaded && !availability.available ? (
          <div className="mb-2 flex items-start gap-2 rounded-xl border border-amber-400/15 bg-amber-400/[0.05] px-3 py-2 text-[10px] leading-4 text-amber-200">
            <TriangleAlert className="mt-0.5 size-3 shrink-0" /> 管理员尚未配置可用的 AI 助手模型，请先前往 <a className="underline" href="/settings/agent">AI 助手设置</a> 配置。
          </div>
        ) : mode === "storyboard" && !hasModel && !sourceCollapsed ? (
          <div className="mb-2 flex items-start gap-2 rounded-xl border border-sky-400/15 bg-sky-400/[0.05] px-3 py-2 text-[10px] leading-4 text-sky-200">
            <Sparkles className="mt-0.5 size-3 shrink-0" /> 未配置 AI 助手模型。将保留原提示词，用本地模板补全空白镜头。
          </div>
        ) : null}

        {mode === "storyboard" && sourceCollapsed ? (
          <button type="button" onClick={() => setSourceCollapsed(false)} disabled={busy}
            className="flex w-full items-center justify-between gap-2 px-1 text-xs text-[var(--muted)] disabled:opacity-60"
            data-testid="agent-expand-source">
            <span className="truncate">{storyboardSource === "paste" ? "Markdown 分镜" : selectedBoard?.title || "分镜成片"}</span>
            <span className="shrink-0 text-[var(--accent)]">调整分镜与提示词</span>
          </button>
        ) : mode === "storyboard" ? (
          <div className="mb-2 space-y-2 rounded-xl border border-[var(--accent)]/15 bg-[var(--accent)]/[0.025] p-2.5" data-testid="agent-storyboard-source">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-[var(--accent)]">
                <Film className="size-3.5" /> 分镜来源
              </span>
              <div className="flex rounded-lg border border-white/[0.07] bg-black/25 p-0.5">
                <button
                  type="button"
                  onClick={() => setStoryboardSource("existing")}
                  disabled={busy}
                  className={cn("rounded-md px-2 py-0.5 text-[9px] transition", storyboardSource === "existing" ? "bg-white/[0.1] text-white" : "text-[var(--subtle)] hover:text-white")}
                  data-testid="agent-storyboard-existing-tab"
                >
                  已有分镜表
                </button>
                <button
                  type="button"
                  onClick={() => setStoryboardSource("paste")}
                  disabled={busy}
                  className={cn("rounded-md px-2 py-0.5 text-[9px] transition", storyboardSource === "paste" ? "bg-white/[0.1] text-white" : "text-[var(--subtle)] hover:text-white")}
                  data-testid="agent-storyboard-paste-tab"
                >
                  粘贴 Markdown
                </button>
              </div>
            </div>
            {storyboardSource === "existing" ? (
              <div className="space-y-1.5">
                <select
                  value={selectedStoryboardId}
                  onChange={(event) => setSelectedStoryboardId(event.target.value)}
                  className="min-w-0 w-full rounded-lg border border-white/[0.09] bg-[#0b0d10] px-2.5 py-2 text-[10.5px] text-[var(--text)] outline-none"
                  aria-label="选择已有分镜表"
                  data-testid="agent-storyboard-select"
                  disabled={disabled || storyboardsLoading}
                >
                  <option value="">{storyboardsLoading ? "读取分镜表…" : "选择一份分镜表"}</option>
                  {storyboards.map((storyboard) => (
                    <option key={storyboard.id} value={storyboard.id} disabled={!storyboard.shotCount}>
                      {storyboard.title} · {storyboard.shotCount} 镜
                    </option>
                  ))}
                </select>
                {storyboardListError ? (
                  <p className="text-xs text-amber-200">{storyboardListError} <button type="button" className="underline" onClick={() => setListRefresh((value) => value + 1)}>重试</button></p>
                ) : !storyboardsLoading && !storyboards.length ? (
                  <p className="text-[9px] leading-4 text-[var(--subtle)]">
                    还没有分镜表。可切换到「粘贴 Markdown」，或先到 <Link href="/storyboards" className="text-[var(--accent)] hover:underline">分镜表</Link> 导入/创建。
                  </p>
                ) : selectedBoard ? (
                  <p className="text-[10px] leading-4 text-[var(--muted)]">
                    {selectedBoard.shotCount
                      ? `${selectedBoard.totalDurationSeconds} 秒 · 已填提示词 ${selectedBoard.promptCount}/${selectedBoard.shotCount} 镜。应用会更新原表并关联当前工作流。`
                      : "这份分镜表还没有镜头，请先添加镜头。"}
                  </p>
                ) : null}
              </div>
            ) : (
              <div className="space-y-1.5">
                <textarea
                  value={storyboardMarkdown}
                  onChange={(event) => { setStoryboardMarkdown(event.target.value); setStoryboardSource("paste"); }}
                  rows={3}
                  placeholder="粘贴分镜 Markdown：支持带表头的分镜表格，或「镜头 01：标题」+「景别：…」「画面：…」的字段块。"
                  className="block w-full resize-y rounded-lg border border-white/[0.09] bg-[#0b0d10] px-2.5 py-2 font-mono text-[10px] leading-[17px] text-[var(--text)] outline-none placeholder:font-sans placeholder:text-[var(--subtle)] focus:border-[var(--accent)]/30"
                  aria-label="分镜 Markdown"
                  data-testid="agent-storyboard-markdown"
                  disabled={disabled}
                />
                <div className="flex items-center justify-between gap-2">
                  <button type="button" className="text-[9px] text-[var(--muted)] hover:text-[var(--accent)]" onClick={() => setStoryboardMarkdown(STORYBOARD_SAMPLE)} disabled={disabled}>
                    填入示例分镜
                  </button>
                  <span className="text-[8.5px] text-[var(--subtle)]">应用时新建分镜表，不覆盖已有分镜表</span>
                </div>
              </div>
            )}
            <label className="flex items-center justify-between gap-3 text-[11px] text-[var(--muted-strong)]">
              提示词处理
              <select aria-label="提示词处理" data-testid="agent-prompt-mode"
                className="min-w-0 rounded-lg border border-white/10 bg-[var(--panel)] px-2 py-1.5"
                value={effectiveMode} disabled={disabled || !hasModel}
                onChange={(event) => setPromptMode(event.target.value as StoryboardPromptMode)}>
                <option value="missing">AI 只补空白，保留原文</option>
                <option value="rewrite">AI 润色全部镜头</option>
                <option value="local">仅用本地模板补空白</option>
              </select>
            </label>
            {hasModel && (
              <p className="text-[10px] leading-4 text-[var(--muted)]">
                {effectiveMode === "rewrite" ? "将分批请求 AI 改写全部提示词，应用前可逐镜核对。"
                  : usesModel ? "仅将缺少提示词的镜头送给 AI，分批处理长分镜。"
                    : "本次无需调用 AI 助手模型。"}
              </p>
            )}
          </div>
        ) : null}

        {mode === "workflow" && selectedAssets.length ? (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {selectedAssets.map((asset) => {
              const Icon = assetIcon(asset.kind);
              return (
                <span key={asset.id} className="inline-flex max-w-[160px] items-center gap-1 rounded-lg border border-[var(--accent)]/15 bg-[var(--accent)]/[0.055] px-2 py-1 text-[9px] text-[var(--muted-strong)]">
                  <Icon className="size-3 shrink-0 text-[var(--accent)]" />
                  <span className="truncate">{asset.name}</span>
                  <button type="button" onClick={() => toggleAsset(asset.id)} aria-label={`取消关联 ${asset.name}`} className="ml-0.5 shrink-0 text-[var(--subtle)] hover:text-white">
                    <X className="size-2.5" />
                  </button>
                </span>
              );
            })}
          </div>
        ) : null}

        {mode === "workflow" && assetPickerOpen ? (
          <div className="mb-2 max-h-40 overflow-y-auto rounded-xl border border-white/[0.08] bg-[#0b0d10] p-1.5" data-testid="agent-asset-picker">
            {assets.length ? (
              assets.slice(0, 40).map((asset) => {
                const Icon = assetIcon(asset.kind);
                const checked = selectedAssetIds.includes(asset.id);
                return (
                  <button
                    key={asset.id}
                    type="button"
                    onClick={() => toggleAsset(asset.id)}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[10px] transition",
                      checked ? "bg-[var(--accent)]/[0.08] text-[var(--text)]" : "text-[var(--muted)] hover:bg-white/[0.04]"
                    )}
                  >
                    {asset.thumbnailUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={asset.thumbnailUrl} alt="" className="size-7 shrink-0 rounded-md object-cover" />
                    ) : (
                      <span className="grid size-7 shrink-0 place-items-center rounded-md bg-white/[0.04]"><Icon className="size-3.5" /></span>
                    )}
                    <span className="min-w-0 flex-1 truncate">{asset.name}</span>
                    <span className="text-[8px] uppercase text-[var(--subtle)]">{asset.kind}</span>
                    {checked ? <CheckCircle2 className="size-3.5 shrink-0 text-[var(--accent)]" /> : null}
                  </button>
                );
              })
            ) : (
              <div className="px-3 py-4 text-center text-[10px] text-[var(--subtle)]">资产库暂无素材；可在运行后或资产库导入。</div>
            )}
          </div>
        ) : null}

        <div hidden={mode === "storyboard" && sourceCollapsed} className="rounded-xl border border-white/[0.08] bg-white/[0.022] focus-within:border-[var(--accent)]/25">
          {mode === "storyboard" && usesModel ? (
            <div className="px-3 pt-2 text-[10px] font-medium text-[var(--subtle)]">AI 提示词补充要求（可选）</div>
          ) : null}
          <textarea
            hidden={mode === "storyboard" && !usesModel}
            value={requirement}
            onChange={(event) => setRequirement(event.target.value)}
            rows={mode === "storyboard" ? 2 : 3}
            maxLength={4000}
            placeholder={
              mode === "storyboard"
                ? "例如，冷色霓虹、写实胶片风格，人物表情克制…"
                : "描述你的视频制作需求，例如：把现有素材剪成 3 镜头短片，并加入推镜运镜和轻快音乐…"
            }
            className="block w-full resize-none bg-transparent px-3 py-2.5 text-[11px] leading-5 text-[var(--text)] outline-none placeholder:text-[var(--subtle)]"
            aria-label="AI 助手需求"
            data-testid="agent-requirement"
            disabled={disabled}
          />
          <div className="flex items-center justify-between gap-2 border-t border-white/[0.055] px-2 py-1.5">
            <div className="flex items-center gap-1">
              {mode === "workflow" ? (
                <button
                  type="button"
                  onClick={() => setAssetPickerOpen((value) => !value)}
                  disabled={disabled}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[9px] text-[var(--subtle)] transition hover:bg-white/[0.05] hover:text-[var(--text)] disabled:opacity-40"
                  data-testid="agent-asset-toggle"
                >
                  <ImageIcon className="size-3" /> 关联素材{selectedAssetIds.length ? ` (${selectedAssetIds.length})` : ""}
                </button>
              ) : (
                <span className="px-1 text-[10px] text-[var(--muted)]">先预览，应用后保存</span>
              )}
              {(mode === "workflow" || usesModel) && <span className="hidden text-[8px] text-[var(--subtle)] sm:inline">Ctrl/⌘ + Enter 发送</span>}
            </div>
            <Button type="submit" size="sm" disabled={submitDisabled} data-testid="agent-submit">
              {loading ? <LoaderCircle className="size-3 animate-spin" /> : mode === "storyboard" ? <Film className="size-3" /> : <Send className="size-3" />}
              {loading ? (mode === "storyboard" ? "分析分镜中…" : "生成中") : mode === "storyboard" ? "转化为分镜 + 工作流" : "生成方案"}
            </Button>
          </div>
        </div>
        {error ? (
          <p role="alert" className="mt-2 rounded-lg border border-red-400/15 bg-red-500/[0.06] px-2.5 py-1.5 text-[10px] leading-4 text-red-200">
            {error}
          </p>
        ) : null}
      </form>
    </aside>
  );
}
