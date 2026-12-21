import { z } from "zod";
import {
  CharacterInputSchema,
  WhiteModelInputSchema,
  buildCharacterPromptBlock,
  describeCamera,
  describePlacement,
  describeRelativePositions,
  knownCharacterNameMatch,
  resolveCharacterReferenceIds,
  resolveWhiteModelReferenceIds,
  type CharacterInput,
  type CharacterDto,
  type CharacterPromptInput,
  type WhiteModelInput,
  type WhiteModelDto
} from "./character";

export const STORYBOARD_SHOT_SIZES = ["远景", "全景", "中景", "近景", "特写", "大特写"] as const;
export const STORYBOARD_CAMERA_MOVES = ["固定", "推镜", "拉镜", "摇镜", "移镜", "跟拍", "升降", "环绕", "手持", "变焦", "其他"] as const;
export const STORYBOARD_TRANSITIONS = ["硬切", "淡入淡出", "叠化", "左擦除", "右滑动", "圆形展开"] as const;
export const MAX_STORYBOARD_SHOTS = 80;
export const STORYBOARD_PROMPT_MODES = ["missing", "rewrite", "local"] as const;
export type StoryboardPromptMode = (typeof STORYBOARD_PROMPT_MODES)[number];
export type StoryboardPromptSource = "ai" | "original" | "template";

const OptionalText = (max: number) => z.string().trim().max(max).default("");

/**
 * One shot row. Every field has a default so imports, AI drafts and manual
 * editor payloads can omit fields they do not know about.
 */
export const StoryboardShotSchema = z.object({
  id: z.string().trim().max(100).default(""),
  shotNumber: OptionalText(30),
  scene: OptionalText(80),
  title: OptionalText(120),
  shotSize: OptionalText(40),
  cameraMove: OptionalText(60),
  cameraAngle: OptionalText(60),
  durationSeconds: z.number().min(0).max(600).default(5),
  description: OptionalText(4000),
  dialogue: OptionalText(2500),
  narration: OptionalText(2500),
  /** Character display names; kept alongside ids so Markdown/JSON round-trips are readable. */
  characters: z.array(z.string().trim().min(1).max(80)).max(24).default([]),
  characterIds: z.array(z.string().trim().min(1).max(100)).max(24).default([]),
  whiteModelName: OptionalText(80),
  whiteModelId: z.string().trim().max(100).nullable().optional().default(null),
  props: OptionalText(600),
  sound: OptionalText(600),
  transition: OptionalText(40),
  /** Prompt used by the storyboard -> workflow conversion. */
  prompt: OptionalText(4000),
  notes: OptionalText(1200),
  /** Video node created for this shot by the AI conversion, if any. */
  videoNodeId: OptionalText(120)
});

export type StoryboardShot = z.infer<typeof StoryboardShotSchema>;

export const StoryboardInputSchema = z.object({
  title: z.string().trim().min(1, "请填写分镜表标题").max(120),
  description: z.string().trim().max(2000).default(""),
  shots: z.array(StoryboardShotSchema).max(MAX_STORYBOARD_SHOTS).default([]),
  workflowId: z.string().trim().max(100).nullable().optional().default(null),
  sourceFormat: z.enum(["manual", "markdown", "json", "ai"]).default("manual"),
  sourceMarkdown: z.string().max(500_000).default("")
});

export type StoryboardInput = z.infer<typeof StoryboardInputSchema>;

export type StoryboardDto = StoryboardInput & {
  id: string;
  version: number;
  createdAt?: string;
  updatedAt?: string;
  workflowName?: string | null;
  shotCount?: number;
  totalDurationSeconds?: number;
};

export type StoryboardSummary = Omit<StoryboardDto, "shots" | "sourceMarkdown" | "shotCount" | "totalDurationSeconds"> & {
  shotCount: number;
  totalDurationSeconds: number;
  promptCount: number;
};

export type StoryboardWorkflowExport = {
  format: "novaflow.storyboard";
  formatVersion: 1;
  exportedAt?: string;
  generator?: string;
  storyboard: {
    title: string;
    description: string;
    shots: StoryboardShot[];
  };
  characters: Array<CharacterInput & { sourceId?: string }>;
  whiteModels: Array<WhiteModelInput & { sourceId?: string }>;
};

let shotIdCounter = 0;

export function createStoryboardShotId(): string {
  shotIdCounter += 1;
  return `shot-${Date.now().toString(36)}-${shotIdCounter.toString(36)}`;
}

export function createEmptyStoryboardShot(overrides: Partial<StoryboardShot> = {}): StoryboardShot {
  return StoryboardShotSchema.parse({
    id: createStoryboardShotId(),
    durationSeconds: 5,
    ...overrides
  });
}

function uniqueText(values: string[], maxItems: number): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean))).slice(0, maxItems);
}

/**
 * Normalise persisted/imported rows: stable unique ids, trimmed strings and
 * bounded arrays. Unknown extra fields are stripped by the Zod object.
 */
export function normalizeStoryboardShots(
  shots: Array<Partial<StoryboardShot>>,
  idFactory: () => string = createStoryboardShotId
): StoryboardShot[] {
  const used = new Set<string>();
  return shots.slice(0, MAX_STORYBOARD_SHOTS).map((raw, index) => {
    const parsed = StoryboardShotSchema.parse(raw);
    let id = parsed.id || idFactory();
    let suffix = 2;
    while (used.has(id)) {
      const ending = `-${suffix}`;
      id = (parsed.id || "shot").slice(0, 100 - ending.length) + ending;
      suffix += 1;
    }
    used.add(id);
    return {
      ...parsed,
      id,
      shotNumber: parsed.shotNumber || String(index + 1).padStart(2, "0"),
      characters: uniqueText(parsed.characters, 24),
      characterIds: uniqueText(parsed.characterIds, 24),
      whiteModelId: parsed.whiteModelId || null
    };
  });
}

/** Resolve character/white-model names in a storyboard against the workspace. */
export function resolveStoryboardReferences(
  shots: StoryboardShot[],
  characters: CharacterDto[],
  whiteModels: WhiteModelDto[]
): StoryboardShot[] {
  const characterById = new Map(characters.map((character) => [character.id, character]));
  const whiteModelById = new Map(whiteModels.map((model) => [model.id, model]));
  return shots.map((shot) => {
    const resolvedCharacters: Array<{ id: string; name: string }> = [];
    const seenIds = new Set<string>();
    for (const rawId of shot.characterIds) {
      const character = characterById.get(rawId);
      if (character && !seenIds.has(character.id)) {
        seenIds.add(character.id);
        resolvedCharacters.push({ id: character.id, name: character.name });
      }
    }
    for (const rawName of shot.characters) {
      const character = knownCharacterNameMatch(rawName, characters);
      if (character && !seenIds.has(character.id)) {
        seenIds.add(character.id);
        resolvedCharacters.push({ id: character.id, name: character.name });
      }
    }
    const unmatchedNames = shot.characters.filter(
      (name) => !resolvedCharacters.some((item) => item.name.toLowerCase() === name.toLowerCase())
    );
    const whiteModel =
      (shot.whiteModelId && whiteModelById.get(shot.whiteModelId)) ||
      (shot.whiteModelName
        ? whiteModels.find((model) => model.name.toLowerCase() === shot.whiteModelName.toLowerCase()) || null
        : null);
    return {
      ...shot,
      characterIds: resolvedCharacters.map((item) => item.id),
      characters: uniqueText(
        [...resolvedCharacters.map((item) => item.name), ...unmatchedNames],
        24
      ),
      whiteModelId: whiteModel?.id || null,
      whiteModelName: whiteModel?.name || shot.whiteModelName
    };
  });
}

export function storyboardTotalDuration(shots: StoryboardShot[]): number {
  return Math.round(shots.reduce((sum, shot) => sum + (Number(shot.durationSeconds) || 0), 0) * 1000) / 1000;
}

export function storyboardStats(shots: StoryboardShot[]): { shotCount: number; totalDurationSeconds: number } {
  return { shotCount: shots.length, totalDurationSeconds: storyboardTotalDuration(shots) };
}

export function findShotCharacter(
  shot: StoryboardShot,
  characterId: string,
  characters: CharacterPromptInput[]
): CharacterPromptInput | undefined {
  return characters.find((character) => character.id === characterId);
}

export function shotCharacterNames(
  shot: StoryboardShot,
  characters: Array<Pick<CharacterInput, "name" | "aliases"> & { id?: string }>
): string[] {
  const byId = new Map(characters.filter((item) => item.id).map((item) => [item.id as string, item.name]));
  return uniqueText(
    [
      ...shot.characterIds.map((id) => byId.get(id) || ""),
      ...shot.characters
    ],
    24
  );
}

/**
 * Deterministic shot prompt used by the storyboard -> workflow conversion and
 * the editor's "自动补全提示词" action. Video nodes append the detailed
 * character/blocking block produced by buildCharacterPromptBlock().
 */
export function buildStoryboardShotPrompt(
  shot: StoryboardShot,
  characters: CharacterPromptInput[],
  whiteModel?: (WhiteModelInput & { id?: string; name?: string }) | null
): string {
  if (shot.prompt.trim()) return shot.prompt.trim();
  const names = shotCharacterNames(shot, characters as Array<Pick<CharacterInput, "name" | "aliases"> & { id?: string }>);
  const parts: string[] = [];
  const framing = [shot.shotSize, shot.cameraAngle, shot.cameraMove].map((part) => part.trim()).filter(Boolean).join("，");
  parts.push(`${framing ? `${framing}。` : ""}${shot.description.trim() || shot.title.trim() || "电影感叙事镜头"}`);
  if (names.length) {
    parts.push(`出场人物：${names.join("、")}。保持所有人物的身份、外貌、服装、体型与人物关系一致，不串脸、不换装。`);
  }
  if (whiteModel) {
    const placements = whiteModel.layout?.placements || [];
    if (placements.length) {
      const positions = placements
        .map((placement) => {
          const name =
            placement.characterName ||
            characters.find((character) => character.id === placement.characterId)?.name ||
            "人物";
          return `${name}${placement.pose ? ` ${placement.pose}` : ""}`;
        })
        .join("；");
      parts.push(
        `构图与站位参考白模「${whiteModel.name}」：${describeCamera(whiteModel.layout)}。${positions ? `站位：${positions}。` : ""}${describeRelativePositions(
          placements,
          whiteModel.layout
        )
          .slice(0, 3)
          .map((relative) => relative.text)
          .join("；")}`
      );
    } else if (whiteModel.description) {
      parts.push(`构图参考白模「${whiteModel.name}」：${whiteModel.description}`);
    }
  }
  if (shot.dialogue) parts.push(`画面情绪需配合台词（不生成字幕）：${shot.dialogue.slice(0, 200)}`);
  if (shot.sound) parts.push(`环境声/氛围：${shot.sound.slice(0, 120)}`);
  parts.push("电影级写实质感，光影统一，镜头运动自然，人物动作与视线方向清晰。");
  return parts.join("\n").slice(0, 4000).trim();
}

/** Full prompt preview including the same character/blocking block the worker appends. */
export function buildStoryboardShotPromptPreview(
  shot: StoryboardShot,
  characters: CharacterDto[],
  whiteModels: WhiteModelDto[]
): string {
  const base = buildStoryboardShotPrompt(shot, characters, shot.whiteModelId ? whiteModels.find((model) => model.id === shot.whiteModelId) : null);
  const context = buildStoryboardCharacterContext(shot, characters, whiteModels);
  return context ? `${base}\n\n${context}` : base;
}

export function buildStoryboardCharacterContext(
  shot: StoryboardShot,
  characters: CharacterDto[],
  whiteModels: WhiteModelDto[]
): string {
  const selectedCharacters = characters.filter(
    (character) =>
      shot.characterIds.includes(character.id) ||
      shot.characters.some((name) => [character.name, ...character.aliases].some((alias) => alias.toLowerCase() === name.toLowerCase()))
  );
  const whiteModel = shot.whiteModelId ? whiteModels.find((model) => model.id === shot.whiteModelId) || null : null;
  const placementIds = whiteModel?.layout.placements.map((placement) => placement.characterId) || [];
  const merged = [...selectedCharacters];
  for (const character of characters) {
    if (placementIds.includes(character.id) && !merged.some((item) => item.id === character.id)) merged.push(character);
  }
  return buildCharacterPromptBlock({ characters: merged, whiteModel });
}

export function serializeStoryboardExport(input: {
  title: string;
  description?: string;
  shots: StoryboardShot[];
  characters: CharacterDto[];
  whiteModels: WhiteModelDto[];
  exportedAt?: string;
}): StoryboardWorkflowExport {
  const ids = new Set<string>();
  for (const shot of input.shots) {
    for (const id of shot.characterIds) ids.add(id);
    if (shot.whiteModelId) {
      const model = input.whiteModels.find((item) => item.id === shot.whiteModelId);
      for (const placement of model?.layout.placements || []) ids.add(placement.characterId);
    }
  }
  for (const character of input.characters) {
    for (const relation of character.relations || []) {
      if (relation.targetCharacterId) ids.add(relation.targetCharacterId);
    }
  }
  const characters = input.characters
    .filter((character) => ids.has(character.id))
    .map((character) => {
      const { id: _id, version: _version, createdAt: _createdAt, updatedAt: _updatedAt, coverThumbnailUrl: _thumb, coverUrl: _url, ...rest } = character;
      return { ...rest, sourceId: character.id };
    });
  const whiteModels = input.whiteModels
    .filter((model) => input.shots.some((shot) => shot.whiteModelId === model.id))
    .map((model) => {
      const { id: _id, version: _version, createdAt: _createdAt, updatedAt: _updatedAt, coverThumbnailUrl: _thumb, coverUrl: _url, ...rest } = model;
      return { ...rest, sourceId: model.id };
    });
  return {
    format: "novaflow.storyboard",
    formatVersion: 1,
    exportedAt: input.exportedAt || new Date().toISOString(),
    generator: "NovaFlow Studio",
    storyboard: {
      title: input.title,
      description: input.description || "",
      shots: input.shots
    },
    characters,
    whiteModels
  };
}

/** Validate an exported storyboard JSON payload (used by JSON import). */
export const StoryboardExportSchema = z.object({
  format: z.literal("novaflow.storyboard"),
  formatVersion: z.literal(1),
  exportedAt: z.string().optional(),
  generator: z.string().optional(),
  storyboard: z.object({
    title: z.string().trim().min(1).max(120),
    description: z.string().trim().max(2000).default(""),
    shots: z.array(StoryboardShotSchema).max(MAX_STORYBOARD_SHOTS).default([])
  }),
  characters: z.array(CharacterInputSchema.extend({ sourceId: z.string().trim().max(100).optional() })).max(200).default([]),
  whiteModels: z.array(WhiteModelInputSchema.extend({ sourceId: z.string().trim().max(100).optional() })).max(100).default([])
});

export type StoryboardExportPayload = z.infer<typeof StoryboardExportSchema>;

/** Compact name/role catalogue for the storyboard editor and AI prompt. */
export function characterCatalogForPrompt(characters: CharacterDto[]): Array<Record<string, unknown>> {
  return characters.map((character) => ({
    id: character.id,
    name: character.name,
    aliases: character.aliases,
    role: character.role,
    identity: character.identity.slice(0, 160),
    appearance: character.appearance.slice(0, 240),
    prompt: character.prompt.slice(0, 240),
    primaryReferenceAssetId: resolveCharacterReferenceIds(character)[0] || null
  }));
}

export function whiteModelCatalogForPrompt(whiteModels: WhiteModelDto[]): Array<Record<string, unknown>> {
  return whiteModels.map((model) => ({
    id: model.id,
    name: model.name,
    description: model.description.slice(0, 240),
    characterIds: Array.from(new Set(model.layout.placements.map((placement) => placement.characterId))),
    primaryReferenceAssetId: resolveWhiteModelReferenceIds(model)[0] || null,
    camera: model.layout.camera
  }));
}

/** A compact description for storyboard lists and assistant messages. */
export function describeStoryboardForPrompt(storyboard: {
  title: string;
  description?: string;
  shots: StoryboardShot[];
}): string {
  const lines = [
    `标题：${storyboard.title}`,
    storyboard.description ? `简介：${storyboard.description}` : "",
    `镜头数：${storyboard.shots.length}；预计总时长：${storyboardTotalDuration(storyboard.shots).toFixed(1)}s`,
    ...storyboard.shots.map((shot, index) => {
      const chips = [
        shot.shotNumber || String(index + 1).padStart(2, "0"),
        shot.scene ? `场次${shot.scene}` : "",
        shot.shotSize,
        shot.cameraMove,
        shot.durationSeconds ? `${shot.durationSeconds}s` : "",
        shot.characters.length ? `人物：${shot.characters.join("、")}` : "",
        shot.whiteModelName ? `白模：${shot.whiteModelName}` : ""
      ].filter(Boolean);
      return `- [${chips.join(" | ")}] ${shot.description || shot.title || "（无画面描述）"}`;
    })
  ];
  return lines.filter(Boolean).join("\n").slice(0, 18000);
}
