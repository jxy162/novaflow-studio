"use client";

import { useMemo } from "react";
import { cn } from "@/lib/utils";

type HeatDay = { date: string; runs: number; tokens: string | number };

function dateKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

export function ContributionHeatmap({ data }: { data: HeatDay[] }) {
  const model = useMemo(() => {
    const byDate = new Map(data.map((item) => [item.date, item]));
    const end = new Date();
    end.setHours(12, 0, 0, 0);
    const rawStart = new Date(end);
    rawStart.setDate(rawStart.getDate() - 364);
    const start = new Date(rawStart);
    start.setDate(start.getDate() - start.getDay());

    const days: { date: string; weekday: number; runs: number; tokens: number }[] = [];
    const cursor = new Date(start);
    while (cursor <= end) {
      const key = dateKey(cursor);
      const item = byDate.get(key);
      days.push({
        date: key,
        weekday: cursor.getDay(),
        runs: Number(item?.runs || 0),
        tokens: Number(item?.tokens || 0)
      });
      cursor.setDate(cursor.getDate() + 1);
    }
    const maxRuns = Math.max(1, ...days.map((day) => day.runs));
    const thresholds = [maxRuns * 0.25, maxRuns * 0.5, maxRuns * 0.75];
    const monthLabels: { week: number; label: string }[] = [];
    let previousMonth = -1;
    for (let week = 0; week < Math.ceil(days.length / 7); week += 1) {
      const first = days[week * 7];
      if (!first) continue;
      const month = new Date(`${first.date}T12:00:00`).getMonth();
      if (month !== previousMonth) {
        monthLabels.push({
          week,
          label: new Intl.DateTimeFormat("zh-CN", { month: "short" }).format(new Date(`${first.date}T12:00:00`))
        });
        previousMonth = month;
      }
    }
    return {
      days,
      maxRuns,
      thresholds,
      monthLabels,
      totalRuns: days.reduce((sum, day) => sum + day.runs, 0),
      totalTokens: days.reduce((sum, day) => sum + day.tokens, 0)
    };
  }, [data]);

  return (
    <section className="panel rounded-2xl p-5">
      <div className="mb-5 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-sm font-medium">生成活跃度</h2>
          <p className="mt-1 text-[11px] text-[var(--subtle)]">近一年按天统计生成任务与 Token 消耗</p>
        </div>
        <div className="text-[10px] text-[var(--subtle)]">
          <span className="text-[var(--muted-strong)]">{model.totalRuns.toLocaleString("zh-CN")}</span> 次生成 ·{" "}
          <span className="text-[var(--muted-strong)]">{model.totalTokens.toLocaleString("zh-CN")}</span> tokens
        </div>
      </div>
      <div className="scrollbar-thin overflow-x-auto pb-2">
        <div className="flex min-w-[760px] gap-2">
          <div className="grid h-[112px] grid-rows-7 gap-[3px] pt-[19px] text-[8px] text-[var(--subtle)]">
            {["日", "一", "二", "三", "四", "五", "六"].map((day, index) => (
              <span key={day} className="flex h-[11px] items-center leading-none">
                {index % 2 === 1 ? day : ""}
              </span>
            ))}
          </div>
          <div className="flex-1">
            <div className="relative mb-1 h-[17px]">
              {model.monthLabels.map((item) => (
                <span
                  key={`${item.label}-${item.week}`}
                  className="absolute top-0 text-[8px] text-[var(--subtle)]"
                  style={{ left: item.week * 14 }}
                >
                  {item.label}
                </span>
              ))}
            </div>
            <div
              className="grid grid-flow-col gap-[3px]"
              style={{ gridTemplateRows: "repeat(7, 11px)", gridAutoColumns: "11px" }}
            >
              {model.days.map((day) => {
                const level =
                  day.runs === 0
                    ? 0
                    : day.runs <= model.thresholds[0]
                      ? 1
                      : day.runs <= model.thresholds[1]
                        ? 2
                        : day.runs <= model.thresholds[2]
                          ? 3
                          : 4;
                return (
                  <div
                    key={day.date}
                    title={`${day.date}：${day.runs} 次生成 · ${day.tokens.toLocaleString("zh-CN")} tokens`}
                    className={cn(
                      "rounded-[2px] border border-white/[0.035] transition hover:scale-125",
                      level === 0 && "bg-white/[0.045]",
                      level === 1 && "bg-[#2e401a]",
                      level === 2 && "bg-[#557b28]",
                      level === 3 && "bg-[#8bc440]",
                      level === 4 && "bg-[var(--accent)]"
                    )}
                  />
                );
              })}
            </div>
          </div>
        </div>
      </div>
      <div className="mt-3 flex items-center justify-end gap-1.5 text-[8px] text-[var(--subtle)]">
        <span className="mr-1">少</span>
        {[0, 1, 2, 3, 4].map((level) => (
          <span
            key={level}
            className={cn(
              "size-[10px] rounded-[2px] border border-white/[0.035]",
              level === 0 && "bg-white/[0.045]",
              level === 1 && "bg-[#2e401a]",
              level === 2 && "bg-[#557b28]",
              level === 3 && "bg-[#8bc440]",
              level === 4 && "bg-[var(--accent)]"
            )}
          />
        ))}
        <span className="ml-1">多</span>
      </div>
    </section>
  );
}
