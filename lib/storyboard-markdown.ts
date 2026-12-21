import {
  MAX_STORYBOARD_SHOTS,
  STORYBOARD_SHOT_SIZES,
  StoryboardShotSchema,
  createStoryboardShotId,
  normalizeStoryboardShots,
  storyboardTotalDuration,
  type StoryboardShot
} from "./storyboard";
import type { CharacterInput, WhiteModelInput } from "./character";

export type StoryboardMarkdownFormat = "table" | "headings" | "blocks" | "numbered-headings" | "empty";

export type StoryboardMarkdownParseResult = {
  title: string;
  description: string;
  shots: StoryboardShot[];
  characterNames: string[];
  whiteModelNames: string[];
  warnings: string[];
  format: StoryboardMarkdownFormat;
};

type FieldKey =
  | "shotNumber"
  | "scene"
  | "title"
  | "shotSize"
  | "cameraMove"
  | "cameraAngle"
  | "durationSeconds"
  | "description"
  | "dialogue"
  | "narration"
  | "characters"
  | "whiteModelName"
  | "props"
  | "sound"
  | "transition"
  | "prompt"
  | "notes"
  | "characterIds"
  | "whiteModelId"
  | "videoNodeId";

type MutableShot = Partial<StoryboardShot> & { _filled?: boolean };

const HEADER_ALIASES: Array<[Exclude<FieldKey, "characterIds" | "whiteModelId" | "videoNodeId">, string[]]> = [
  [
    "shotNumber",
    ["镜号", "镜头号", "镜头编号", "镜号编号", "镜号/镜头", "镜头序号", "序号", "shot", "shotno", "shotno.", "shotnumber", "no", "no.", "#", "编号"]
  ],
  ["scene", ["场次", "场景", "场", "scene", "场次/场景", "幕次"]],
  ["title", ["镜头标题", "标题", "镜头名称", "镜头名", "镜头", "shot title", "title"]],
  ["shotSize", ["景别", "镜头景别", "构图景别", "shot size", "shotsize", "framing"]],
  ["cameraMove", ["运镜", "运镜方式", "镜头运动", "摄影机运动", "运动", "camera move", "cameramove", "camera movement", "camera"]],
  ["cameraAngle", ["机位", "机位角度", "拍摄角度", "镜头角度", "角度", "机位/角度", "camera angle", "cameraangle", "angle"]],
  ["durationSeconds", ["时长", "时长(秒)", "时长（秒）", "镜头时长", "预计时长", "duration", "duration(s)", "duration（s）", "seconds", "秒"]],
  ["description", ["画面", "画面描述", "画面内容", "镜头内容", "分镜描述", "分镜内容", "视觉描述", "描述", "内容", "action", "description", "visual", "visual description"]],
  ["dialogue", ["台词", "对白", "人物台词", "对话", "dialogue", "dialog"]],
  ["narration", ["旁白", "画外音", "独白", "旁白/独白", "narration", "voiceover", "voice over"]],
  ["characters", ["人物", "出场人物", "角色", "演员", "人物/角色", "人物/角色（姓名）", "characters", "cast"]],
  ["whiteModelName", ["白模", "白模设计", "白模名称", "白模/站位", "走位", "站位", "blocking", "white model", "whitemodel"]],
  ["props", ["道具", "props", "prop"]],
  ["sound", ["音效", "声音", "音乐", "环境声", "音效/音乐", "sound", "audio", "sfx"]],
  ["transition", ["转场", "transition"]],
  ["prompt", ["提示词", "ai提示词", "ai 提示词", "生成提示词", "视频提示词", "画面提示词", "prompt", "generation prompt"]],
  ["notes", ["备注", "说明", "注意事项", "notes", "note"]]
];

const FIELD_ALIASES = new Map<string, FieldKey>();
for (const [field, aliases] of HEADER_ALIASES) {
  for (const alias of aliases) FIELD_ALIASES.set(normalizeHeader(alias), field);
}

const NON_SHOT_HEADING = /(分镜表|镜头列表|镜头清单|人物设定|角色设定|人物介绍|角色介绍|白模|场景设定|世界观|道具设定|台词稿|使用说明|注意事项|生成记录|制作说明|制作备注|修改记录|版本记录|storyboard|character|white[\s-]?model)/i;
const SHOT_PREFIX = /^(镜头|镜号|分镜|shot)/i;
const SCENE_HEADING =
  /^(?:第\s*([0-9一二三四五六七八九十百零〇]+)\s*场|场次\s*[:：#\-—]?\s*([^：:]{1,30})|场景\s*[:：#\-—]?\s*([^：:]{1,30})|scene\s*[:#\-]?\s*([0-9A-Za-z]+))/i;
const NUMBERED_HEADING = /^([0-9]{1,3}|[一二三四五六七八九十]{1,3})\s*[.、．)）\-—]\s*(.+)$/;
const SEPARATOR_ROW_CELL = /^:?-{2,}:?$/;

function normalizeHeader(value: string): string {
  return value
    .replace(/<\/?[^>]+>/g, "")
    .replace(/[*_`~]/g, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/[：:]/g, "");
}

function stripMarkdownInline(value: string): string {
  return value
    .replace(/<\/?[^>]+>/g, (match) => (/^<br\s*\/?>$/i.test(match) ? "\n" : ""))
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\\\|/g, "|")
    .trim();
}

function cleanPreambleLine(value: string): string {
  const cleaned = stripMarkdownInline(value.replace(/^\s*>\s?/, "").replace(/^\s*[-*•+]\s+/, ""));
  if (!cleaned) return "";
  if (/^(?:\*\*)?(?:镜头数|预计总时长|总时长|total\s*shots?|total\s*duration)/i.test(cleaned)) return "";
  return cleaned;
}

function isTableLine(line: string): boolean {
  return line.includes("|") && line.trim().length > 0;
}

function splitTableRow(line: string): string[] {
  let text = line.trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);
  const cells: string[] = [];
  let current = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\\" && text[index + 1] === "|") {
      current += "|";
      index += 1;
    } else if (char === "|") {
      cells.push(stripMarkdownInline(current));
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(stripMarkdownInline(current));
  return cells;
}

function isSeparatorRow(line: string): boolean {
  if (!isTableLine(line)) return false;
  const cells = splitTableRow(line);
  return cells.length >= 2 && cells.every((cell) => SEPARATOR_ROW_CELL.test(cell.replace(/\s+/g, "")));
}

function splitCharacters(value: string): string[] {
  return Array.from(
    new Set(
      value
        .replace(/<br\s*\/?>/gi, "、")
        .split(/[、,，/／|｜;；\n]+|\s{2,}/)
        .map((item) =>
          stripMarkdownInline(item)
            .replace(/[（(][^）)]*[）)]\s*$/, "")
            .replace(/^[-*•\s]+/, "")
            .trim()
        )
        .filter(Boolean)
    )
  ).slice(0, 24);
}

function parseDuration(value: string, fallback = 5): number {
  const text = value.trim().toLowerCase();
  if (!text) return fallback;
  const colon = text.match(/^(?:(\d{1,2}):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
  if (colon) {
    const hours = Number(colon[1] || 0);
    const minutes = Number(colon[2]);
    const seconds = Number(colon[3]);
    return Math.max(0, Math.min(600, hours * 3600 + minutes * 60 + seconds));
  }
  const numeric = Number(text.replace(/(秒|s|sec|seconds?)$/, "").replace(",", ".").trim());
  if (Number.isFinite(numeric)) return Math.max(0, Math.min(600, Math.round(numeric * 1000) / 1000));
  return fallback;
}

function cleanHeadingTitle(value: string): string {
  return stripMarkdownInline(value)
    .replace(/^[《【\[]?\s*(?:分镜表|分镜头脚本|镜头脚本|故事板|storyboard)\s*[》】\]]?/i, "")
    .replace(/[《》【】\[\]]/g, "")
    .replace(/^[\s\-—:：·|]+|[\s\-—:：·|]+$/g, "")
    .replace(/\s*(?:分镜表|分镜头脚本|故事板|storyboard)\s*$/i, "")
    .trim();
}

function inferTitle(markdown: string, filename?: string): { title: string; description: string; frontmatterEnd: number } {
  const lines = markdown.split("\n");
  let title = "";
  let description = "";
  let frontmatterEnd = 0;
  if (lines[0]?.trim() === "---") {
    const closing = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
    if (closing > 0) {
      frontmatterEnd = closing + 1;
      for (const line of lines.slice(1, closing)) {
        const match = line.match(/^\s*(title|标题|description|描述)\s*[:：]\s*(.*)$/i);
        if (!match) continue;
        if (/^(title|标题)$/i.test(match[1])) title = stripMarkdownInline(match[2]).replace(/^["']|["']$/g, "").trim();
        else description = stripMarkdownInline(match[2]).replace(/^["']|["']$/g, "").trim();
      }
    }
  }
  if (!title) {
    for (let index = frontmatterEnd; index < lines.length; index += 1) {
      const match = lines[index].match(/^#\s+(.+)$/);
      if (!match) continue;
      const heading = stripMarkdownInline(match[1]);
      if (/^(分镜表|分镜头脚本|故事板|storyboard)$/i.test(heading)) continue;
      title = cleanHeadingTitle(heading);
      if (title) break;
    }
  }
  if (!title && filename) {
    title = filename
      .replace(/\.[A-Za-z0-9]{1,8}$/, "")
      .replace(/[-_]+/g, " ")
      .replace(/\s*(分镜表|分镜头脚本|故事板|storyboard)\s*$/i, "")
      .trim();
  }
  return { title: title || "未命名分镜表", description, frontmatterEnd };
}

function headerFieldMap(headers: string[]): Map<number, FieldKey> {
  const normalized = headers.map(normalizeHeader);
  const hasExplicitShotNumber = normalized.some((header) => header === "镜号" || header === "镜头号" || header === "镜头编号" || header === "镜号编号" || header === "镜头序号" || header === "序号" || header === "shot" || header === "shotno" || header === "shotnumber");
  const mapped = new Map<number, FieldKey>();
  headers.forEach((header, index) => {
    const key = normalizeHeader(header);
    let field = FIELD_ALIASES.get(key);
    if (key === "镜头") field = hasExplicitShotNumber ? "title" : "shotNumber";
    if (field && !Array.from(mapped.values()).includes(field)) mapped.set(index, field);
  });
  return mapped;
}

function isStoryboardTable(mapped: Map<number, FieldKey>): boolean {
  const fields = new Set(mapped.values());
  return (
    fields.has("description") ||
    fields.has("shotNumber") ||
    (fields.has("durationSeconds") && fields.has("shotSize"))
  );
}

function rowToShot(
  cells: string[],
  mapped: Map<number, FieldKey>,
  index: number,
  scene: string,
  idFactory: () => string
): StoryboardShot | null {
  const raw: MutableShot = { id: idFactory(), scene };
  let hasContent = false;
  for (const [column, field] of mapped.entries()) {
    const value = (cells[column] || "").trim();
    if (!value) continue;
    if (field === "durationSeconds") raw.durationSeconds = parseDuration(value, 5);
    else if (field === "characters") raw.characters = splitCharacters(value);
    else if (field === "shotNumber") raw.shotNumber = value;
    else {
      (raw as Record<string, unknown>)[field] = value;
    }
    if (!["scene"].includes(field)) hasContent = true;
  }
  if (!raw.shotNumber) raw.shotNumber = String(index + 1).padStart(2, "0");
  if (!raw.title && raw.description) raw.title = raw.description.slice(0, 36);
  if (!hasContent || (!raw.description && !raw.title)) return null;
  return StoryboardShotSchema.parse(raw);
}

function mutableHasContent(shot: MutableShot | null): boolean {
  if (!shot) return false;
  return Boolean(
    shot.shotNumber ||
      shot.title ||
      shot.description ||
      shot.shotSize ||
      shot.cameraMove ||
      shot.dialogue ||
      shot.prompt ||
      (shot.characters && shot.characters.length) ||
      shot.whiteModelName ||
      shot.notes
  );
}

function appendText(current: string | undefined, addition: string): string {
  const next = addition.trim();
  if (!next) return current || "";
  return current ? `${current}\n${next}` : next;
}

function applyField(shot: MutableShot, field: FieldKey, value: string): void {
  const text = stripMarkdownInline(value);
  if (field === "characters") {
    shot.characters = Array.from(new Set([...(shot.characters || []), ...splitCharacters(text)]));
  } else if (field === "durationSeconds") {
    shot.durationSeconds = parseDuration(text, shot.durationSeconds || 5);
  } else if (field === "description") {
    shot.description = appendText(shot.description, text);
  } else if (field === "dialogue") {
    shot.dialogue = appendText(shot.dialogue, text);
  } else if (field === "prompt") {
    shot.prompt = appendText(shot.prompt, text);
  } else if (field === "notes") {
    shot.notes = appendText(shot.notes, text);
  } else if (field === "shotNumber") {
    shot.shotNumber = text;
  } else if (field === "title") {
    shot.title = text;
  } else {
    (shot as Record<string, unknown>)[field] = text;
  }
}

function parseLabeledLine(line: string): { field: FieldKey; value: string } | null {
  const cleaned = line
    .replace(/^\s*>\s?/, "")
    .replace(/^\s*(?:[-*•+]\s+|\d+[.、)）]\s+)/, "")
    .trim();
  if (!cleaned) return null;
  const boldLabel = cleaned.match(/^(?:\*\*|__)([^*_]{1,24}?)(?:\*\*|__)\s*[:：]?\s*(.*)$/);
  if (boldLabel) {
    const field = FIELD_ALIASES.get(normalizeHeader(boldLabel[1]));
    if (field) return { field, value: boldLabel[2] };
  }
  const match = cleaned.match(/^([^：:\n]{1,24}?)\s*[:：]\s*(.*)$/);
  if (!match) return null;
  const field = FIELD_ALIASES.get(normalizeHeader(match[1]));
  if (!field) return null;
  return { field, value: match[2] };
}

function parseShotsFromMarkdown(
  markdown: string,
  options: { filename?: string; idFactory?: () => string } = {}
): Omit<StoryboardMarkdownParseResult, "characterNames" | "whiteModelNames"> {
  const normalized = markdown.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const { title, description: inferredDescription, frontmatterEnd } = inferTitle(normalized, options.filename);
  const idFactory = options.idFactory || createStoryboardShotId;
  const shots: StoryboardShot[] = [];
  const warnings: string[] = [];
  let description = inferredDescription;
  let currentScene = "";
  let currentShot: MutableShot | null = null;
  let format: StoryboardMarkdownFormat = "empty";
  let foundExplicitStructure = false;
  let preamble: string[] = [];
  let titleHeadingSeen = false;

  function startShot(shotNumber = "", titleText = ""): MutableShot {
    if (mutableHasContent(currentShot)) flushShot();
    currentShot = {
      id: idFactory(),
      shotNumber: shotNumber || String(shots.length + 1).padStart(2, "0"),
      title: titleText,
      scene: currentScene
    };
    return currentShot;
  }

  function flushShot(): void {
    if (!currentShot) return;
    if (mutableHasContent(currentShot)) {
      const parsed = StoryboardShotSchema.parse(currentShot);
      if (!parsed.shotNumber) parsed.shotNumber = String(shots.length + 1).padStart(2, "0");
      if (!parsed.title) parsed.title = parsed.description ? parsed.description.slice(0, 36) : parsed.shotNumber;
      shots.push(parsed);
    }
    currentShot = null;
  }

  let index = frontmatterEnd;
  // Read one extra shot so a document with exactly the allowed count is not flagged.
  while (index < lines.length && shots.length <= MAX_STORYBOARD_SHOTS) {
    const rawLine = lines[index];
    const trimmed = rawLine.trim();

    // Markdown pipe table -----------------------------------------------------
    if (isTableLine(rawLine) && index + 1 < lines.length && isSeparatorRow(lines[index + 1])) {
      flushShot();
      const headers = splitTableRow(rawLine);
      const mapped = headerFieldMap(headers);
      let cursor = index + 2;
      const rows: string[][] = [];
      while (cursor < lines.length && isTableLine(lines[cursor])) {
        if (!isSeparatorRow(lines[cursor])) rows.push(splitTableRow(lines[cursor]));
        cursor += 1;
      }
      index = cursor;
      if (!isStoryboardTable(mapped)) continue;
      foundExplicitStructure = true;
      format = "table";
      for (const row of rows) {
        if (shots.length > MAX_STORYBOARD_SHOTS) break;
        const shot = rowToShot(row, mapped, shots.length, currentScene, idFactory);
        if (shot) shots.push(shot);
      }
      continue;
    }

    // Horizontal rules end the current shot block but do not discard it ------
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(rawLine)) {
      flushShot();
      index += 1;
      continue;
    }

    // Headings -----------------------------------------------------------------
    const headingMatch = rawLine.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (headingMatch) {
      flushShot();
      const level = headingMatch[1].length;
      const headingText = stripMarkdownInline(headingMatch[2]);
      index += 1;
      if (level === 1) {
        if (!titleHeadingSeen) {
          titleHeadingSeen = true;
          continue;
        }
        if (!NON_SHOT_HEADING.test(headingText)) currentScene = headingText.slice(0, 80);
        continue;
      }
      if (NON_SHOT_HEADING.test(headingText)) {
        currentScene = "";
        continue;
      }
      if (SCENE_HEADING.test(headingText)) {
        currentScene = headingText.slice(0, 80);
        continue;
      }
      if (SHOT_PREFIX.test(headingText)) {
        let remainder = headingText.replace(SHOT_PREFIX, "").replace(/^[\s#：:·.\-_—]+/, "").trim();
        if (/^(?:表|列表|清单|设计|语言|提示词|说明|脚本|模板)/.test(remainder)) {
          currentScene = headingText.slice(0, 80);
          continue;
        }
        let shotNumber = "";
        let shotTitle = remainder;
        const codeMatch = remainder.match(/^([A-Za-z0-9]+(?:[-_.][A-Za-z0-9]+)*)/);
        if (codeMatch) {
          shotNumber = codeMatch[1];
          shotTitle = remainder.slice(codeMatch[1].length).replace(/^[\s｜|·:：\-—]+/, "").trim();
        } else {
          const numberMatch = remainder.match(/^([零〇一二三四五六七八九十百]+)/);
          if (numberMatch) {
            shotNumber = numberMatch[1];
            shotTitle = remainder.slice(numberMatch[1].length).replace(/^[\s｜|·:：\-—]+/, "").trim();
          }
        }
        startShot(shotNumber, shotTitle);
        foundExplicitStructure = true;
        format = "headings";
        continue;
      }
      // A short ordinary H2/H3 acts as a scene heading.
      if (headingText.length <= 40 && !/[。；;]/.test(headingText)) {
        currentScene = headingText;
      }
      continue;
    }

    if (!trimmed) {
      index += 1;
      continue;
    }

    const labeled = parseLabeledLine(rawLine);
    if (labeled) {
      if (labeled.field === "shotNumber") {
        if (currentShot && mutableHasContent(currentShot)) flushShot();
        if (!currentShot) startShot(labeled.value);
        else currentShot.shotNumber = labeled.value;
        foundExplicitStructure = true;
        format = format === "empty" ? "blocks" : format;
        index += 1;
        continue;
      }
      if (!currentShot) {
        if (shots.length === 0 && !foundExplicitStructure && preamble.length < 12) {
          const line = cleanPreambleLine(rawLine);
          if (line) preamble.push(line);
          index += 1;
          continue;
        }
        currentShot = startShot();
      }
      applyField(currentShot, labeled.field, labeled.value);
      foundExplicitStructure = true;
      format = format === "empty" ? "blocks" : format;
      index += 1;
      continue;
    }

    if (currentShot) {
      const paragraph = stripMarkdownInline(rawLine);
      if (paragraph) currentShot.description = appendText(currentShot.description, paragraph);
      index += 1;
      continue;
    }

    if (!foundExplicitStructure && preamble.length < 12) {
      const line = cleanPreambleLine(rawLine);
      if (line) preamble.push(line);
    }
    index += 1;
  }
  flushShot();

  // Fallback: a document using simple numbered headings (`## 1. 开场`) as shots.
  if (!shots.length) {
    const numbered = parseNumberedHeadings(normalized, options);
    if (numbered.length) {
      shots.push(...numbered);
      format = "numbered-headings";
      foundExplicitStructure = true;
    }
  }

  // Fallback: labelled blocks separated by blank lines (no shot number rows).
  if (!shots.length) {
    const blocks = normalized.split(/\n\s*\n+/);
    for (const block of blocks) {
      if (shots.length > MAX_STORYBOARD_SHOTS) break;
      const candidate: MutableShot = { id: idFactory() };
      let fields = 0;
      for (const line of block.split("\n")) {
        const labeled = parseLabeledLine(line);
        if (labeled) {
          applyField(candidate, labeled.field, labeled.value);
          fields += 1;
        }
      }
      if (fields >= 2 && mutableHasContent(candidate)) {
        const parsed = StoryboardShotSchema.parse(candidate);
        if (!parsed.shotNumber) parsed.shotNumber = String(shots.length + 1).padStart(2, "0");
        if (!parsed.title) parsed.title = parsed.description ? parsed.description.slice(0, 36) : parsed.shotNumber;
        shots.push(parsed);
        format = "blocks";
        foundExplicitStructure = true;
      }
    }
  }

  if (!description && preamble.length) description = preamble.join(" ").slice(0, 600);
  if (!shots.length) warnings.push("未识别到分镜结构：请使用带表头的 Markdown 表格，或「镜头 01：标题」+「景别：… / 画面：…」的标题/字段格式。");
  else if (shots.length > MAX_STORYBOARD_SHOTS) warnings.push(`单次最多导入 ${MAX_STORYBOARD_SHOTS} 个镜头，其余内容已忽略。`);

  const normalizedShots = normalizeStoryboardShots(shots, idFactory);
  return {
    title: title || "未命名分镜表",
    description: description.slice(0, 2000),
    shots: normalizedShots,
    warnings,
    format: normalizedShots.length ? format : "empty"
  };
}

function parseNumberedHeadings(markdown: string, options: { idFactory?: () => string } = {}): StoryboardShot[] {
  const idFactory = options.idFactory || createStoryboardShotId;
  const lines = markdown.split("\n");
  const shots: StoryboardShot[] = [];
  let current: MutableShot | null = null;
  let currentScene = "";
  const flush = () => {
    if (current && mutableHasContent(current)) {
      const parsed = StoryboardShotSchema.parse(current);
      if (!parsed.title) parsed.title = parsed.description ? parsed.description.slice(0, 36) : "";
      shots.push(parsed);
    }
    current = null;
  };
  for (const rawLine of lines) {
    const heading = rawLine.match(/^(#{2,4})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      flush();
      const text = stripMarkdownInline(heading[2]);
      if (NON_SHOT_HEADING.test(text)) continue;
      const scene = text.match(SCENE_HEADING);
      if (scene) {
        currentScene = text.slice(0, 80);
        continue;
      }
      const numbered = text.match(NUMBERED_HEADING);
      if (numbered) {
        current = {
          id: idFactory(),
          shotNumber: numbered[1],
          title: numbered[2].trim(),
          scene: currentScene
        };
      }
      continue;
    }
    if (!current) continue;
    const labeled = parseLabeledLine(rawLine);
    if (labeled) {
      if (labeled.field === "shotNumber") current.shotNumber = labeled.value;
      else applyField(current, labeled.field, labeled.value);
    } else if (rawLine.trim()) {
      current.description = appendText(current.description, stripMarkdownInline(rawLine));
    }
  }
  flush();
  return shots.slice(0, MAX_STORYBOARD_SHOTS + 1);
}

export function parseStoryboardMarkdown(
  markdown: string,
  options: { filename?: string; idFactory?: () => string } = {}
): StoryboardMarkdownParseResult {
  const result = parseShotsFromMarkdown(markdown || "", options);
  const characterNames = Array.from(new Set(result.shots.flatMap((shot) => shot.characters))).slice(0, 100);
  const whiteModelNames = Array.from(new Set(result.shots.map((shot) => shot.whiteModelName).filter(Boolean))).slice(0, 100);
  return { ...result, characterNames, whiteModelNames };
}

function escapeCell(value: unknown): string {
  return String(value ?? "")
    .replace(/\r?\n/g, "<br>")
    .replace(/\|/g, "\\|")
    .trim();
}

function relationSummary(character: CharacterInput): string {
  return (character.relations || [])
    .map((relation) => {
      const target = relation.targetName || relation.targetCharacterId || "对方";
      return `${target}${relation.type ? `：${relation.type}` : ""}${relation.description ? `（${relation.description}）` : ""}`;
    })
    .join("；");
}

export function storyboardToMarkdown(input: {
  title: string;
  description?: string;
  shots: StoryboardShot[];
  characters?: CharacterInput[];
  whiteModels?: Array<WhiteModelInput & { id?: string }>;
}): string {
  const shots = normalizeStoryboardShots(input.shots);
  const lines: string[] = [`# ${input.title || "未命名分镜表"}`, ""];
  if (input.description?.trim()) lines.push(`> ${input.description.trim().replace(/\r?\n/g, " ")}`, "");
  lines.push(`**镜头数**：${shots.length} · **预计总时长**：${storyboardTotalDuration(shots).toFixed(1)}s`, "", "## 分镜表", "");
  lines.push(
    "| 镜号 | 场次 | 镜头标题 | 景别 | 运镜 | 机位/角度 | 时长(秒) | 画面描述 | 台词 | 旁白 | 人物 | 白模 | 道具 | 音效 | 转场 | AI提示词 | 备注 |"
  );
  lines.push("| --- | --- | --- | --- | --- | --- | ---: | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const shot of shots) {
    lines.push(
      `| ${[
        shot.shotNumber,
        shot.scene,
        shot.title,
        shot.shotSize,
        shot.cameraMove,
        shot.cameraAngle,
        Number.isFinite(shot.durationSeconds) ? shot.durationSeconds : 0,
        shot.description,
        shot.dialogue,
        shot.narration,
        shot.characters.join("、"),
        shot.whiteModelName,
        shot.props,
        shot.sound,
        shot.transition,
        shot.prompt,
        shot.notes
      ]
        .map(escapeCell)
        .join(" | ")} |`
    );
  }

  const characters = input.characters || [];
  if (characters.length) {
    lines.push("", "## 人物设定", "", "| 角色 | 定位 | 外貌与服装 | 性格 | 人物关系 |", "| --- | --- | --- | --- | --- |");
    for (const character of characters) {
      lines.push(
        `| ${[character.name, character.role, character.appearance, character.personality, relationSummary(character)]
          .map(escapeCell)
          .join(" | ")} |`
      );
    }
  }
  const whiteModels = input.whiteModels || [];
  if (whiteModels.length) {
    lines.push("", "## 白模设计", "", "| 白模 | 场景/构图 | 机位 | 站位 |", "| --- | --- | --- | --- |");
    for (const model of whiteModels) {
      const placements = model.layout.placements
        .map((placement) => `${placement.characterName || placement.characterId}（${placement.x.toFixed(0)}%, ${placement.y.toFixed(0)}%）`)
        .join("；");
      lines.push(
        `| ${[model.name, model.description, `${model.layout.camera.shotSize} · ${model.layout.camera.cameraAngle}`, placements]
          .map(escapeCell)
          .join(" | ")} |`
      );
    }
  }
  lines.push("");
  return lines.join("\n");
}

export function storyboardFileBase(title: string): string {
  return (
    title
      .replace(/[\\/:*?"<>|\r\n]+/g, "-")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60) || "storyboard"
  );
}

export { STORYBOARD_SHOT_SIZES };
