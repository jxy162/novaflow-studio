import { useState } from "react";
import Link from "next/link";
import { Film, Link2, Search, TriangleAlert } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { StoryboardPromptSource, StoryboardShot } from "@/lib/storyboard";
import { cn } from "@/lib/utils";

const sourceLabels = { ai: "AI 生成", original: "原提示词", template: "本地模板" };

export type StoryboardProposalMetadata = {
  videoTarget?: { providerName: string; modelName: string } | null;
  promptSources?: StoryboardPromptSource[];
  warnings?: string[];
  sourceStoryboardId?: string | null;
};

type Proposal = { title: string; description: string; shots: StoryboardShot[] };

function ShotReview({ proposal, sources }: { proposal: Proposal; sources: StoryboardPromptSource[] }) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("");
  const needle = search.trim().toLowerCase();
  const rows = proposal.shots.map((shot, index) => ({ shot, source: sources[index] })).filter(({ shot, source }) => {
    if (filter && filter !== source) return false;
    return !needle || [shot.shotNumber, shot.title, shot.scene, shot.description, shot.prompt, ...shot.characters]
      .some((value) => value.toLowerCase().includes(needle));
  });
  return (
    <>
      <div className="border-b border-[var(--line)] px-5 pb-4 pt-5">
        <DialogTitle className="pr-10 text-base">{proposal.title}</DialogTitle>
        <DialogDescription className="text-xs">应用前核对画面、运镜和视频提示词。共 {proposal.shots.length} 镜。</DialogDescription>
        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
          <label className="flex min-w-40 flex-1 items-center gap-2 rounded-lg border border-[var(--line-strong)] bg-black/20 px-3 focus-within:border-[var(--accent)]">
            <Search className="size-4 shrink-0 text-[var(--subtle)]" />
            <input type="search" aria-label="搜索镜头" placeholder="镜号、场次、人物或提示词" value={search}
              onChange={(event) => setSearch(event.target.value)} className="h-9 w-full bg-transparent outline-none" />
          </label>
          {sources.length > 0 && (
            <select aria-label="筛选提示词来源" value={filter} onChange={(event) => setFilter(event.target.value)}
              className="h-9 rounded-lg border border-[var(--line-strong)] bg-[var(--panel-2)] px-2">
              <option value="">全部来源</option>
              {Object.entries(sourceLabels).map(([value, label]) => {
                const count = sources.filter((source) => source === value).length;
                return count ? <option value={value} key={value}>{label} ({count})</option> : null;
              })}
            </select>
          )}
          <span role="status" className="text-[var(--muted)]">{rows.length} 镜</span>
        </div>
      </div>
      <div key={needle + ":" + filter} className="scrollbar-thin min-h-0 divide-y divide-[var(--line)] overflow-y-auto px-5">
        {rows.map(({ shot, source }) => (
          <article key={shot.id} className="grid grid-cols-[auto_1fr] gap-3 py-5 text-[13px] leading-6 [overflow-wrap:anywhere]">
            <span className="max-w-16 font-mono text-sm font-semibold leading-6 text-[var(--accent)]">{shot.shotNumber}</span>
            <div className="min-w-0">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-semibold">{shot.title || shot.scene || "未命名镜头"}</h3>
                <span className="shrink-0 text-xs tabular-nums text-[var(--muted)]">{shot.durationSeconds} 秒</span>
              </div>
              <p className="text-xs leading-5 text-[var(--muted)]">
                {[shot.title && shot.scene, shot.shotSize, shot.cameraAngle, shot.cameraMove, shot.characters.join("、"), shot.whiteModelName].filter(Boolean).join(" · ")}
              </p>
              {shot.description && <p className="mt-2 whitespace-pre-wrap text-[var(--muted-strong)]">{shot.description}</p>}
              <div className="mt-3 border-l-2 border-[var(--line-strong)] pl-3">
                <h4 className={cn("mb-1 text-xs font-medium", source === "ai" ? "text-[var(--cyan)]" : "text-[var(--muted)]")}>
                  {sourceLabels[source] || "视频提示词"}
                </h4>
                <p className="whitespace-pre-wrap">{shot.prompt || "未填写"}</p>
              </div>
            </div>
          </article>
        ))}
        {!rows.length && <p className="py-12 text-center text-sm text-[var(--muted)]">没有匹配的镜头，请调整搜索词或来源。</p>}
      </div>
    </>
  );
}

export function StoryboardProposal({ proposal, storyboardId, metadata }: {
  proposal: Proposal;
  storyboardId?: string | null;
  metadata?: StoryboardProposalMetadata;
}) {
  const duration = proposal.shots.reduce((sum, shot) => sum + shot.durationSeconds, 0);
  const copied = storyboardId && metadata?.sourceStoryboardId && metadata.sourceStoryboardId !== storyboardId;
  return (
    <section className="rounded-xl border border-[var(--accent)]/20 bg-[var(--accent)]/[0.035] p-3 text-[11px]" data-testid="agent-storyboard-proposal">
      <div className="flex items-center gap-2">
        <Film className="size-4 shrink-0 text-[var(--accent)]" />
        <h4 className="min-w-0 flex-1 truncate text-xs font-semibold">{proposal.title}</h4>
        <span className="shrink-0 tabular-nums text-[var(--muted)]">{proposal.shots.length} 镜 · {duration.toFixed(1)} 秒</span>
      </div>
      <div className="my-2 divide-y divide-[var(--line)]">
        {proposal.shots.slice(0, 3).map((shot) => (
          <div key={shot.id} className="flex items-center gap-2 py-1.5 text-[var(--muted)]">
            <span className="max-w-12 truncate font-mono text-[var(--accent)]">{shot.shotNumber}</span>
            <span className="min-w-0 flex-1 truncate">{shot.title || shot.description || "未命名镜头"}</span>
            <span className="shrink-0">{[shot.shotSize, shot.cameraMove].filter(Boolean).join(" · ")}</span>
          </div>
        ))}
      </div>
      {metadata?.warnings?.map((warning) => (
        <p className="mb-2 flex items-start gap-1.5 leading-4 text-amber-200" key={warning}>
          <TriangleAlert className="mt-0.5 size-3 shrink-0" />{warning}
        </p>
      ))}
      {copied && <p className="mb-2 leading-4 text-amber-200">原表已更改或删除，本方案已另存为副本。</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Dialog>
          <DialogTrigger className="rounded-md bg-[var(--accent)]/10 px-2.5 py-1.5 font-medium text-[var(--accent)] hover:bg-[var(--accent)]/20" data-testid="agent-review-storyboard">
            查看全部镜头与提示词
          </DialogTrigger>
          <DialogContent className="flex h-[80dvh] max-w-2xl flex-col overflow-hidden p-0">
            <ShotReview proposal={proposal} sources={metadata?.promptSources || []} />
          </DialogContent>
        </Dialog>
        {storyboardId && (
          <Link href={`/storyboards/${storyboardId}`} className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline" data-testid="agent-open-storyboard">
            <Link2 className="size-3" /> 打开分镜表
          </Link>
        )}
      </div>
    </section>
  );
}
