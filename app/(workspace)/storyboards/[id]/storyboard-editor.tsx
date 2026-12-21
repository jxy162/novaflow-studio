"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bot,
  Check,
  ChevronRight,
  Clock3,
  Copy,
  Download,
  FileJson,
  FileText,
  Film,
  Link2,
  LoaderCircle,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  TriangleAlert,
  UserRound,
  UsersRound,
  WandSparkles
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/primitives";
import { cn, formatDate } from "@/lib/utils";
import {
  MAX_STORYBOARD_SHOTS,
  STORYBOARD_CAMERA_MOVES,
  STORYBOARD_SHOT_SIZES,
  createEmptyStoryboardShot,
  storyboardTotalDuration,
  type StoryboardDto,
  type StoryboardShot
} from "@/lib/storyboard";
import {
  buildStoryboardCharacterContext,
  buildStoryboardShotPrompt,
  buildStoryboardShotPromptPreview
} from "@/lib/storyboard";
import type { CharacterDto, WhiteModelDto } from "@/lib/character";

const SOURCE_LABEL: Record<string, string> = {
  manual: "手动创建",
  markdown: "Markdown 导入",
  json: "JSON 导入",
  ai: "AI 助手生成"
};

type SaveStatus = "idle" | "dirty" | "saving" | "saved" | "error" | "conflict";

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function StoryboardEditor({
  initialStoryboard,
  characters,
  whiteModels,
  workflows
}: {
  initialStoryboard: StoryboardDto;
  characters: CharacterDto[];
  whiteModels: WhiteModelDto[];
  workflows: Array<{ id: string; name: string }>;
}) {
  const router = useRouter();
  const [storyboard, setStoryboard] = useState(initialStoryboard);
  const [version, setVersion] = useState(initialStoryboard.version);
  const [selectedShotId, setSelectedShotId] = useState<string | null>(initialStoryboard.shots[0]?.id || null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState<"md" | "json" | null>(null);
  const [openingAgent, setOpeningAgent] = useState(false);
  const storyboardRef = useRef(storyboard);
  storyboardRef.current = storyboard;
  const versionRef = useRef(version);
  versionRef.current = version;
  const dirtyRef = useRef(false);
  const changeSeqRef = useRef(0);
  const savingRef = useRef(false);
  const savePromiseRef = useRef<Promise<boolean> | null>(null);
  const pendingSaveRef = useRef(false);
  const firstRenderRef = useRef(true);

  const selectedShot = useMemo(
    () => storyboard.shots.find((shot) => shot.id === selectedShotId) || null,
    [selectedShotId, storyboard.shots]
  );
  const selectedIndex = selectedShot ? storyboard.shots.findIndex((shot) => shot.id === selectedShot.id) : -1;
  const selectedCharacterSet = new Set(selectedShot?.characterIds || []);
  const unmatchedNames = (selectedShot?.characters || []).filter(
    (name) => !characters.some((character) => character.name.toLowerCase() === name.toLowerCase())
  );
  const whiteModelForShot = selectedShot?.whiteModelId
    ? whiteModels.find((model) => model.id === selectedShot.whiteModelId) || null
    : null;
  const totalDuration = storyboardTotalDuration(storyboard.shots);
  const atShotLimit = storyboard.shots.length >= MAX_STORYBOARD_SHOTS;
  const missingPrompts = storyboard.shots.filter((shot) => !shot.prompt.trim()).length;
  const activeWorkflow = workflows.find((workflow) => workflow.id === storyboard.workflowId);

  const markDirty = useCallback(() => {
    dirtyRef.current = true;
    changeSeqRef.current += 1;
    setSaveStatus((current) => (current === "conflict" ? current : "dirty"));
  }, []);

  const applyStoryboard = useCallback(
    (updater: (current: StoryboardDto) => StoryboardDto) => {
      setStoryboard((current) => {
        const next = updater(current);
        storyboardRef.current = next;
        return next;
      });
      markDirty();
    },
    [markDirty]
  );

  function updateField(patch: Partial<Pick<StoryboardDto, "title" | "description" | "workflowId">>) {
    applyStoryboard((current) => ({ ...current, ...patch }));
  }

  function updateShot(id: string, patch: Partial<StoryboardShot>) {
    applyStoryboard((current) => ({
      ...current,
      shots: current.shots.map((shot) => (shot.id === id ? { ...shot, ...patch } : shot))
    }));
  }

  const saveStoryboard = useCallback(async (): Promise<boolean> => {
    if (savingRef.current) {
      pendingSaveRef.current = true;
      return (await savePromiseRef.current) || false;
    }
    if (!dirtyRef.current) return true;
    const snapshot = storyboardRef.current;
    const seq = changeSeqRef.current;
    savingRef.current = true;
    setSaveStatus("saving");
    setSaveError(null);
    const promise = (async () => {
      try {
        const response = await fetch(`/api/storyboards/${snapshot.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: snapshot.title,
            description: snapshot.description,
            shots: snapshot.shots,
            workflowId: snapshot.workflowId || null,
            version: versionRef.current
          })
        });
        const data = await response.json().catch(() => ({}));
        if (response.status === 409) {
          setSaveStatus("conflict");
          setSaveError(data.error || "分镜表已被其他窗口修改，请刷新页面后再编辑");
          return false;
        }
        if (!response.ok) throw new Error(data.error || "保存失败");
        versionRef.current = data.storyboard.version;
        setVersion(data.storyboard.version);
        setStoryboard((current) => {
          const next = {
            ...current,
            version: data.storyboard.version,
            updatedAt: data.storyboard.updatedAt,
            workflowName: data.storyboard.workflowName
          };
          storyboardRef.current = next;
          return next;
        });
        if (seq === changeSeqRef.current) {
          dirtyRef.current = false;
          setSaveStatus("saved");
        } else {
          pendingSaveRef.current = true;
          setSaveStatus("dirty");
        }
        return true;
      } catch (error) {
        setSaveStatus("error");
        setSaveError(error instanceof Error ? error.message : "保存失败");
        return false;
      }
    })();
    savePromiseRef.current = promise;
    const ok = await promise;
    savingRef.current = false;
    savePromiseRef.current = null;
    const pending = pendingSaveRef.current;
    pendingSaveRef.current = false;
    if (ok && pending && dirtyRef.current) return saveStoryboard();
    return ok;
  }, []);

  // Debounced auto-save (1.3s after the last edit).
  useEffect(() => {
    if (firstRenderRef.current) {
      firstRenderRef.current = false;
      return;
    }
    if (!dirtyRef.current || saveStatus !== "dirty") return;
    const timer = window.setTimeout(() => {
      void saveStoryboard();
    }, 1300);
    return () => window.clearTimeout(timer);
  }, [storyboard, saveStatus, saveStoryboard]);

  async function flushSave(): Promise<boolean> {
    let guard = 0;
    while ((savingRef.current || dirtyRef.current || pendingSaveRef.current) && guard < 6) {
      guard += 1;
      if (savingRef.current && savePromiseRef.current) {
        if (!(await savePromiseRef.current)) return false;
      } else if (dirtyRef.current) {
        const ok = await saveStoryboard();
        if (!ok) return false;
      }
    }
    return !dirtyRef.current && saveStatus !== "conflict";
  }

  function selectShot(id: string) {
    setSelectedShotId(id);
  }

  function addShot() {
    const next = createEmptyStoryboardShot({
      shotNumber: String(storyboard.shots.length + 1).padStart(2, "0"),
      title: "",
      description: ""
    });
    applyStoryboard((current) => ({ ...current, shots: [...current.shots, next] }));
    setSelectedShotId(next.id);
  }

  function duplicateShot(shot: StoryboardShot) {
    const copy = { ...shot, id: createEmptyStoryboardShot().id, videoNodeId: "", title: `${shot.title.slice(0, 116)}（副本）` };
    applyStoryboard((current) => {
      const index = current.shots.findIndex((item) => item.id === shot.id);
      const shots = [...current.shots];
      shots.splice(index + 1, 0, copy);
      return { ...current, shots };
    });
    setSelectedShotId(copy.id);
  }

  function removeShot(id: string) {
    const index = storyboard.shots.findIndex((shot) => shot.id === id);
    const nextShots = storyboard.shots.filter((shot) => shot.id !== id);
    applyStoryboard((current) => ({ ...current, shots: current.shots.filter((shot) => shot.id !== id) }));
    if (selectedShotId === id) {
      setSelectedShotId(nextShots[Math.min(index, nextShots.length - 1)]?.id || null);
    }
  }

  function moveShot(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= storyboard.shots.length) return;
    applyStoryboard((current) => {
      const shots = [...current.shots];
      [shots[index], shots[target]] = [shots[target], shots[index]];
      return { ...current, shots };
    });
  }

  function toggleCharacter(character: CharacterDto) {
    if (!selectedShot) return;
    const has = character.id === selectedShot.characterIds.find((id) => id === character.id);
    const nextIds = has
      ? selectedShot.characterIds.filter((id) => id !== character.id)
      : [...selectedShot.characterIds, character.id];
    const otherNames = selectedShot.characters.filter(
      (name) => !characters.some((item) => item.name.toLowerCase() === name.toLowerCase())
    );
    const linkedNames = characters
      .filter((item) => nextIds.includes(item.id))
      .map((item) => item.name);
    updateShot(selectedShot.id, {
      characterIds: nextIds,
      characters: Array.from(new Set([...linkedNames, ...otherNames]))
    });
  }

  function removeUnmatchedName(name: string) {
    if (!selectedShot) return;
    updateShot(selectedShot.id, { characters: selectedShot.characters.filter((item) => item !== name) });
  }

  function selectWhiteModel(id: string) {
    if (!selectedShot) return;
    const model = whiteModels.find((item) => item.id === id);
    updateShot(selectedShot.id, {
      whiteModelId: id || null,
      whiteModelName: model?.name || ""
    });
  }

  function autoFillPrompt() {
    if (!selectedShot) return;
    const prompt = buildStoryboardShotPrompt({ ...selectedShot, prompt: "" }, characters, whiteModelForShot);
    updateShot(selectedShot.id, { prompt });
    toast.success("已根据画面、景别、人物与白模站位补全提示词");
  }

  async function exportFile(format: "md" | "json") {
    setExporting(format);
    try {
      if (!(await flushSave())) throw new Error(saveError || "请先解决保存问题后再导出");
      const response = await fetch(`/api/storyboards/${storyboard.id}/export?format=${format}`);
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "导出失败");
      }
      const disposition = response.headers.get("content-disposition") || "";
      const utf8 = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disposition)?.[1];
      const filename = utf8 ? decodeURIComponent(utf8.replace(/^"|"$/g, "")) : `storyboard.${format}`;
      downloadBlob(await response.blob(), filename);
      toast.success(format === "md" ? "已导出 Markdown 分镜表" : "已导出 JSON 分镜包（含人物与白模快照）");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "导出失败");
    } finally {
      setExporting(null);
    }
  }

  async function openAgent() {
    if (!storyboard.workflowId) {
      toast.error("请先在顶部关联一个工作流，再由 AI 助手转成片");
      return;
    }
    setOpeningAgent(true);
    try {
      if (!(await flushSave())) throw new Error(saveError || "保存失败，无法打开 AI 助手");
      router.push(`/studio/${storyboard.workflowId}?agent=storyboard&storyboardId=${storyboard.id}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "打开 AI 助手失败");
      setOpeningAgent(false);
    }
  }

  async function deleteStoryboard() {
    if (!window.confirm(`删除分镜表「${storyboard.title}」？此操作不可撤销。`)) return;
    setDeleting(true);
    try {
      const response = await fetch(`/api/storyboards/${storyboard.id}`, { method: "DELETE" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "删除失败");
      toast.success("分镜表已删除");
      router.push("/storyboards");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "删除失败");
      setDeleting(false);
    }
  }

  const promptPreview = useMemo(() => {
    if (!selectedShot) return "";
    return buildStoryboardShotPromptPreview(selectedShot, characters, whiteModels);
  }, [characters, selectedShot, whiteModels]);
  const promptContext = useMemo(() => {
    if (!selectedShot) return "";
    return buildStoryboardCharacterContext(selectedShot, characters, whiteModels);
  }, [characters, selectedShot, whiteModels]);

  return (
    <div className="mx-auto w-full max-w-[1720px] px-4 py-5 lg:px-7">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2 text-[12px]">
          <Link href="/storyboards" className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[var(--muted)] transition hover:bg-white/[0.05] hover:text-white">
            <ArrowLeft className="size-3.5" /> 分镜表
          </Link>
          <ChevronRight className="size-3 text-[var(--subtle)]" />
          <span className="max-w-[260px] truncate font-medium text-[var(--text)]">{storyboard.title || "未命名分镜表"}</span>
          <Badge className="hidden border-white/[0.08] bg-white/[0.03] text-[var(--muted)] sm:inline-flex">{SOURCE_LABEL[storyboard.sourceFormat] || storyboard.sourceFormat}</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="mr-1 flex items-center gap-1.5 text-[11px]">
            {saveStatus === "saving" ? (
              <><LoaderCircle className="size-3.5 animate-spin text-[var(--muted)]" /><span className="text-[var(--muted)]">保存中…</span></>
            ) : saveStatus === "saved" ? (
              <><Check className="size-3.5 text-emerald-300" /><span className="text-emerald-200/80">已自动保存</span></>
            ) : saveStatus === "dirty" ? (
              <><span className="size-1.5 rounded-full bg-amber-300" /><span className="text-amber-100/80">有未保存修改</span></>
            ) : saveStatus === "error" ? (
              <><TriangleAlert className="size-3.5 text-red-300" /><span className="text-red-200">保存失败</span></>
            ) : saveStatus === "conflict" ? (
              <><TriangleAlert className="size-3.5 text-red-300" /><span className="text-red-200">版本冲突</span></>
            ) : (
              <><span className="text-[var(--subtle)]">v{version}</span></>
            )}
          </div>
          <Button variant="ghost" size="sm" onClick={() => void exportFile("md")} disabled={exporting !== null}>
            {exporting === "md" ? <LoaderCircle className="size-3.5 animate-spin" /> : <FileText className="size-3.5" />} 导出 MD
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void exportFile("json")} disabled={exporting !== null}>
            {exporting === "json" ? <LoaderCircle className="size-3.5 animate-spin" /> : <FileJson className="size-3.5" />} 导出 JSON
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void saveStoryboard()} disabled={saveStatus === "saving" || saveStatus === "conflict"}>
            <Save className="size-3.5" /> 保存
          </Button>
          <Button size="sm" onClick={() => void openAgent()} disabled={openingAgent || !storyboard.workflowId} data-testid="storyboard-open-agent">
            {openingAgent ? <LoaderCircle className="size-3.5 animate-spin" /> : <Bot className="size-3.5" />}
            AI 助手转成片
          </Button>
        </div>
      </div>

      {saveStatus === "conflict" ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-400/25 bg-red-500/[0.07] px-4 py-3 text-[12px] text-red-200">
          <span>{saveError || "分镜表已被其他窗口修改。"} 请刷新后重新编辑。</span>
          <Button size="sm" variant="secondary" onClick={() => window.location.reload()}>
            <RefreshCw className="size-3.5" /> 刷新
          </Button>
        </div>
      ) : saveStatus === "error" && saveError ? (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-red-400/25 bg-red-500/[0.07] px-4 py-2.5 text-[12px] text-red-200">
          <TriangleAlert className="size-4" /> {saveError} · 修改仍保留在页面，可再次点击保存。
        </div>
      ) : null}

      <div className="panel mb-4 rounded-2xl p-4">
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_300px]">
          <div>
            <label className="mb-1.5 block text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[var(--subtle)]">分镜表标题</label>
            <Input
              value={storyboard.title}
              onChange={(event) => updateField({ title: event.target.value })}
              placeholder="例如：雨夜追踪 · 分镜表"
              className="h-10 text-[15px] font-semibold"
              data-testid="storyboard-title"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[var(--subtle)]">简介 / 视觉基调</label>
            <Input
              value={storyboard.description}
              onChange={(event) => updateField({ description: event.target.value })}
              placeholder="一句话描述故事、场景与整体视觉基调"
            />
          </div>
          <div>
            <label className="mb-1.5 flex items-center justify-between gap-2 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[var(--subtle)]">
              <span>关联工作流</span>
              {activeWorkflow ? (
                <Link href={`/studio/${activeWorkflow.id}`} className="inline-flex items-center gap-1 normal-case tracking-normal text-[var(--accent)] hover:underline">
                  <Link2 className="size-3" /> 打开工作流
                </Link>
              ) : null}
            </label>
            <Select
              value={storyboard.workflowId || ""}
              onChange={(event) => updateField({ workflowId: event.target.value || null })}
              aria-label="关联工作流"
            >
              <option value="">暂不关联工作流</option>
              {workflows.map((workflow) => (
                <option key={workflow.id} value={workflow.id}>{workflow.name}</option>
              ))}
            </Select>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-white/[0.055] pt-3 text-[11px] text-[var(--muted)]">
          <span className="inline-flex items-center gap-1.5"><Film className="size-3.5 text-[var(--accent)]" /> {storyboard.shots.length} 个镜头</span>
          <span className="inline-flex items-center gap-1.5"><Clock3 className="size-3.5" /> 预计总时长 {totalDuration.toFixed(1)} 秒</span>
          <span>已填提示词 {storyboard.shots.length - missingPrompts}/{storyboard.shots.length} 镜</span>
          <span>更新时间 {formatDate(storyboard.updatedAt)}</span>
          <span className="ml-auto inline-flex items-center gap-1.5 text-[var(--subtle)]">
            <Sparkles className="size-3.5 text-[var(--accent)]" />
            编辑自动保存 · 导入导出不覆盖已有分镜 · AI 助手可直接转成工作流
          </span>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-[13px] font-semibold">镜头清单</h2>
          <span className="text-[11px] text-[var(--subtle)]">{atShotLimit ? `已达 ${MAX_STORYBOARD_SHOTS} 镜上限，可另建分镜表` : "点击镜头编辑详情，用上下按钮调整顺序"}</span>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/characters" className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[11.5px] text-[var(--muted)] transition hover:bg-white/[0.05] hover:text-white">
            <UsersRound className="size-3.5" /> 人物定义
          </Link>
          <Link href="/white-models" className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[11.5px] text-[var(--muted)] transition hover:bg-white/[0.05] hover:text-white">
            <WandSparkles className="size-3.5" /> 白模设计
          </Link>
          <Button size="sm" onClick={addShot} disabled={atShotLimit} data-testid="storyboard-add-shot">
            <Plus className="size-3.5" /> 添加镜头
          </Button>
        </div>
      </div>

      <div className="grid min-h-[560px] gap-4 2xl:grid-cols-[minmax(0,1fr)_410px]">
        <div className="panel min-w-0 overflow-hidden rounded-2xl">
          <div className="max-h-[calc(100vh-280px)] overflow-auto">
            <table className="w-full min-w-[1030px] border-collapse text-left text-[12px]">
              <thead className="sticky top-0 z-10 bg-[#121419]/95 backdrop-blur">
                <tr className="border-b border-white/[0.08] text-[10.5px] uppercase tracking-[0.08em] text-[var(--subtle)]">
                  <th className="w-14 px-2.5 py-2.5 text-center font-medium">#</th>
                  <th className="w-[78px] px-2 py-2.5 font-medium">镜号</th>
                  <th className="w-[62px] px-2 py-2.5 font-medium">场次</th>
                  <th className="w-[92px] px-2 py-2.5 font-medium">景别</th>
                  <th className="w-[92px] px-2 py-2.5 font-medium">运镜</th>
                  <th className="w-[76px] px-2 py-2.5 font-medium">时长(s)</th>
                  <th className="min-w-[250px] px-2 py-2.5 font-medium">画面描述 / 标题</th>
                  <th className="w-[122px] px-2 py-2.5 font-medium">人物</th>
                  <th className="w-[112px] px-2 py-2.5 font-medium">白模</th>
                  <th className="w-[104px] px-2 py-2.5 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {storyboard.shots.map((shot, index) => {
                  const selected = shot.id === selectedShotId;
                  const linkedNames = characters.filter((character) => shot.characterIds.includes(character.id)).map((character) => character.name);
                  const displayNames = Array.from(new Set([...linkedNames, ...shot.characters.filter((name) => !linkedNames.includes(name))]));
                  return (
                    <tr
                      key={shot.id}
                      onClick={() => selectShot(shot.id)}
                      data-testid={`shot-row-${index}`}
                      className={cn(
                        "border-b border-white/[0.045] align-top transition",
                        selected ? "bg-[var(--accent)]/[0.055]" : "hover:bg-white/[0.022]"
                      )}
                    >
                      <td className="px-2 py-2 text-center">
                        <div className="flex flex-col items-center gap-1">
                          <span className={cn("font-mono text-[11px]", selected ? "text-[var(--accent)]" : "text-[var(--subtle)]")}>{String(index + 1).padStart(2, "0")}</span>
                          <div className="flex gap-0.5">
                            <button
                              type="button"
                              className="grid size-5 place-items-center rounded text-[var(--subtle)] hover:bg-white/[0.07] hover:text-white disabled:opacity-25"
                              disabled={index === 0}
                              onClick={(event) => { event.stopPropagation(); moveShot(index, -1); }}
                              title="上移镜头"
                              aria-label="上移镜头"
                            >
                              <ArrowUp className="size-3" />
                            </button>
                            <button
                              type="button"
                              className="grid size-5 place-items-center rounded text-[var(--subtle)] hover:bg-white/[0.07] hover:text-white disabled:opacity-25"
                              disabled={index === storyboard.shots.length - 1}
                              onClick={(event) => { event.stopPropagation(); moveShot(index, 1); }}
                              title="下移镜头"
                              aria-label="下移镜头"
                            >
                              <ArrowDown className="size-3" />
                            </button>
                          </div>
                        </div>
                      </td>
                      <td className="px-1.5 py-2">
                        <Input value={shot.shotNumber} onChange={(event) => updateShot(shot.id, { shotNumber: event.target.value })} className="h-8 px-2 text-[11px] font-mono" aria-label="镜号" />
                      </td>
                      <td className="px-1.5 py-2">
                        <Input value={shot.scene} onChange={(event) => updateShot(shot.id, { scene: event.target.value })} className="h-8 px-2 text-[11px]" aria-label="场次" />
                      </td>
                      <td className="px-1.5 py-2">
                        <Select value={shot.shotSize} onChange={(event) => updateShot(shot.id, { shotSize: event.target.value })} className="h-8 px-2 text-[11px]" aria-label="景别">
                          <option value="">—</option>
                          {STORYBOARD_SHOT_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
                        </Select>
                      </td>
                      <td className="px-1.5 py-2">
                        <Select value={shot.cameraMove} onChange={(event) => updateShot(shot.id, { cameraMove: event.target.value })} className="h-8 px-2 text-[11px]" aria-label="运镜">
                          <option value="">—</option>
                          {STORYBOARD_CAMERA_MOVES.map((move) => <option key={move} value={move}>{move}</option>)}
                        </Select>
                      </td>
                      <td className="px-1.5 py-2">
                        <Input
                          type="number"
                          min={0}
                          max={600}
                          step={0.5}
                          value={shot.durationSeconds}
                          onChange={(event) => updateShot(shot.id, { durationSeconds: Math.max(0, Math.min(600, Number(event.target.value) || 0)) })}
                          className="h-8 px-2 text-[11px]"
                          aria-label="时长（秒）"
                        />
                      </td>
                      <td className="px-1.5 py-2">
                        <Input
                          value={shot.title}
                          onChange={(event) => updateShot(shot.id, { title: event.target.value })}
                          placeholder="镜头标题"
                          className="mb-1 h-7 px-2 text-[11px] font-medium"
                          aria-label="镜头标题"
                        />
                        <Textarea
                          value={shot.description}
                          onChange={(event) => updateShot(shot.id, { description: event.target.value })}
                          rows={2}
                          placeholder="画面内容（谁、在哪、做什么）"
                          className="min-h-[52px] resize-y px-2 py-1.5 text-[11.5px] leading-[18px]"
                          aria-label="画面描述"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <div className="flex flex-wrap gap-1">
                          {displayNames.length ? displayNames.map((name) => (
                            <span key={name} className={cn("max-w-full truncate rounded-md px-1.5 py-0.5 text-[10px]", linkedNames.includes(name) ? "bg-[var(--accent)]/[0.09] text-[var(--accent)]" : "bg-amber-400/[0.08] text-amber-100")}>
                              {name}
                            </span>
                          )) : <span className="text-[10.5px] text-[var(--subtle)]">未指定</span>}
                        </div>
                      </td>
                      <td className="px-2 py-2">
                        {shot.whiteModelName ? (
                          <span className="inline-flex max-w-full items-center gap-1 truncate rounded-md bg-sky-400/[0.08] px-1.5 py-0.5 text-[10px] text-sky-200">
                            <WandSparkles className="size-2.5 shrink-0" /> {shot.whiteModelName}
                          </span>
                        ) : (
                          <span className="text-[10.5px] text-[var(--subtle)]">—</span>
                        )}
                      </td>
                      <td className="px-2 py-2">
                        <div className="flex items-center justify-end gap-0.5">
                          <button
                            type="button"
                            className="grid size-7 place-items-center rounded-lg text-[var(--subtle)] transition hover:bg-white/[0.06] hover:text-white"
                            onClick={(event) => { event.stopPropagation(); duplicateShot(shot); }}
                            disabled={atShotLimit}
                            title="复制镜头"
                            aria-label="复制镜头"
                          >
                            <Copy className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            className="grid size-7 place-items-center rounded-lg text-red-300/60 transition hover:bg-red-500/10 hover:text-red-200"
                            onClick={(event) => { event.stopPropagation(); removeShot(shot.id); }}
                            title="删除镜头"
                            aria-label="删除镜头"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {!storyboard.shots.length ? (
                  <tr>
                    <td colSpan={10} className="px-4 py-20 text-center">
                      <div className="mx-auto grid size-12 place-items-center rounded-2xl border border-[var(--accent)]/20 bg-[var(--accent)]/[0.05] text-[var(--accent)]">
                        <Film className="size-5" />
                      </div>
                      <div className="mt-3 text-[14px] font-semibold">这份分镜表还没有镜头</div>
                      <p className="mx-auto mt-1 max-w-sm text-[12px] leading-5 text-[var(--muted)]">
                        点击「添加镜头」开始逐镜填写；也可以回到分镜表列表，导入 Markdown 文档自动识别。
                      </p>
                      <Button size="sm" className="mt-4" onClick={addShot}><Plus className="size-3.5" /> 添加第一个镜头</Button>
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>

        <aside className="panel h-fit min-w-0 rounded-2xl 2xl:sticky 2xl:top-4">
          {selectedShot ? (
            <div className="p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[var(--accent)]">镜头详情</div>
                  <h2 className="mt-1 flex items-center gap-2 text-[15px] font-semibold">
                    <span className="font-mono text-[var(--accent)]">{selectedShot.shotNumber || String(selectedIndex + 1).padStart(2, "0")}</span>
                    {selectedShot.title || "未命名镜头"}
                  </h2>
                </div>
                <Badge className="border-white/[0.08] bg-white/[0.03] text-[var(--muted)]">#{selectedIndex + 1} / {storyboard.shots.length}</Badge>
              </div>

              <div className="mt-4 space-y-3">
                <label className="block space-y-1.5">
                  <span className="text-[11px] font-semibold text-[var(--muted-strong)]">镜头标题</span>
                  <Input value={selectedShot.title} onChange={(event) => updateShot(selectedShot.id, { title: event.target.value })} placeholder="例如：雨夜开场" className="h-9" />
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <label className="block space-y-1.5">
                    <span className="text-[11px] font-semibold text-[var(--muted-strong)]">镜号</span>
                    <Input value={selectedShot.shotNumber} onChange={(event) => updateShot(selectedShot.id, { shotNumber: event.target.value })} className="h-9" />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-[11px] font-semibold text-[var(--muted-strong)]">场次</span>
                    <Input value={selectedShot.scene} onChange={(event) => updateShot(selectedShot.id, { scene: event.target.value })} className="h-9" />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-[11px] font-semibold text-[var(--muted-strong)]">时长（秒）</span>
                    <Input type="number" min={0} max={600} step={0.5} value={selectedShot.durationSeconds} onChange={(event) => updateShot(selectedShot.id, { durationSeconds: Math.max(0, Math.min(600, Number(event.target.value) || 0)) })} className="h-9" />
                  </label>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <label className="block space-y-1.5">
                    <span className="text-[11px] font-semibold text-[var(--muted-strong)]">景别</span>
                    <Select value={selectedShot.shotSize} onChange={(event) => updateShot(selectedShot.id, { shotSize: event.target.value })} className="h-9 px-2 text-[12px]">
                      <option value="">未指定</option>
                      {STORYBOARD_SHOT_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
                    </Select>
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-[11px] font-semibold text-[var(--muted-strong)]">运镜</span>
                    <Select value={selectedShot.cameraMove} onChange={(event) => updateShot(selectedShot.id, { cameraMove: event.target.value })} className="h-9 px-2 text-[12px]">
                      <option value="">未指定</option>
                      {STORYBOARD_CAMERA_MOVES.map((move) => <option key={move} value={move}>{move}</option>)}
                    </Select>
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-[11px] font-semibold text-[var(--muted-strong)]">机位 / 角度</span>
                    <Input value={selectedShot.cameraAngle} onChange={(event) => updateShot(selectedShot.id, { cameraAngle: event.target.value })} placeholder="平视 / 俯拍…" className="h-9 px-2 text-[12px]" />
                  </label>
                </div>

                <label className="block space-y-1.5">
                  <span className="text-[11px] font-semibold text-[var(--muted-strong)]">画面描述</span>
                  <Textarea value={selectedShot.description} onChange={(event) => updateShot(selectedShot.id, { description: event.target.value })} rows={3} placeholder="画面中发生什么：人物、动作、环境、情绪…" className="min-h-[84px] text-[12px] leading-5" data-testid="shot-detail-description" />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-1.5">
                    <span className="text-[11px] font-semibold text-[var(--muted-strong)]">台词 / 对白</span>
                    <Textarea value={selectedShot.dialogue} onChange={(event) => updateShot(selectedShot.id, { dialogue: event.target.value })} rows={2} placeholder="林夏：终于到了。" className="min-h-[60px] text-[12px] leading-5" />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-[11px] font-semibold text-[var(--muted-strong)]">旁白 / 独白</span>
                    <Textarea value={selectedShot.narration} onChange={(event) => updateShot(selectedShot.id, { narration: event.target.value })} rows={2} placeholder="可选" className="min-h-[60px] text-[12px] leading-5" />
                  </label>
                </div>

                <div className="rounded-xl border border-white/[0.07] bg-white/[0.018] p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--muted-strong)]"><UsersRound className="size-3.5 text-[var(--accent)]" /> 出场人物</span>
                    <Link href="/characters" className="text-[10px] text-[var(--muted)] hover:text-[var(--accent)]">管理人物定义 ↗</Link>
                  </div>
                  {characters.length ? (
                    <div className="flex flex-wrap gap-1.5">
                      {characters.map((character) => {
                        const active = selectedCharacterSet.has(character.id);
                        return (
                          <button
                            key={character.id}
                            type="button"
                            onClick={() => toggleCharacter(character)}
                            data-testid={`shot-character-${character.id}`}
                            className={cn(
                              "inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] transition",
                              active
                                ? "border-[var(--accent)]/35 bg-[var(--accent)]/[0.11] text-[var(--accent)]"
                                : "border-white/[0.08] bg-white/[0.025] text-[var(--muted)] hover:border-white/[0.16] hover:text-white"
                            )}
                            title={`${character.role || "角色"} · ${character.appearance || character.identity || character.name}`}
                          >
                            <span className="size-1.5 rounded-full" style={{ backgroundColor: character.color || "#c6ff4a" }} />
                            {character.name}
                            {active ? <Check className="size-3" /> : null}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-[11px] leading-5 text-[var(--subtle)]">还没有人物定义。先到 <Link href="/characters" className="text-[var(--accent)] underline-offset-2 hover:underline">人物定义</Link> 创建角色并从素材库引用参考图，可显著提高人物一致性。</p>
                  )}
                  {unmatchedNames.length ? (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-white/[0.055] pt-2">
                      <span className="text-[10px] text-amber-200/80">未匹配名称：</span>
                      {unmatchedNames.map((name) => (
                        <button key={name} type="button" onClick={() => removeUnmatchedName(name)} className="rounded-md border border-amber-400/20 bg-amber-400/[0.06] px-1.5 py-0.5 text-[10px] text-amber-100 hover:bg-amber-400/[0.12]" title="点击移除未匹配名称">
                          {name} ×
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>

                <div className="rounded-xl border border-white/[0.07] bg-white/[0.018] p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--muted-strong)]"><WandSparkles className="size-3.5 text-sky-300" /> 白模设计 / 站位</span>
                    <Link href="/white-models" className="text-[10px] text-[var(--muted)] hover:text-[var(--accent)]">管理白模设计 ↗</Link>
                  </div>
                  <Select value={selectedShot.whiteModelId || ""} onChange={(event) => selectWhiteModel(event.target.value)} className="h-9 px-2 text-[12px]" data-testid="shot-white-model">
                    <option value="">不使用白模设计</option>
                    {whiteModels.map((model) => <option key={model.id} value={model.id}>{model.name}</option>)}
                  </Select>
                  {whiteModelForShot ? (
                    <p className="mt-2 text-[10.5px] leading-5 text-[var(--subtle)]">
                      {whiteModelForShot.description || "已关联白模站位。"} · {whiteModelForShot.layout.placements.length} 个角色站位 · {whiteModelForShot.layout.camera.shotSize} · {whiteModelForShot.layout.camera.cameraAngle}
                    </p>
                  ) : null}
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <label className="block space-y-1.5">
                    <span className="text-[11px] font-semibold text-[var(--muted-strong)]">道具</span>
                    <Input value={selectedShot.props} onChange={(event) => updateShot(selectedShot.id, { props: event.target.value })} placeholder="旧相机" className="h-9 px-2 text-[12px]" />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-[11px] font-semibold text-[var(--muted-strong)]">音效 / 音乐</span>
                    <Input value={selectedShot.sound} onChange={(event) => updateShot(selectedShot.id, { sound: event.target.value })} placeholder="雨声" className="h-9 px-2 text-[12px]" />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-[11px] font-semibold text-[var(--muted-strong)]">转场</span>
                    <Input value={selectedShot.transition} onChange={(event) => updateShot(selectedShot.id, { transition: event.target.value })} placeholder="硬切" className="h-9 px-2 text-[12px]" />
                  </label>
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[var(--muted-strong)]">AI 生成提示词</span>
                    <Button variant="ghost" size="sm" className="h-7 px-2 text-[10.5px]" onClick={autoFillPrompt} data-testid="shot-auto-prompt">
                      <WandSparkles className="size-3" /> 按分镜自动补全
                    </Button>
                  </div>
                  <Textarea
                    value={selectedShot.prompt}
                    onChange={(event) => updateShot(selectedShot.id, { prompt: event.target.value })}
                    rows={4}
                    placeholder="留空时，AI 助手转工作流会自动根据画面、景别、运镜、人物与白模补全。"
                    className="min-h-[104px] font-mono text-[11.5px] leading-5"
                    data-testid="shot-prompt"
                  />
                  <details className="mt-2 rounded-xl border border-white/[0.07] bg-black/20 px-3 py-2" open={Boolean(promptContext)}>
                    <summary className="cursor-pointer select-none text-[10.5px] font-semibold text-[var(--muted)]">
                      实际注入预览（含人物设定、关系与白模空间位置）
                    </summary>
                    <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words font-sans text-[10.5px] leading-[18px] text-[var(--muted)]">
                      {promptPreview || "选择人物或白模后显示注入内容。"}
                    </pre>
                  </details>
                </div>

                <label className="block space-y-1.5">
                  <span className="text-[11px] font-semibold text-[var(--muted-strong)]">备注</span>
                  <Textarea value={selectedShot.notes} onChange={(event) => updateShot(selectedShot.id, { notes: event.target.value })} rows={2} placeholder="拍摄、表演或后期提示" className="min-h-[56px] text-[12px] leading-5" />
                </label>
                {selectedShot.videoNodeId ? (
                  <div className="rounded-lg border border-[var(--accent)]/15 bg-[var(--accent)]/[0.04] px-3 py-2 text-[10.5px] text-[var(--muted)]">
                    对应工作流节点：<span className="font-mono text-[var(--accent)]">{selectedShot.videoNodeId}</span>
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="grid min-h-[360px] place-items-center p-8 text-center">
              <div>
                <div className="mx-auto grid size-12 place-items-center rounded-2xl border border-white/[0.08] bg-white/[0.025] text-[var(--subtle)]">
                  <Film className="size-5" />
                </div>
                <div className="mt-3 text-[13px] font-semibold">选择一个镜头查看详情</div>
                <p className="mt-1 text-[11.5px] leading-5 text-[var(--subtle)]">
                  点击左侧表格任意一行，或添加新镜头。这里可以编辑全部字段并预览最终注入的人物/白模提示词。
                </p>
              </div>
            </div>
          )}
        </aside>
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.018] px-4 py-3 text-[11px] leading-5 text-[var(--muted)]">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
          <span className="inline-flex items-center gap-1.5"><Bot className="size-3.5 text-[var(--accent)]" /> AI 助手独有的「分镜成片」会把本分镜表与当前工作流一起生成，其他入口只能导入/导出分镜。</span>
        </div>
        <Button variant="ghost" size="sm" className="text-red-300/70 hover:text-red-200" onClick={() => void deleteStoryboard()} disabled={deleting}>
          {deleting ? <LoaderCircle className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />} 删除分镜表
        </Button>
      </div>
    </div>
  );
}
