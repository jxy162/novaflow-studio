import Link from "next/link";
import {
  ArrowRight,
  Boxes,
  Clapperboard,
  Clock3,
  FolderKanban,
  Images,
  Play,
  Plus,
  Sparkles,
  Workflow
} from "lucide-react";
import { query } from "@/lib/db";
import { requirePageUser } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/primitives";
import { formatDate, runTime, statusClass, statusLabel } from "@/lib/utils";

export const metadata = { title: "概览" };
export const dynamic = "force-dynamic";

type WorkflowRow = {
  id: string;
  name: string;
  description: string;
  updated_at: string;
  run_count: number;
  last_run_at: string | null;
};

type RunRow = {
  id: string;
  workflow_id: string;
  workflow_name: string;
  status: string;
  progress: number;
  created_at: string;
  total_tokens: string | number;
};

type AssetRow = {
  id: string;
  name: string;
  kind: string;
  thumbnail_path: string | null;
  storage_path: string;
  created_at: string;
};

export default async function DashboardPage() {
  const user = await requirePageUser();
  const [counts, workflows, runs, providers, assets, completed] = await Promise.all([
    query<{ workflows: number; runs: number; assets: number; providers: number; tokens: string }>(
      `SELECT
        (SELECT count(*)::int FROM workflows WHERE created_by = $1) AS workflows,
        (SELECT count(*)::int FROM runs WHERE created_by = $1) AS runs,
        (SELECT count(*)::int FROM assets WHERE owner_id = $1) AS assets,
        (SELECT count(*)::int FROM providers) AS providers,
        (SELECT COALESCE(sum(total_tokens), 0)::text FROM runs WHERE created_by = $1) AS tokens`,
      [user.id]
    ),
    query<WorkflowRow>(
      `SELECT w.id, w.name, w.description, w.updated_at,
              (SELECT count(*)::int FROM runs r WHERE r.workflow_id = w.id AND r.created_by = $1) AS run_count,
              (SELECT max(r.created_at) FROM runs r WHERE r.workflow_id = w.id AND r.created_by = $1) AS last_run_at
         FROM workflows w
        WHERE w.created_by = $1
        ORDER BY w.updated_at DESC
        LIMIT 6`,
      [user.id]
    ),
    query<RunRow>(
      `SELECT id, workflow_id, workflow_name, status, progress, created_at, total_tokens
         FROM runs WHERE created_by = $1 ORDER BY created_at DESC LIMIT 8`,
      [user.id]
    ),
    query<{ count: number }>("SELECT count(*)::int AS count FROM providers"),
    query<AssetRow>(
      `SELECT id, name, kind, thumbnail_path, storage_path, created_at
         FROM assets WHERE owner_id = $1 AND kind = 'video' ORDER BY created_at DESC LIMIT 4`,
      [user.id]
    ),
    query<{ succeeded: number; total: number }>(
      `SELECT count(*) FILTER (WHERE status = 'succeeded')::int AS succeeded, count(*)::int AS total
         FROM runs WHERE created_by = $1 AND status IN ('succeeded','failed','cancelled')`,
      [user.id]
    )
  ]);
  const stats = counts.rows[0];
  const successRate = completed.rows[0]?.total
    ? Math.round((completed.rows[0].succeeded / completed.rows[0].total) * 100)
    : 0;
  const providerCount = providers.rows[0]?.count || 0;
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "早上好" : hour < 18 ? "下午好" : "晚上好";

  return (
    <div className="mx-auto max-w-[1480px] px-5 pb-24 pt-7 sm:px-8 lg:px-10 lg:pb-12 lg:pt-9">
      <header className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--accent)]">
            <span className="size-1.5 rounded-full bg-[var(--accent)] shadow-[0_0_10px_var(--accent)]" />
            Studio overview
          </div>
          <h1 className="text-3xl font-semibold tracking-[-0.045em]">
            {greeting}，{user.name.split(" ")[0]}
          </h1>
          <p className="mt-1.5 text-sm text-[var(--muted)]">把零散的模型调用，沉淀成可复用的视频生产流程。</p>
        </div>
        <Button asChild size="lg">
          <Link href="/projects?create=1">
            <Plus className="size-4" />
            新建工作流
          </Link>
        </Button>
      </header>

      {providerCount === 0 ? (
        <div className="mb-5 flex flex-col gap-4 rounded-2xl border border-[var(--accent)]/15 bg-[linear-gradient(100deg,rgba(198,255,74,.065),rgba(198,255,74,.015))] p-5 sm:flex-row sm:items-center">
          <div className="grid size-11 shrink-0 place-items-center rounded-xl border border-[var(--accent)]/15 bg-[var(--accent)]/[0.07]">
            <Boxes className="size-5 text-[var(--accent)]" />
          </div>
          <div className="flex-1">
            <div className="text-sm font-medium">先连接一个视频模型</div>
            <p className="mt-1 text-xs leading-5 text-[var(--muted)]">
              添加 fal、Replicate、Runway API Key，或配置任意兼容 HTTP 轮询协议的自定义服务。
            </p>
          </div>
          {user.role === "admin" ? (
            <Button asChild variant="secondary" size="sm">
              <Link href="/settings/providers">
                配置模型服务
                <ArrowRight className="size-3.5" />
              </Link>
            </Button>
          ) : (
            <span className="text-[11px] text-[var(--subtle)]">请联系管理员配置模型服务</span>
          )}
        </div>
      ) : null}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {[
          { label: "工作流", value: stats?.workflows || 0, icon: FolderKanban, note: "已保存项目" },
          { label: "运行任务", value: stats?.runs || 0, icon: Clapperboard, note: "累计生成任务" },
          { label: "媒体资产", value: stats?.assets || 0, icon: Images, note: "图片与视频" },
          { label: "Token 用量", value: Number(stats?.tokens || 0).toLocaleString("zh-CN"), icon: Sparkles, note: "累计模型 Token" },
          { label: "成功率", value: `${successRate}%`, icon: Sparkles, note: "已完成任务" }
        ].map((item, index) => (
          <div key={item.label} className="panel animate-slide-up rounded-2xl p-4" style={{ animationDelay: `${index * 45}ms` }}>
            <div className="flex items-center justify-between">
              <span className="text-xs text-[var(--muted)]">{item.label}</span>
              <item.icon className="size-4 text-[var(--subtle)]" />
            </div>
            <div className="mt-4 text-3xl font-semibold tracking-[-0.05em]">{item.value}</div>
            <div className="mt-1 text-[10px] text-[var(--subtle)]">{item.note}</div>
          </div>
        ))}
      </section>

      <div className="mt-5 grid gap-5 xl:grid-cols-[1.45fr_.85fr]">
        <section className="panel overflow-hidden rounded-2xl">
          <div className="flex items-center justify-between border-b border-white/[0.065] px-5 py-4">
            <div>
              <h2 className="text-sm font-medium">最近项目</h2>
              <p className="mt-0.5 text-[11px] text-[var(--subtle)]">继续编辑，或用相同流程再生成一版</p>
            </div>
            <Link href="/projects" className="inline-flex items-center gap-1 text-xs text-[var(--muted)] transition hover:text-white">
              全部项目 <ArrowRight className="size-3" />
            </Link>
          </div>
          {workflows.rows.length ? (
            <div className="grid gap-px bg-white/[0.055] sm:grid-cols-2">
              {workflows.rows.map((workflow, index) => (
                <Link
                  key={workflow.id}
                  href={`/studio/${workflow.id}`}
                  className="group relative bg-[#111318] p-4 transition hover:bg-[#15181e]"
                >
                  <div className="mb-5 flex items-start justify-between">
                    <div
                      className="relative flex h-20 w-full items-end overflow-hidden rounded-xl border border-white/[0.065] p-3"
                      style={{
                        background:
                          index % 3 === 0
                            ? "linear-gradient(135deg, rgba(198,255,74,.12), rgba(24,27,20,.5) 60%, rgba(104,128,50,.12))"
                            : index % 3 === 1
                              ? "linear-gradient(135deg, rgba(182,146,255,.12), rgba(24,22,32,.5) 60%, rgba(86,207,225,.07))"
                              : "linear-gradient(135deg, rgba(255,138,101,.1), rgba(28,22,19,.5) 60%, rgba(198,255,74,.06))"
                      }}
                    >
                      <div className="absolute inset-0 noise-grid opacity-35" />
                      <div className="relative flex items-center gap-1.5 text-[10px] text-white/55">
                        <Workflow className="size-3" />
                        {workflow.run_count} runs
                      </div>
                      <div className="absolute right-3 top-3 grid size-7 place-items-center rounded-lg bg-black/25 text-white/60 opacity-0 backdrop-blur transition group-hover:opacity-100">
                        <Play className="size-3.5 fill-current" />
                      </div>
                    </div>
                  </div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{workflow.name}</div>
                      <div className="mt-1 line-clamp-1 text-[11px] text-[var(--subtle)]">
                        {workflow.description || "节点式视频工作流"}
                      </div>
                    </div>
                    <span className="shrink-0 text-[10px] text-[var(--subtle)]">{runTime(workflow.updated_at)}</span>
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <div className="grid min-h-64 place-items-center p-8 text-center">
              <div>
                <div className="mx-auto mb-4 grid size-12 place-items-center rounded-2xl border border-white/[0.08] bg-white/[0.025]">
                  <Workflow className="size-5 text-[var(--subtle)]" />
                </div>
                <div className="text-sm font-medium">还没有工作流</div>
                <p className="mt-1 text-xs text-[var(--subtle)]">从文生视频或图生视频模板开始。</p>
                <Button asChild size="sm" className="mt-5">
                  <Link href="/projects?create=1">创建第一个项目</Link>
                </Button>
              </div>
            </div>
          )}
        </section>

        <div className="space-y-5">
          <section className="panel rounded-2xl">
            <div className="flex items-center justify-between border-b border-white/[0.065] px-5 py-4">
              <h2 className="text-sm font-medium">运行动态</h2>
              <Link href="/runs" className="text-[11px] text-[var(--subtle)] hover:text-white">查看全部</Link>
            </div>
            {runs.rows.length ? (
              <div className="divide-y divide-white/[0.055]">
                {runs.rows.slice(0, 5).map((run) => (
                  <Link key={run.id} href={`/runs?run=${run.id}`} className="flex items-center gap-3 px-5 py-3.5 transition hover:bg-white/[0.025]">
                    <span className={`size-1.5 shrink-0 rounded-full ${run.status === "running" ? "bg-[var(--accent)] shadow-[0_0_8px_var(--accent)]" : run.status === "succeeded" ? "bg-[var(--success)]" : run.status === "failed" ? "bg-[var(--danger)]" : "bg-[var(--subtle)]"}`} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium">{run.workflow_name}</div>
                      <div className="mt-1 flex items-center gap-2 text-[10px] text-[var(--subtle)]">
                        <Clock3 className="size-2.5" />
                        {runTime(run.created_at)}
                        <span>·</span>
                        <span>{Number(run.total_tokens || 0).toLocaleString("zh-CN")} tokens</span>
                      </div>
                    </div>
                    <Badge className={statusClass(run.status)}>{statusLabel(run.status)}</Badge>
                  </Link>
                ))}
              </div>
            ) : (
              <div className="px-5 py-10 text-center text-xs text-[var(--subtle)]">运行工作流后，任务状态会显示在这里。</div>
            )}
          </section>

          <section className="panel rounded-2xl p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-medium">最近资产</h2>
              <Link href="/assets" className="text-[11px] text-[var(--subtle)] hover:text-white">资产库</Link>
            </div>
            {assets.rows.length ? (
              <div className="grid grid-cols-2 gap-2">
                {assets.rows.map((asset) => (
                  <Link key={asset.id} href="/assets" className="group relative aspect-[4/3] overflow-hidden rounded-xl border border-white/[0.07] bg-white/[0.025]">
                    {asset.thumbnail_path ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={`/api/files/${asset.thumbnail_path}`}
                        alt={asset.name}
                        className="size-full object-cover transition duration-500 group-hover:scale-105"
                      />
                    ) : (
                      <div className="grid size-full place-items-center">
                        <Images className="size-5 text-[var(--subtle)]" />
                      </div>
                    )}
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-2 pt-6">
                      <span className="line-clamp-1 text-[9px] text-white/70">{asset.name}</span>
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-white/[0.08] px-4 py-8 text-center text-xs text-[var(--subtle)]">
                生成的视频会自动出现在资产库
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}


