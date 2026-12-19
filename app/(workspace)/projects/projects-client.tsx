"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Check,
  Clock3,
  Download,
  FolderKanban,
  Images,
  LayoutGrid,
  List,
  LoaderCircle,
  MoreHorizontal,
  Play,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Workflow
} from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/primitives";
import { ImportWorkflowDialog } from "@/components/workflow/import-workflow-dialog";
import { WORKFLOW_TEMPLATES, type WorkflowTemplate } from "@/lib/workflow";
import { workflowShareFileName } from "@/lib/workflow-sharing";
import { cn, formatDate } from "@/lib/utils";

export type Project = {
  id: string;
  name: string;
  description: string;
  graph: { nodes?: unknown[]; edges?: unknown[] };
  version: number;
  updated_at: string;
  run_count: number;
  success_count: number;
  last_run_at: string | null;
  owner_username?: string | null;
  team_name?: string | null;
  collaborator_count?: number;
  can_edit?: boolean;
};

function exportFileNameFromDisposition(disposition: string | null, fallbackName: string) {
  if (disposition) {
    const utf8 = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disposition);
    if (utf8?.[1]) {
      try {
        return decodeURIComponent(utf8[1].trim().replace(/^"|"$/g, ""));
      } catch {
        // Fall through to the ASCII or generated name below.
      }
    }
    const ascii = /filename\s*=\s*"?([^";]+)"?/i.exec(disposition);
    if (ascii?.[1]) return ascii[1].trim();
  }
  return workflowShareFileName(fallbackName);
}

export function ProjectsClient({
  initialWorkflows,
  teams,
  openCreate,
  openImport = false
}: {
  initialWorkflows: Project[];
  teams: { id: string; name: string }[];
  openCreate: boolean;
  openImport?: boolean;
}) {
  const router = useRouter();
  const [projects, setProjects] = useState(initialWorkflows);
  const [createOpen, setCreateOpen] = useState(openCreate);
  const [importOpen, setImportOpen] = useState(openImport);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [template, setTemplate] = useState<WorkflowTemplate>("text-to-video");
  const [teamId, setTeamId] = useState("");
  const [creating, setCreating] = useState(false);
  const [queryText, setQueryText] = useState("");
  const [view, setView] = useState<"grid" | "list">("grid");

  useEffect(() => {
    if (openCreate) setCreateOpen(true);
  }, [openCreate]);

  useEffect(() => {
    if (openImport) setImportOpen(true);
  }, [openImport]);

  const filtered = useMemo(() => {
    const needle = queryText.trim().toLowerCase();
    if (!needle) return projects;
    return projects.filter(
      (project) =>
        project.name.toLowerCase().includes(needle) || project.description.toLowerCase().includes(needle)
    );
  }, [projects, queryText]);

  async function createProject() {
    if (!name.trim()) {
      toast.error("请填写项目名称");
      return;
    }
    setCreating(true);
    try {
      const response = await fetch("/api/workflows", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), description: description.trim(), template, teamId: teamId || null })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "创建失败");
      toast.success("工作流已创建");
      router.push(`/studio/${data.workflow.id}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "创建失败");
      setCreating(false);
    }
  }

  async function deleteProject(project: Project) {
    if (!window.confirm(`删除「${project.name}」及其运行记录？此操作不可撤销。`)) return;
    try {
      const response = await fetch(`/api/workflows/${project.id}`, { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "删除失败");
      setProjects((items) => items.filter((item) => item.id !== project.id));
      toast.success("项目已删除");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "删除失败");
    }
  }

  async function exportProject(project: Project) {
    if (exportingId) return;
    setExportingId(project.id);
    try {
      const response = await fetch(`/api/workflows/${project.id}/export`, { cache: "no-store" });
      if (!response.ok) {
        let message = "导出工作流失败";
        try {
          const data = await response.json();
          if (data && typeof data.error === "string" && data.error.trim()) message = data.error;
        } catch {
          // Keep the friendly fallback when the error body is not JSON.
        }
        throw new Error(message);
      }
      const blob = await response.blob();
      const fileName = exportFileNameFromDisposition(
        response.headers.get("content-disposition"),
        project.name
      );
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = fileName;
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      toast.success("工作流已导出");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "导出工作流失败");
    } finally {
      setExportingId(null);
    }
  }

  return (
    <>
      <div className="mx-auto max-w-[1480px] px-5 pb-24 pt-7 sm:px-8 lg:px-10 lg:pb-12 lg:pt-9">
        <header className="mb-8 flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
          <div>
            <div className="mb-2 text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--accent)]">Projects</div>
            <h1 className="text-3xl font-semibold tracking-[-0.045em]">工作流项目</h1>
            <p className="mt-1.5 text-sm text-[var(--muted)]">每个项目都是一条可重复运行的视频生成流水线。</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="lg"
              variant="secondary"
              onClick={() => {
                setCreateOpen(false);
                setImportOpen(true);
              }}
              data-testid="projects-import-workflow"
            >
              <Upload className="size-4" />
              导入工作流
            </Button>
            <Button
              size="lg"
              onClick={() => {
                setImportOpen(false);
                setCreateOpen(true);
              }}
              data-testid="projects-create-workflow"
            >
              <Plus className="size-4" />
              新建工作流
            </Button>
          </div>
        </header>

        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-xs">
            <Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[var(--subtle)]" />
            <Input
              value={queryText}
              onChange={(event) => setQueryText(event.target.value)}
              placeholder="搜索项目..."
              className="pl-9"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="mr-1 text-[11px] text-[var(--subtle)]">{filtered.length} 个项目</span>
            <div className="flex rounded-lg border border-white/[0.08] bg-white/[0.025] p-1">
              <button
                onClick={() => setView("grid")}
                className={cn("grid size-7 place-items-center rounded-md transition", view === "grid" ? "bg-white/[0.09] text-white" : "text-[var(--subtle)]")}
                aria-label="网格视图"
              >
                <LayoutGrid className="size-3.5" />
              </button>
              <button
                onClick={() => setView("list")}
                className={cn("grid size-7 place-items-center rounded-md transition", view === "list" ? "bg-white/[0.09] text-white" : "text-[var(--subtle)]")}
                aria-label="列表视图"
              >
                <List className="size-3.5" />
              </button>
            </div>
          </div>
        </div>

        {filtered.length ? (
          view === "grid" ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {filtered.map((project, index) => (
                <article key={project.id} className="panel group relative overflow-hidden rounded-2xl transition hover:border-white/[0.14]">
                  <Link href={`/studio/${project.id}`} className="block">
                    <div className="relative h-40 overflow-hidden border-b border-white/[0.065] p-4">
                      <div
                        className="absolute inset-0 opacity-80"
                        style={{
                          background:
                            index % 4 === 0
                              ? "linear-gradient(135deg, rgba(198,255,74,.11), transparent 55%), radial-gradient(circle at 80% 20%, rgba(86,207,225,.09), transparent 30%)"
                              : index % 4 === 1
                                ? "linear-gradient(135deg, rgba(182,146,255,.11), transparent 55%), radial-gradient(circle at 80% 20%, rgba(255,138,101,.07), transparent 30%)"
                                : index % 4 === 2
                                  ? "linear-gradient(135deg, rgba(86,207,225,.1), transparent 55%), radial-gradient(circle at 80% 20%, rgba(198,255,74,.06), transparent 30%)"
                                  : "linear-gradient(135deg, rgba(255,138,101,.1), transparent 55%), radial-gradient(circle at 80% 20%, rgba(182,146,255,.08), transparent 30%)"
                        }}
                      />
                      <div className="absolute inset-0 noise-grid opacity-40" />
                      <div className="relative flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-black/20 px-2.5 py-1 text-[10px] text-white/60 backdrop-blur">
                          <Workflow className="size-3" />
                          {project.graph?.nodes?.length || 0} 节点
                        </span>
                        <span className="text-[10px] text-white/35">v{project.version}</span>
                      </div>
                      <div className="absolute bottom-4 left-4 flex items-center gap-3 text-[10px] text-white/45">
                        <span className="inline-flex items-center gap-1"><Play className="size-2.5" /> {project.run_count} runs</span>
                        <span className="inline-flex items-center gap-1"><Check className="size-2.5" /> {project.success_count} 完成</span>
                      </div>
                      <div className="absolute right-4 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-xl border border-white/10 bg-black/25 text-white/70 opacity-0 backdrop-blur transition group-hover:opacity-100">
                        <ArrowRight className="size-4" />
                      </div>
                    </div>
                  </Link>
                  <div className="flex items-start gap-3 p-4">
                    <div className="min-w-0 flex-1">
                      <Link href={`/studio/${project.id}`} className="block truncate text-sm font-medium hover:text-white">
                        {project.name}
                      </Link>
                      <p className="mt-1 line-clamp-1 text-[11px] text-[var(--subtle)]">{project.description || "节点式视频工作流"}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[9px] text-[var(--subtle)]">
                        <span className="rounded-md border border-white/[0.07] bg-white/[0.025] px-1.5 py-0.5">{project.team_name ? "团队 · " + project.team_name : "个人项目"}</span>
                        {project.owner_username ? <span>@{project.owner_username}</span> : null}
                        {(project.collaborator_count || 0) > 0 ? <span>· {project.collaborator_count} 位协作者</span> : null}
                        {project.can_edit === false ? <span className="text-amber-300/80">· 只读</span> : null}
                      </div>
                      <div className="mt-3 flex items-center gap-1.5 text-[10px] text-[var(--subtle)]">
                        <Clock3 className="size-2.5" />
                        更新于 {formatDate(project.updated_at, true)}
                      </div>
                    </div>
                    <DropdownMenu.Root>
                      <DropdownMenu.Trigger asChild>
                        <Button variant="ghost" size="icon" className="size-8">
                          <MoreHorizontal className="size-4" />
                        </Button>
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Portal>
                        <DropdownMenu.Content
                          align="end"
                          sideOffset={6}
                          collisionPadding={12}
                          className="z-[90] min-w-40 rounded-xl border border-white/[0.1] bg-[#171a20] p-1.5 shadow-[0_18px_60px_rgba(0,0,0,.55)] outline-none"
                        >
                          <DropdownMenu.Item asChild>
                            <Link href={`/studio/${project.id}`} className="flex h-9 items-center gap-2 rounded-lg px-2.5 text-xs font-medium text-[var(--muted-strong)] outline-none data-[highlighted]:bg-white/[0.06] data-[highlighted]:text-white">
                              <Workflow className="size-3.5" /> 打开画布
                            </Link>
                          </DropdownMenu.Item>
                          <DropdownMenu.Item
                            disabled={Boolean(exportingId)}
                            onSelect={() => { void exportProject(project); }}
                            data-testid={`project-export-${project.id}`}
                            className="flex h-9 items-center gap-2 rounded-lg px-2.5 text-xs font-medium text-[var(--muted-strong)] outline-none data-[highlighted]:bg-white/[0.06] data-[highlighted]:text-white data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
                          >
                            {exportingId === project.id ? (
                              <LoaderCircle className="size-3.5 animate-spin" />
                            ) : (
                              <Download className="size-3.5" />
                            )}
                            导出工作流
                          </DropdownMenu.Item>
                          <DropdownMenu.Separator className="my-1 h-px bg-white/[0.06]" />
                          <DropdownMenu.Item
                            onSelect={(event) => { event.preventDefault(); void deleteProject(project); }}
                            className="flex h-9 items-center gap-2 rounded-lg px-2.5 text-xs font-medium text-red-300 outline-none data-[highlighted]:bg-red-500/[0.1] data-[highlighted]:text-red-200"
                          >
                            <Trash2 className="size-3.5" /> 删除项目
                          </DropdownMenu.Item>
                        </DropdownMenu.Content>
                      </DropdownMenu.Portal>
                    </DropdownMenu.Root>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="panel overflow-hidden rounded-2xl">
              <div className="grid grid-cols-[1fr_90px_120px_80px] gap-4 border-b border-white/[0.065] px-5 py-3 text-[10px] uppercase tracking-[0.12em] text-[var(--subtle)] sm:grid-cols-[1fr_100px_140px_100px_80px]">
                <span>项目</span><span>节点</span><span>运行</span><span className="hidden sm:block">更新</span><span />
              </div>
              {filtered.map((project) => (
                <div key={project.id} className="grid grid-cols-[1fr_90px_120px_80px] items-center gap-4 border-b border-white/[0.045] px-5 py-3.5 last:border-0 hover:bg-white/[0.018] sm:grid-cols-[1fr_100px_140px_100px_80px]">
                  <Link href={`/studio/${project.id}`} className="min-w-0">
                    <div className="truncate text-sm font-medium">{project.name}</div>
                    <div className="mt-0.5 truncate text-[10px] text-[var(--subtle)]">{project.description || "节点式视频工作流"}</div>
                  </Link>
                  <span className="text-xs text-[var(--muted)]">{project.graph?.nodes?.length || 0}</span>
                  <span className="text-xs text-[var(--muted)]">{project.run_count} / {project.success_count}</span>
                  <span className="hidden text-[10px] text-[var(--subtle)] sm:block">{formatDate(project.updated_at)}</span>
                  <div className="flex items-center justify-end gap-0.5">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8"
                      title="导出工作流"
                      aria-label={`导出工作流：${project.name}`}
                      disabled={Boolean(exportingId)}
                      onClick={() => void exportProject(project)}
                      data-testid={`project-export-${project.id}`}
                    >
                      {exportingId === project.id ? (
                        <LoaderCircle className="size-3.5 animate-spin" />
                      ) : (
                        <Download className="size-3.5" />
                      )}
                    </Button>
                    <Button variant="ghost" size="icon" className="size-8" title="删除项目" aria-label={`删除项目：${project.name}`} onClick={() => void deleteProject(project)}>
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )
        ) : (
          <div className="panel grid min-h-[420px] place-items-center rounded-2xl text-center">
            <div className="max-w-sm p-8">
              <div className="mx-auto mb-5 grid size-14 place-items-center rounded-2xl border border-white/[0.08] bg-white/[0.025]">
                {queryText ? <Search className="size-5 text-[var(--subtle)]" /> : <FolderKanban className="size-5 text-[var(--subtle)]" />}
              </div>
              <h2 className="text-base font-medium">{queryText ? "没有匹配的项目" : "从第一条工作流开始"}</h2>
              <p className="mt-2 text-sm leading-6 text-[var(--muted)]">
                {queryText ? "换个关键词试试。" : "选择一个模板，随后在节点画布中连接模型和素材。"}
              </p>
              {!queryText ? (
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setCreateOpen(false);
                      setImportOpen(true);
                    }}
                    data-testid="projects-import-workflow-empty"
                  >
                    <Upload className="size-4" /> 导入工作流
                  </Button>
                  <Button onClick={() => setCreateOpen(true)}>
                    <Plus className="size-4" /> 新建工作流
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        )}
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-[620px]">
          <DialogTitle>创建视频工作流</DialogTitle>
          <DialogDescription>选择一个起点，创建后可以自由增删节点。</DialogDescription>
          <div className="mt-6 space-y-5">
            <label className="block space-y-2">
              <span className="text-xs font-medium text-[var(--muted-strong)]">项目名称</span>
              <Input
                autoFocus
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="例如：新品广告 · 雨夜霓虹"
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) void createProject();
                }}
              />
            </label>
            <label className="block space-y-2">
              <span className="text-xs font-medium text-[var(--muted-strong)]">描述 <span className="text-[var(--subtle)]">可选</span></span>
              <Textarea
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="这条工作流用来做什么？"
                className="min-h-20"
              />
            </label>
            <label className="block space-y-2">
              <span className="text-xs font-medium text-[var(--muted-strong)]">所属团队</span>
              <select value={teamId} onChange={(event) => setTeamId(event.target.value)} className="select-chevron flex h-10 w-full appearance-none rounded-xl border border-white/[0.12] bg-[#0b0d11] px-3 text-[13px] text-[var(--text)] outline-none">
                <option value="">个人项目</option>
                {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
              </select>
            </label>
            <div>
              <div className="mb-2 text-xs font-medium text-[var(--muted-strong)]">起始模板</div>
              <div className="grid gap-2 sm:grid-cols-2">
                {WORKFLOW_TEMPLATES.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => setTemplate(item.id)}
                    className={cn(
                      "relative rounded-xl border p-3.5 text-left transition",
                      template === item.id
                        ? "border-[var(--accent)]/45 bg-[var(--accent)]/[0.045]"
                        : "border-white/[0.075] bg-white/[0.018] hover:border-white/[0.14]"
                    )}
                  >
                    <div className="mb-5 flex items-center justify-between">
                      <span className="grid size-7 place-items-center rounded-lg bg-white/[0.05]">
                        {item.id === "blank" ? <Plus className="size-3.5" /> : <Sparkles className="size-3.5 text-[var(--accent)]" />}
                      </span>
                      {template === item.id ? (
                        <span className="grid size-5 place-items-center rounded-full bg-[var(--accent)] text-black">
                          <Check className="size-3" />
                        </span>
                      ) : null}
                    </div>
                    <div className="text-xs font-medium">{item.name}</div>
                    <div className="mt-1 text-[10px] leading-4 text-[var(--subtle)]">{item.description}</div>
                  </button>
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-white/[0.065] pt-5">
              <Button variant="ghost" onClick={() => setCreateOpen(false)}>取消</Button>
              <Button onClick={() => void createProject()} disabled={creating || !name.trim()}>
                {creating ? <LoaderCircle className="size-4 animate-spin" /> : <Plus className="size-4" />}
                创建并打开
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <ImportWorkflowDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        teams={teams}
        onImported={(workflow) => {
          router.push(`/studio/${workflow.id}`);
        }}
      />
    </>
  );
}
