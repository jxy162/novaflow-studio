import { z } from "zod";

const time = z.number().finite().min(0).max(86400);
const cue = z.object({ start: time, end: time, text: z.string().max(800) });
export const FinishingSchema = z.object({
  tone: z.enum(["original", "paper"]).default("original"),
  audioFadeMs: z.number().min(0).max(500).default(0),
  dissolves: z
    .array(
      z.object({
        clip: z.number().int().min(2),
        seconds: z.number().min(0.04).max(3)
      })
    )
    .max(200)
    .default([]),
  titles: z
    .array(
      cue.extend({
        x: z.number().min(0).max(1280).default(640),
        y: z.number().min(0).max(720).default(100),
        size: z.number().min(10).max(180).default(40),
        style: z.enum(["light", "ink", "paper"]).default("light")
      })
    )
    .max(300)
    .default([]),
  captions: z.array(cue).max(2000).default([]),
  recalls: z
    .array(
      z.object({
        start: time,
        end: time,
        parts: z
          .array(z.object({ from: time, to: time, at: time }))
          .min(1)
          .max(20)
      })
    )
    .max(30)
    .default([])
});

export type Finishing = z.infer<typeof FinishingSchema>;
export function validateFinishing(
  raw: unknown,
  duration: number,
  count: number,
  hasAudio: boolean,
  overlap: boolean
) {
  const plan = FinishingSchema.parse(raw ?? {});
  if (overlap && plan.dissolves.length) throw new Error("定时叠化需要把全局转场设为硬切，以保留每镜时长");
  const clips = new Set<number>();
  for (const d of plan.dissolves) {
    if (d.clip > count || clips.has(d.clip)) throw new Error("叠化镜号超出范围或重复：" + d.clip);
    clips.add(d.clip);
  }
  for (const c of [...plan.titles, ...plan.captions, ...plan.recalls]) {
    if ("text" in c && !c.text.trim()) throw new Error("题字或字幕为空，请填写文字或删除该条");
    if (c.end <= c.start || c.end > duration + 0.001) throw new Error("后期时间超出成片或区间为空：" + c.start);
  }
  if (!hasAudio && plan.recalls.length) throw new Error("回放需要开启成片音轨");
  let last = 0;
  for (const r of plan.recalls.sort((a, b) => a.start - b.start)) {
    if (last > r.start) throw new Error("回放时间重叠");
    let cursor = 0;
    for (const p of r.parts) {
      if (
        p.at < cursor - 0.001 ||
        p.to > duration ||
        p.from >= p.to ||
        p.at + p.to - p.from > r.end - r.start + 0.001
      )
        throw new Error("回放原声的区间或放置时间无效");
      cursor = p.at + p.to - p.from;
    }
    last = r.end;
  }
  return plan;
}

function timestamp(seconds: number, ass = false) {
  const n = Math.round(seconds * (ass ? 100 : 1000));
  const scale = ass ? 100 : 1000;
  const pad = (value: number) => String(Math.floor(value)).padStart(2, "0");
  return (
    [pad(n / scale / 3600), pad((n / scale / 60) % 60), pad((n / scale) % 60)].join(":") +
    (ass ? "." : ",") +
    String(n % scale).padStart(ass ? 2 : 3, "0")
  );
}

export function subtitleText(cues: Finishing["captions"]) {
  return (
    [...cues]
      .sort((a, b) => a.start - b.start)
      .map((c, i) =>
        [i + 1, timestamp(c.start) + " --> " + timestamp(c.end), c.text.trim().replace(/[\r\n]+/g, "\n")].join(
          "\n"
        )
      )
      .join("\n\n") + "\n"
  );
}

export function titleTrack(titles: Finishing["titles"], font: string) {
  const lines = [
    "[Script Info]",
    "ScriptType: v4.00+",
    "PlayResX: 1280",
    "PlayResY: 720",
    "ScaledBorderAndShadow: yes",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    "Style: Main," +
      font +
      ",40,&H00E8F6FF,&H00FFFFFF,&H50222014,&H90222014,0,0,0,0,100,100,2,0,1,1.7,1,5,10,10,10,1",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"
  ];
  for (const c of titles) {
    const push = (layer: number, content: string) =>
      lines.push(
        "Dialogue: " +
          [layer, timestamp(c.start, true), timestamp(c.end, true), "Main", "", 0, 0, 0, "", content].join(",")
      );
    const safe = c.text.replace(/[{}\\\r]/g, "");
    if (c.style === "paper") {
      const columns = safe.split("\n");
      const rows = Math.max(...columns.map((s) => Array.from(s).length));
      if (columns.length > 6 || rows > 24) throw new Error("竖排题字最多六列，每列最多 24 字");
      const w = Math.round(columns.length * c.size * 2.15),
        h = Math.round((rows + 1) * c.size * 1.09);
      const x = Math.round(c.x - w / 2),
        y = Math.round(c.y - h / 2);
      push(
        0,
        "{\\an7\\pos(" +
          x +
          "," +
          y +
          ")\\bord1\\3c&HD4E4ED&\\shad0\\1c&HE6F2FA&\\p1}m 0 0 l " +
          w +
          " 0 " +
          w +
          " " +
          h +
          " 0 " +
          h +
          "{\\p0}"
      );
      columns.forEach((col, i) =>
        Array.from(col).forEach((char, j) => {
          const px = Math.round(x + w * (1 - (i + 0.5) / columns.length)),
            py = Math.round(y + (h * (j + 1)) / (rows + 1));
          push(1, "{\\pos(" + px + "," + py + ")\\fs" + c.size + "\\fsp0\\shad0\\bord0\\1c&H282B22&}" + char);
        })
      );
    } else {
      const ink = c.style === "ink" ? "\\1c&H263120&\\3c&HFAF8EA&\\bord2\\shad0" : "";
      push(
        1,
        "{\\fad(250,300)\\pos(" + c.x + "," + c.y + ")\\fs" + c.size + ink + "}" + safe.replace(/\n/g, "\\N")
      );
    }
  }
  return lines.join("\n") + "\n";
}

/** Only extend the handles of the two affected clips. Audio and all later cuts stay on the original clock. */
export function joinFixedTimeline(filters: string[], durations: number[], fps: number, plan: Finishing) {
  const half = durations.map((duration, i) => {
    const d = plan.dissolves.find((item) => item.clip === i + 1);
    return d ? Math.round((Math.min(d.seconds, duration / 2, durations[i - 1] / 2) * fps) / 2) : 0;
  });
  const segments: string[] = [];
  let current = "",
    frames = 0,
    cursor = 0;
  function endGroup() {
    if (!current) return;
    const label = "group" + segments.length;
    filters.push(
      "[" +
        current +
        "]fps=" +
        fps +
        ",tpad=stop_mode=clone:stop=2,trim=end_frame=" +
        frames +
        ",setpts=N/(" +
        fps +
        "*TB)[" +
        label +
        "]"
    );
    segments.push(label);
  }
  durations.forEach((duration, i) => {
    const start = half[i],
      stop = half[i + 1] || 0;
    const tag = "pad" + i;
    filters.push(
      "[v" +
        i +
        "]settb=1/" +
        fps +
        ",tpad=start_mode=clone:start=" +
        start +
        ":stop_mode=clone:stop=" +
        stop +
        "[" +
        tag +
        "]"
    );
    if (!start) {
      endGroup();
      current = tag;
      frames = 0;
    } else {
      filters.push(
        "[" +
          current +
          "][" +
          tag +
          "]xfade=transition=fade:duration=" +
          ((2 * start) / fps).toFixed(6) +
          ":offset=" +
          ((frames - start) / fps).toFixed(6) +
          "[mix" +
          i +
          "]"
      );
      current = "mix" + i;
    }
    frames += Math.round((cursor + duration) * fps) - Math.round(cursor * fps);
    cursor += duration;
  });
  endGroup();
  filters.push(segments.map((s) => "[" + s + "]").join("") + "concat=n=" + segments.length + ":v=1:a=0[vout]");
}

/** Read every quote from the original mix, so overlapping source material never quotes an earlier replacement. */
export function replaceAudio(filters: string[], plan: Finishing, duration: number) {
  const pieces: { start: number; end: number; length: number; delay?: number; quote?: boolean }[] = [];
  let cursor = 0;
  for (const r of plan.recalls) {
    if (r.start > cursor) pieces.push({ start: cursor, end: r.start, length: r.start - cursor });
    r.parts.forEach((p, i) => {
      pieces.push({
        start: p.from,
        end: p.to,
        delay: i === 0 ? p.at : 0,
        length: (r.parts[i + 1]?.at ?? r.end - r.start) - p.at,
        quote: true
      });
    });
    cursor = r.end;
  }
  if (cursor < duration) pieces.push({ start: cursor, end: duration, length: duration - cursor });
  filters.push("[aout]asplit=" + pieces.length + pieces.map((_, i) => "[src" + i + "]").join(""));
  pieces.forEach((p, i) => {
    const fade = Math.min(p.quote ? 0.075 : 0.025, (p.end - p.start) / 3);
    const delay = p.delay || 0;
    filters.push(
      "[src" +
        i +
        "]atrim=start=" +
        p.start +
        ":end=" +
        p.end +
        ",asetpts=PTS-STARTPTS,afade=t=in:d=" +
        fade +
        ",afade=t=out:st=" +
        (p.end - p.start - fade) +
        ":d=" +
        fade +
        ",apad=whole_dur=" +
        p.length +
        ",atrim=duration=" +
        p.length +
        (delay ? ",adelay=" + Math.round(delay * 1000) + ":all=1" : "") +
        "[seg" +
        i +
        "]"
    );
  });
  filters.push(pieces.map((_, i) => "[seg" + i + "]").join("") + "concat=n=" + pieces.length + ":v=0:a=1[quoted]");
}
