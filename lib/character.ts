import { z } from "zod";

/**
 * Character definitions and white-model (blocking) designs are pre-production
 * references that can be attached to video generation nodes. They live on
 * their own tables and reuse image assets from the asset library, exactly like
 * image-input nodes do.
 */

export const CHARACTER_ROLE_SUGGESTIONS = ["主角", "配角", "反派", "群像", "其他"] as const;
export const CHARACTER_COLOR_PRESETS = [
  "#c6ff4a",
  "#ffb86b",
  "#7dd3fc",
  "#f0abfc",
  "#fda4af",
  "#fde68a",
  "#86efac",
  "#c4b5fd"
] as const;
export const WHITE_MODEL_POSES = [
  "站立",
  "坐",
  "行走",
  "跑动",
  "蹲下",
  "转身",
  "指向",
  "对峙",
  "拥抱",
  "交谈",
  "其他"
] as const;
export const WHITE_MODEL_SHOT_SIZES = ["远景", "全景", "中景", "近景", "特写"] as const;
export const WHITE_MODEL_CAMERA_ANGLES = ["平视", "俯拍", "仰拍", "过肩", "主观视角"] as const;
export const WHITE_MODEL_DEPTHS = ["前景", "中景", "后景"] as const;

const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, "颜色必须是 #RRGGBB");
const TrimmedString = (max: number) => z.string().trim().max(max);

export const CharacterRelationSchema = z.object({
  targetCharacterId: z.string().trim().max(100).nullable().optional().default(null),
  targetName: TrimmedString(80).default(""),
  type: TrimmedString(40).default(""),
  description: TrimmedString(300).default("")
});

export type CharacterRelation = z.infer<typeof CharacterRelationSchema>;

export const CharacterInputSchema = z.object({
  name: TrimmedString(80).min(1, "请填写人物名称"),
  aliases: z.array(TrimmedString(40).min(1)).max(12).default([]),
  role: TrimmedString(40).default("主角"),
  identity: TrimmedString(500).default(""),
  appearance: TrimmedString(1200).default(""),
  personality: TrimmedString(600).default(""),
  prompt: TrimmedString(2000).default(""),
  assetIds: z.array(z.string().trim().min(1).max(100)).max(8).default([]),
  coverAssetId: z.string().trim().max(100).nullable().optional().default(null),
  relations: z.array(CharacterRelationSchema).max(24).default([]),
  color: HexColorSchema.default("#c6ff4a"),
  notes: TrimmedString(1000).default("")
});

export type CharacterInput = z.infer<typeof CharacterInputSchema>;

export type CharacterDto = CharacterInput & {
  id: string;
  version: number;
  createdAt?: string;
  updatedAt?: string;
  coverThumbnailUrl?: string | null;
  coverUrl?: string | null;
};

export type CharacterPromptInput = CharacterInput & { id?: string };

export const WhiteModelCameraSchema = z.object({
  /** Normalised position on the top-down stage (0–100). */
  x: z.number().min(0).max(100).default(50),
  y: z.number().min(0).max(100).default(92),
  /** 0 = looking towards the top of the stage, clockwise positive. */
  rotation: z.number().min(-180).max(180).default(0),
  fov: z.number().min(10).max(120).default(50),
  shotSize: z.enum(WHITE_MODEL_SHOT_SIZES).default("中景"),
  cameraAngle: z.enum(WHITE_MODEL_CAMERA_ANGLES).default("平视")
});

export type WhiteModelCamera = z.infer<typeof WhiteModelCameraSchema>;

export const WhiteModelPlacementSchema = z.object({
  id: z.string().trim().min(1).max(80),
  characterId: z.string().trim().min(1).max(100),
  characterName: TrimmedString(80).default(""),
  x: z.number().min(0).max(100).default(50),
  y: z.number().min(0).max(100).default(50),
  /** 0 = facing the top of the stage, clockwise positive. */
  facing: z.number().min(0).max(360).default(0),
  pose: TrimmedString(40).default("站立"),
  note: TrimmedString(200).default("")
});

export type WhiteModelPlacement = z.infer<typeof WhiteModelPlacementSchema>;

export const WhiteModelPropSchema = z.object({
  id: z.string().trim().min(1).max(80),
  label: TrimmedString(60).min(1),
  x: z.number().min(0).max(100).default(50),
  y: z.number().min(0).max(100).default(50),
  color: HexColorSchema.default("#94a3b8")
});

export const WhiteModelStageSchema = z.object({
  widthMeters: z.number().min(2).max(80).default(12),
  depthMeters: z.number().min(2).max(80).default(8)
});

export const WhiteModelLayoutSchema = z.object({
  stage: WhiteModelStageSchema.default({ widthMeters: 12, depthMeters: 8 }),
  camera: WhiteModelCameraSchema.default({
    x: 50,
    y: 92,
    rotation: 0,
    fov: 50,
    shotSize: "中景",
    cameraAngle: "平视"
  }),
  placements: z.array(WhiteModelPlacementSchema).max(20).default([]),
  props: z.array(WhiteModelPropSchema).max(20).default([])
});

export type WhiteModelLayout = z.infer<typeof WhiteModelLayoutSchema>;

export const WhiteModelInputSchema = z.object({
  name: TrimmedString(80).min(1, "请填写白模名称"),
  description: TrimmedString(1200).default(""),
  layout: WhiteModelLayoutSchema.default(() => createDefaultWhiteModelLayout()),
  referenceAssetIds: z.array(z.string().trim().min(1).max(100)).max(8).default([]),
  coverAssetId: z.string().trim().max(100).nullable().optional().default(null),
  prompt: TrimmedString(2000).default(""),
  notes: TrimmedString(1000).default("")
});

export type WhiteModelInput = z.infer<typeof WhiteModelInputSchema>;

export type WhiteModelDto = WhiteModelInput & {
  id: string;
  version: number;
  createdAt?: string;
  updatedAt?: string;
  coverThumbnailUrl?: string | null;
  coverUrl?: string | null;
};

export function createDefaultWhiteModelLayout(): WhiteModelLayout {
  return {
    stage: { widthMeters: 12, depthMeters: 8 },
    camera: { x: 50, y: 92, rotation: 0, fov: 50, shotSize: "中景", cameraAngle: "平视" },
    placements: [],
    props: []
  };
}

/** Turn a whitespace/comma separated alias list from a form into unique aliases. */
export function parseAliasList(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(/[、,，;；\n]/)
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 12)
    )
  );
}

export function characterNames(character: Pick<CharacterInput, "name" | "aliases">): string[] {
  return Array.from(new Set([character.name.trim(), ...character.aliases.map((alias) => alias.trim())].filter(Boolean)));
}

function joinParts(parts: Array<string | null | undefined>, separator = "；"): string {
  return parts
    .map((part) => (part || "").trim())
    .filter(Boolean)
    .join(separator);
}

/** Compact human-readable identity used in prompts and storyboard summaries. */
export function formatCharacterSummary(character: CharacterInput): string {
  const details = joinParts([
    character.identity ? `身份：${character.identity}` : "",
    character.appearance ? `外貌/服装：${character.appearance}` : "",
    character.personality ? `性格/表演：${character.personality}` : "",
    character.prompt ? `生成提示：${character.prompt}` : ""
  ]);
  const role = character.role ? `（${character.role}）` : "";
  return `「${character.name}」${role}${details || "以参考图为准"}`;
}

export function placementDepth(placement: Pick<WhiteModelPlacement, "y" | "note">): string {
  const depth = placement.note.match(/(前景|中景|后景)/)?.[1];
  if (depth) return depth;
  if (placement.y >= 66) return "前景";
  if (placement.y >= 33) return "中景";
  return "后景";
}

function horizontalBand(x: number): string {
  if (x < 34) return "画面左侧";
  if (x > 66) return "画面右侧";
  return "画面中央";
}

function facingLabel(angle: number): string {
  const normalized = ((Math.round(angle) % 360) + 360) % 360;
  if (normalized <= 22 || normalized >= 338) return "朝画面上方";
  if (normalized <= 67) return "朝右上方";
  if (normalized <= 112) return "朝右";
  if (normalized <= 157) return "朝右下方";
  if (normalized <= 202) return "朝画面下方";
  if (normalized <= 247) return "朝左下方";
  if (normalized <= 292) return "朝左";
  return "朝左上方";
}

export function describePlacement(placement: WhiteModelPlacement, layout: WhiteModelLayout): string {
  const depth = placementDepth(placement);
  const name = placement.characterName || placement.characterId;
  const pose = placement.pose || "站立";
  const extra = placement.note && !/^(前景|中景|后景)$/.test(placement.note.trim()) ? `；${placement.note.trim()}` : "";
  const metersX = ((placement.x / 100) * layout.stage.widthMeters).toFixed(1);
  const metersY = ((placement.y / 100) * layout.stage.depthMeters).toFixed(1);
  return `${name}：${horizontalBand(placement.x)} · ${depth}；坐标 (${metersX}m, ${metersY}m)；朝向 ${Math.round(placement.facing)}°（${facingLabel(placement.facing)}）；姿态：${pose}${extra}`;
}

export type RelativePosition = {
  a: string;
  b: string;
  text: string;
  distanceMeters: number;
};

/**
 * Pairwise spatial relationship derived from the top-down blocking layout.
 * The stage is viewed from the camera at the bottom, so larger y is closer to
 * the viewer ("前景").
 */
export function describeRelativePositions(
  placements: WhiteModelPlacement[],
  layout: WhiteModelLayout
): RelativePosition[] {
  const result: RelativePosition[] = [];
  for (let i = 0; i < placements.length; i += 1) {
    for (let j = i + 1; j < placements.length; j += 1) {
      const a = placements[i];
      const b = placements[j];
      if (a.id === b.id || a.characterId === b.characterId) continue;
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const xMeters = (dx / 100) * layout.stage.widthMeters;
      const yMeters = (dy / 100) * layout.stage.depthMeters;
      const distance = Math.hypot(xMeters, yMeters);
      const horizontal = Math.abs(dx) < 6 ? "与" : dx < 0 ? "位于左侧，与" : "位于右侧，与";
      const depth = Math.abs(dy) < 8 ? "基本同景深" : dy > 0 ? "略靠前" : "略靠后";
      const nameA = a.characterName || a.characterId;
      const nameB = b.characterName || b.characterId;
      const text =
        Math.abs(dx) < 6
          ? `${nameA} ${horizontal}${nameB} 几乎同列、${depth}，相距约 ${distance.toFixed(1)}m`
          : `${nameA} ${horizontal}${nameB} ${dx < 0 ? "左" : "右"}侧、${depth}，相距约 ${distance.toFixed(1)}m`;
      result.push({ a: nameA, b: nameB, text, distanceMeters: Math.round(distance * 10) / 10 });
    }
  }
  return result;
}

export function describeCamera(layout: WhiteModelLayout): string {
  const camera = layout.camera;
  return `机位：${camera.shotSize} · ${camera.cameraAngle}；视场角 FOV ${Math.round(camera.fov)}°；俯视舞台 ${layout.stage.widthMeters}m × ${layout.stage.depthMeters}m`;
}

/**
 * Build the prompt block appended by video generation nodes. Keep it
 * deterministic and compact: character identity, relationships, then the
 * top-down blocking and relative positions.
 */
export function buildCharacterPromptBlock(input: {
  characters: CharacterPromptInput[];
  whiteModel?: (WhiteModelInput & { id?: string }) | null;
  /** Extra relationship descriptions not attached to a character row. */
  relationNotes?: string[];
}): string {
  const { characters, whiteModel } = input;
  const characterById = new Map(characters.map((character) => [character.id || character.name, character]));
  for (const character of characters) {
    characterById.set(character.name, character);
  }
  const lines: string[] = [];

  if (characters.length) {
    lines.push("【人物设定（在整段视频中必须保持同一人物身份、外貌、服装与体型特征）】");
    for (const character of characters) lines.push(`- ${formatCharacterSummary(character)}`);

    const relationLines: string[] = [];
    const seen = new Set<string>();
    for (const character of characters) {
      for (const relation of character.relations || []) {
        const target =
          (relation.targetCharacterId && characterById.get(relation.targetCharacterId)) ||
          (relation.targetName && characterById.get(relation.targetName)) ||
          null;
        const targetName = target?.name || relation.targetName || "对方";
        const text = joinParts([relation.type, relation.description], "：");
        const key = [character.name, targetName, text].join("|");
        if (seen.has(key)) continue;
        seen.add(key);
        relationLines.push(`- 「${character.name}」 → 「${targetName}」：${text || "有关系"}`);
      }
    }
    for (const note of input.relationNotes || []) {
      if (note.trim()) relationLines.push(`- ${note.trim()}`);
    }
    if (relationLines.length) {
      lines.push("", "【人物关系（互动、距离、目光与情绪须与关系一致）】", ...relationLines);
    }
  }

  if (whiteModel) {
    const layout = whiteModel.layout;
    const placements = layout.placements.filter(Boolean);
    if (placements.length || layout.props.length || whiteModel.description || whiteModel.prompt) {
      lines.push("", `【白模站位与空间关系（白模设计「${whiteModel.name}」）】`);
      if (whiteModel.description) lines.push(`- 场景/构图：${whiteModel.description}`);
      if (whiteModel.prompt) lines.push(`- 白模风格提示：${whiteModel.prompt}`);
      lines.push(`- ${describeCamera(layout)}`);
      if (layout.props.length) {
        lines.push("- 道具位置（舞台左上为原点，向右、向机位为正）："+layout.props.map(p =>
          `${p.label} (${Math.round(p.x)}%, ${Math.round(p.y)}%)`).join("、"));
      }
      if (placements.length) {
        lines.push("- 人物站位（俯视摆位，画面下方为靠近机位的前景）：");
        for (const placement of placements) lines.push(`  - ${describePlacement(placement, layout)}`);
        const relatives = describeRelativePositions(placements, layout);
        if (relatives.length) {
          lines.push("- 相对位置：");
          for (const relation of relatives) lines.push(`  - ${relation.text}`);
        }
      }
    }
  }

  return lines.join("\n").trim();
}

export function resolveCharacterReferenceIds(
  character: Pick<CharacterInput, "assetIds" | "coverAssetId">
): string[] {
  return Array.from(
    new Set([character.coverAssetId, ...(character.assetIds || [])].filter((item): item is string => Boolean(item)))
  );
}

export function resolveWhiteModelReferenceIds(
  whiteModel: Pick<WhiteModelInput, "referenceAssetIds" | "coverAssetId">
): string[] {
  return Array.from(
    new Set([whiteModel.coverAssetId, ...(whiteModel.referenceAssetIds || [])].filter((item): item is string => Boolean(item)))
  );
}

export type ReferenceResolution = {
  source: "connected" | "whiteModel" | "character" | "none";
  assetId: string | null;
};

/**
 * Resolve which single reference image a provider should receive.
 * `auto` keeps the historical connected-image behaviour first, then falls
 * back to the selected white model and finally the first character reference.
 */
export function chooseReferenceAsset(input: {
  source?: string | null;
  connectedAssetId?: string | null;
  characters?: Array<Pick<CharacterInput, "assetIds" | "coverAssetId">>;
  whiteModel?: Pick<WhiteModelInput, "referenceAssetIds" | "coverAssetId"> | null;
}): ReferenceResolution {
  const requested = input.source || "auto";
  const connected = input.connectedAssetId || null;
  const white = input.whiteModel ? resolveWhiteModelReferenceIds(input.whiteModel)[0] || null : null;
  const character = (input.characters || [])
    .flatMap((item) => resolveCharacterReferenceIds(item))
    .find(Boolean) || null;
  if (requested === "connected") {
    return connected ? { source: "connected", assetId: connected } : { source: "none", assetId: null };
  }
  if (requested === "whiteModel") {
    return white ? { source: "whiteModel", assetId: white } : { source: "none", assetId: null };
  }
  if (requested === "character") {
    return character ? { source: "character", assetId: character } : { source: "none", assetId: null };
  }
  if (requested === "none") {
    return { source: "none", assetId: null };
  }
  if (connected) return { source: "connected", assetId: connected };
  if (white) return { source: "whiteModel", assetId: white };
  if (character) return { source: "character", assetId: character };
  return { source: "none", assetId: null };
}

export function normalizeCharacterInput(input: CharacterInput): CharacterInput {
  const aliases = Array.from(new Set(input.aliases.map((item) => item.trim()).filter(Boolean))).slice(0, 12);
  const assetIds = Array.from(new Set([input.coverAssetId, ...input.assetIds].filter((item): item is string => Boolean(item)))).slice(0, 8);
  const coverAssetId = input.coverAssetId && assetIds.includes(input.coverAssetId) ? input.coverAssetId : assetIds[0] || null;
  const relations = input.relations
    .map((relation) => ({
      targetCharacterId: relation.targetCharacterId || null,
      targetName: (relation.targetName || "").trim(),
      type: (relation.type || "").trim(),
      description: (relation.description || "").trim()
    }))
    .filter((relation) => Boolean(relation.targetCharacterId || relation.targetName) && Boolean(relation.type || relation.description))
    .slice(0, 24);
  return { ...input, aliases, assetIds, coverAssetId, relations };
}

export function normalizeWhiteModelInput(input: WhiteModelInput): WhiteModelInput {
  const layout = WhiteModelLayoutSchema.parse(input.layout);
  const assetIds = Array.from(
    new Set([input.coverAssetId, ...input.referenceAssetIds].filter((item): item is string => Boolean(item)))
  ).slice(0, 8);
  const coverAssetId = input.coverAssetId && assetIds.includes(input.coverAssetId) ? input.coverAssetId : assetIds[0] || null;
  return {
    ...input,
    layout: {
      ...layout,
      placements: layout.placements.map((placement) => ({
        ...placement,
        characterName: placement.characterName.trim()
      }))
    },
    referenceAssetIds: assetIds,
    coverAssetId
  };
}

export function knownCharacterNameMatch<T extends Pick<CharacterInput, "name" | "aliases">>(
  name: string,
  characters: T[]
): T | null {
  const needle = name.trim().toLowerCase();
  if (!needle) return null;
  return (
    characters.find((character) =>
      [character.name, ...(character.aliases || [])].some((candidate) => candidate.trim().toLowerCase() === needle)
    ) || null
  );
}
