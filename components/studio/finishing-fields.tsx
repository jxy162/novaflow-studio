"use client";

import { useState } from "react";
import { FinishingSchema, type Finishing } from "@/lib/finishing";

type Props = {
  config: Record<string, unknown>;
  onChange: (patch: Record<string, unknown>) => void;
  disabled?: boolean;
};

const control = "w-full min-w-0 rounded border border-white/10 bg-black/30 px-2 py-1.5 text-[11px]";
const section = "border-t border-white/10 py-2";
const action = "rounded border border-white/10 px-2 py-1 text-[11px] hover:bg-white/10";

function NumberField({
  label,
  value,
  set,
  step = 0.01
}: {
  label: string;
  value: number;
  set: (n: number) => void;
  step?: number;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="min-w-0 flex-1">
      {label}
      <input
        className={control}
        type="number"
        min={0}
        step={step}
        value={draft ?? value}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft && Number.isFinite(Number(draft))) set(Math.max(0, Number(draft)));
          setDraft(null);
        }}
      />
    </label>
  );
}

export function FinishingFields({ config, onChange, disabled }: Props) {
  const parsed = FinishingSchema.safeParse(config.finishing ?? {});
  const plan = parsed.success ? parsed.data : FinishingSchema.parse({});
  function update(patch: Partial<Finishing>) {
    onChange({ finishing: { ...plan, ...patch }, ...(patch.dissolves?.length ? { transition: "cut" } : {}) });
  }
  const label = `定时叠化 ${plan.dissolves.length} · 题字 ${plan.titles.length} · 字幕 ${plan.captions.length} · 回放 ${plan.recalls.length}`;
  if (!parsed.success)
    return (
      <div className="text-xs text-amber-300">
        后期参数无效，{parsed.error.issues[0].path.join(".")}{" "}
        <button disabled={disabled} className={action} onClick={() => onChange({ finishing: {} })}>
          重置后期
        </button>
      </div>
    );
  return (
    <details className="rounded-lg border border-white/10 bg-black/10 p-2 text-[11px]">
      <summary className="cursor-pointer font-medium">
        成片后期<span className="block pt-1 text-[10px] text-[var(--subtle)]">{label}</span>
      </summary>
      <fieldset disabled={disabled} className="mt-2 min-w-0 space-y-2">
        <p className="leading-4 text-[var(--subtle)]">以成片秒数定位。导出时应用，剪辑预览显示原片。</p>
        <div className="grid grid-cols-2 gap-2">
          <label>
            统一调色
            <select
              className={control}
              value={plan.tone}
              onChange={(e) => update({ tone: e.target.value as Finishing["tone"] })}
            >
              <option value="original">原色</option>
              <option value="paper">青影暖纸</option>
            </select>
          </label>
          <NumberField
            label="音频淡入出 ms"
            step={1}
            value={plan.audioFadeMs}
            set={(audioFadeMs) => update({ audioFadeMs: Math.min(500, audioFadeMs) })}
          />
        </div>
        <details className={section}>
          <summary className="cursor-pointer">定时叠化 · {plan.dissolves.length}</summary>
          <p className="my-2 text-[var(--subtle)]">按第几段进入叠化，其他位置硬切。保留总片长。</p>
          {plan.dissolves.length > 0 && config.transition !== "cut" && (
            <button className={action} onClick={() => onChange({ transition: "cut" })}>
              请先停用全局转场
            </button>
          )}
          {plan.dissolves.map((d, i) => (
            <div key={i} className="mb-2 flex items-end gap-1">
              <NumberField
                label="第几段"
                value={d.clip}
                step={1}
                set={(n) =>
                  update({
                    dissolves: plan.dissolves.map((v, j) =>
                      j === i ? { ...v, clip: Math.max(2, Math.round(n)) } : v
                    )
                  })
                }
              />
              <NumberField
                label="时长 s"
                value={d.seconds}
                set={(n) =>
                  update({
                    dissolves: plan.dissolves.map((v, j) =>
                      j === i ? { ...v, seconds: Math.max(0.04, Math.min(3, n)) } : v
                    )
                  })
                }
              />
              <button
                className={action}
                onClick={() => update({ dissolves: plan.dissolves.filter((_, j) => j !== i) })}
              >
                删除
              </button>
            </div>
          ))}
          <button
            className={action}
            onClick={() =>
              update({
                dissolves: [
                  ...plan.dissolves,
                  { clip: Math.max(1, ...plan.dissolves.map((v) => v.clip)) + 1, seconds: 0.35 }
                ]
              })
            }
          >
            添加叠化
          </button>
        </details>
        {(["titles", "captions", "recalls"] as const).map((key) => {
          const items = plan[key];
          const title = { titles: "画面题字", captions: "可关闭字幕", recalls: "原声回放" }[key];
          const replace = (i: number, patch: Record<string, unknown>) =>
            update({ [key]: items.map((c, j) => (i === j ? { ...c, ...patch } : c)) });
          return (
            <details key={key} className={section}>
              <summary className="cursor-pointer">
                {title} · {items.length}
              </summary>
              {items.map((item, i) => (
                <details key={i} className="my-2 rounded bg-white/5 p-2">
                  <summary className="cursor-pointer truncate">
                    {item.start}–{item.end}s　{"text" in item ? item.text : "替换音频"}
                  </summary>
                  <div className="my-2 flex gap-1">
                    <NumberField label="开始 s" value={item.start} set={(start) => replace(i, { start })} />
                    <NumberField label="结束 s" value={item.end} set={(end) => replace(i, { end })} />
                  </div>
                  {"text" in item && (
                    <textarea
                      aria-label={title}
                      rows={2}
                      maxLength={800}
                      className={control}
                      value={item.text}
                      onChange={(e) => replace(i, { text: e.target.value })}
                    />
                  )}
                  {"style" in item && (
                    <>
                      <select
                        className={control}
                        aria-label="题字样式"
                        value={item.style}
                        onChange={(e) => replace(i, { style: e.target.value })}
                      >
                        <option value="light">浅字</option>
                        <option value="ink">墨字</option>
                        <option value="paper">纸签竖排 · 换行分列</option>
                      </select>
                      <div className="my-2 flex gap-1">
                        {(["x", "y", "size"] as const).map((k) => (
                          <NumberField
                            key={k}
                            label={{ x: "横 1280", y: "纵 720", size: "字号" }[k]}
                            value={item[k]}
                            step={1}
                            set={(v) =>
                              replace(i, {
                                [k]: Math.min(
                                  { x: 1280, y: 720, size: 180 }[k],
                                  Math.max(k === "size" ? 10 : 0, v)
                                )
                              })
                            }
                          />
                        ))}
                      </div>
                    </>
                  )}
                  {"parts" in item && (
                    <>
                      <p>从原始混音截取，放到替换区间内。</p>
                      {item.parts.map((part, p) => (
                        <div className="my-2 flex items-end gap-1" key={p}>
                          {(["from", "to", "at"] as const).map((k) => (
                            <NumberField
                              key={k}
                              label={{ from: "取自", to: "取至", at: "偏移" }[k]}
                              value={part[k]}
                              set={(v) =>
                                replace(i, {
                                  parts: item.parts.map((it, j) => (p === j ? { ...it, [k]: v } : it))
                                })
                              }
                            />
                          ))}
                          {item.parts.length > 1 && (
                            <button
                              className={action}
                              onClick={() => replace(i, { parts: item.parts.filter((_, j) => j !== p) })}
                            >
                              −
                            </button>
                          )}
                        </div>
                      ))}
                      <button
                        className={action}
                        onClick={() => replace(i, { parts: [...item.parts, { from: 0, to: 1, at: 0 }] })}
                      >
                        添加片段
                      </button>
                    </>
                  )}
                  <button className={action} onClick={() => update({ [key]: items.filter((_, j) => i !== j) })}>
                    删除
                  </button>
                </details>
              ))}
              <button
                className={action}
                onClick={() => {
                  const start = items.at(-1)?.end ?? 0;
                  const item = {
                    start,
                    end: start + 2,
                    ...(key === "recalls" ? { parts: [{ from: 0, to: 2, at: 0 }] } : { text: "新内容" })
                  };
                  update({ [key]: [...items, item] });
                }}
              >
                添加{title}
              </button>
            </details>
          );
        })}
      </fieldset>
    </details>
  );
}
