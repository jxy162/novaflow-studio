import { z } from "zod";
import { query, withTransaction } from "./db";
import { HttpError } from "./http";
import { fileViewUrl } from "./media";
import type { SessionUser } from "./auth";
import {
  CharacterInputSchema,
  WhiteModelInputSchema,
  buildCharacterPromptBlock,
  createDefaultWhiteModelLayout,
  normalizeCharacterInput,
  normalizeWhiteModelInput,
  type CharacterDto,
  type CharacterInput,
  type WhiteModelDto,
  type WhiteModelInput
} from "./character";
import { StoryboardShotSchema, normalizeStoryboardShots } from "./storyboard";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toIso(value: unknown): string | undefined {
  if (!value) return undefined;
  if (value instanceof Date) return value.toISOString();
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

type CharacterRow = {
  id: string;
  name: string;
  aliases: unknown;
  role: string;
  identity: string;
  appearance: string;
  personality: string;
  prompt: string;
  asset_ids: unknown;
  cover_asset_id: string | null;
  relations: unknown;
  color: string;
  notes: string;
  owner_id: string | null;
  version: number;
  created_at: unknown;
  updated_at: unknown;
  cover_thumbnail_path?: string | null;
  cover_storage_path?: string | null;
};

type WhiteModelRow = {
  id: string;
  name: string;
  description: string;
  layout: unknown;
  reference_asset_ids: unknown;
  cover_asset_id: string | null;
  prompt: string;
  notes: string;
  owner_id: string | null;
  version: number;
  created_at: unknown;
  updated_at: unknown;
  cover_thumbnail_path?: string | null;
  cover_storage_path?: string | null;
};

function serializeCharacter(row: CharacterRow): CharacterDto {
  const base = CharacterInputSchema.parse({
    name: row.name,
    aliases: asStringArray(row.aliases),
    role: row.role,
    identity: row.identity,
    appearance: row.appearance,
    personality: row.personality,
    prompt: row.prompt,
    assetIds: asStringArray(row.asset_ids),
    coverAssetId: row.cover_asset_id,
    relations: Array.isArray(row.relations) ? row.relations : [],
    color: row.color || "#c6ff4a",
    notes: row.notes
  });
  return {
    ...base,
    id: row.id,
    version: row.version,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    coverThumbnailUrl: row.cover_thumbnail_path ? fileViewUrl(row.cover_thumbnail_path) : null,
    coverUrl: row.cover_storage_path ? fileViewUrl(row.cover_storage_path) : null
  };
}

function serializeWhiteModel(row: WhiteModelRow): WhiteModelDto {
  let layout = createDefaultWhiteModelLayout();
  try {
    layout = WhiteModelInputSchema.shape.layout.parse(row.layout || {});
  } catch {
    layout = createDefaultWhiteModelLayout();
  }
  const base = WhiteModelInputSchema.parse({
    name: row.name,
    description: row.description,
    layout,
    referenceAssetIds: asStringArray(row.reference_asset_ids),
    coverAssetId: row.cover_asset_id,
    prompt: row.prompt,
    notes: row.notes
  });
  return {
    ...base,
    id: row.id,
    version: row.version,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    coverThumbnailUrl: row.cover_thumbnail_path ? fileViewUrl(row.cover_thumbnail_path) : null,
    coverUrl: row.cover_storage_path ? fileViewUrl(row.cover_storage_path) : null
  };
}

const CHARACTER_SELECT = `
  SELECT c.*, a.thumbnail_path AS cover_thumbnail_path, a.storage_path AS cover_storage_path
    FROM characters c
    LEFT JOIN assets a ON a.id = c.cover_asset_id
`;

const WHITE_MODEL_SELECT = `
  SELECT w.*, a.thumbnail_path AS cover_thumbnail_path, a.storage_path AS cover_storage_path
    FROM white_models w
    LEFT JOIN assets a ON a.id = w.cover_asset_id
`;

export async function listCharacters(actor: SessionUser, limit = 200): Promise<CharacterDto[]> {
  const result = await query<CharacterRow>(
    `${CHARACTER_SELECT} WHERE c.owner_id = $1 ORDER BY c.updated_at DESC, c.created_at DESC LIMIT $2`,
    [actor.id, Math.min(200, Math.max(1, limit))]
  );
  return result.rows.map(serializeCharacter);
}

export async function getCharacter(actor: SessionUser, id: string): Promise<CharacterDto | null> {
  if (!UUID_RE.test(id)) return null;
  const result = await query<CharacterRow>(`${CHARACTER_SELECT} WHERE c.id = $1 AND c.owner_id = $2`, [id, actor.id]);
  return result.rows[0] ? serializeCharacter(result.rows[0]) : null;
}

export async function requireCharacter(actor: SessionUser, id: string): Promise<CharacterDto> {
  const character = await getCharacter(actor, id);
  if (!character) throw new HttpError(404, "人物定义不存在或无权访问");
  return character;
}

async function validImageAssetIds(actor: SessionUser, rawIds: string[]): Promise<string[]> {
  const ids = Array.from(new Set(rawIds.filter((id) => UUID_RE.test(id))));
  if (!ids.length) return [];
  const result = await query<{ id: string }>(
    "SELECT id FROM assets WHERE owner_id = $1 AND kind = 'image' AND id = ANY($2::uuid[])",
    [actor.id, ids]
  );
  const allowed = new Set(result.rows.map((row) => row.id));
  return ids.filter((id) => allowed.has(id));
}

async function prepareCharacterInput(
  actor: SessionUser,
  input: CharacterInput,
  selfId?: string
): Promise<CharacterInput> {
  const normalized = normalizeCharacterInput(input);
  normalized.assetIds = await validImageAssetIds(actor, normalized.assetIds);
  normalized.coverAssetId =
    normalized.coverAssetId && normalized.assetIds.includes(normalized.coverAssetId)
      ? normalized.coverAssetId
      : normalized.assetIds[0] || null;

  const own = await listCharacters(actor);
  const byId = new Map(own.map((character) => [character.id, character]));
  const relationSeen = new Set<string>();
  normalized.relations = normalized.relations
    .map((relation) => {
      let targetId = relation.targetCharacterId && UUID_RE.test(relation.targetCharacterId) ? relation.targetCharacterId : null;
      let targetName = relation.targetName || "";
      if (targetId && (!byId.has(targetId) || targetId === selfId)) {
        targetId = null;
      }
      if (!targetId && targetName) {
        const match = own.find(
          (character) =>
            character.id !== selfId &&
            [character.name, ...character.aliases].some((alias) => alias.toLowerCase() === targetName.toLowerCase())
        );
        if (match) {
          targetId = match.id;
          targetName = match.name;
        }
      }
      if (targetId) targetName = byId.get(targetId)?.name || targetName;
      return { ...relation, targetCharacterId: targetId, targetName };
    })
    .filter((relation) => {
      if (!relation.targetCharacterId && !relation.targetName) return false;
      if (relation.targetCharacterId === selfId) return false;
      const key = `${relation.targetCharacterId || relation.targetName.toLowerCase()}|${relation.type}|${relation.description}`;
      if (relationSeen.has(key)) return false;
      relationSeen.add(key);
      return true;
    });
  return normalized;
}

export async function createCharacter(actor: SessionUser, raw: unknown): Promise<CharacterDto> {
  const parsed = CharacterInputSchema.parse(raw);
  const prepared = await prepareCharacterInput(actor, parsed);
  const inserted = await query<CharacterRow>(
    `INSERT INTO characters
      (name, aliases, role, identity, appearance, personality, prompt, asset_ids, cover_asset_id, relations, color, notes, owner_id, created_by)
     VALUES ($1,$2::jsonb,$3,$4,$5,$6,$7,$8::jsonb,$9,$10::jsonb,$11,$12,$13,$13)
     RETURNING *`,
    [
      prepared.name,
      JSON.stringify(prepared.aliases),
      prepared.role,
      prepared.identity,
      prepared.appearance,
      prepared.personality,
      prepared.prompt,
      JSON.stringify(prepared.assetIds),
      prepared.coverAssetId || null,
      JSON.stringify(prepared.relations),
      prepared.color,
      prepared.notes,
      actor.id
    ]
  );
  return requireCharacter(actor, inserted.rows[0].id);
}

export async function updateCharacter(actor: SessionUser, id: string, raw: unknown): Promise<CharacterDto> {
  const existing = await requireCharacter(actor, id);
  const patch = z.record(z.string(), z.unknown()).parse(raw || {});
  const merged = CharacterInputSchema.parse({
    name: existing.name,
    aliases: existing.aliases,
    role: existing.role,
    identity: existing.identity,
    appearance: existing.appearance,
    personality: existing.personality,
    prompt: existing.prompt,
    assetIds: existing.assetIds,
    coverAssetId: existing.coverAssetId,
    relations: existing.relations,
    color: existing.color,
    notes: existing.notes,
    ...patch
  });
  const prepared = await prepareCharacterInput(actor, merged, id);
  const updated = await query<CharacterRow>(
    `UPDATE characters
        SET name=$2, aliases=$3::jsonb, role=$4, identity=$5, appearance=$6, personality=$7, prompt=$8,
            asset_ids=$9::jsonb, cover_asset_id=$10, relations=$11::jsonb, color=$12, notes=$13,
            version=version+1, updated_at=now()
      WHERE id=$1 AND owner_id=$14
      RETURNING *`,
    [
      id,
      prepared.name,
      JSON.stringify(prepared.aliases),
      prepared.role,
      prepared.identity,
      prepared.appearance,
      prepared.personality,
      prepared.prompt,
      JSON.stringify(prepared.assetIds),
      prepared.coverAssetId || null,
      JSON.stringify(prepared.relations),
      prepared.color,
      prepared.notes,
      actor.id
    ]
  );
  if (!updated.rows[0]) throw new HttpError(404, "人物定义不存在或无权访问");
  return requireCharacter(actor, id);
}

/**
 * Remove a character and scrub dangling references from white-model blocking
 * placements, storyboard shots and other characters' relation rows.
 */
export async function deleteCharacter(actor: SessionUser, id: string): Promise<void> {
  const existing = await requireCharacter(actor, id);
  await withTransaction(async (client) => {
    const characters = await client.query<CharacterRow>(
      "SELECT id, relations FROM characters WHERE owner_id = $1 AND id <> $2",
      [actor.id, id]
    );
    for (const row of characters.rows) {
      const relations = Array.isArray(row.relations) ? row.relations : [];
      const next = relations.filter(
        (relation) => !(relation && typeof relation === "object" && (relation as Record<string, unknown>).targetCharacterId === id)
      );
      if (next.length !== relations.length) {
        await client.query("UPDATE characters SET relations = $2::jsonb, version = version + 1, updated_at = now() WHERE id = $1", [
          row.id,
          JSON.stringify(next)
        ]);
      }
    }
    const models = await client.query<WhiteModelRow>("SELECT id, layout FROM white_models WHERE owner_id = $1", [actor.id]);
    for (const row of models.rows) {
      const layout = row.layout && typeof row.layout === "object" ? (row.layout as Record<string, unknown>) : {};
      const placements = Array.isArray(layout.placements) ? layout.placements : [];
      const next = placements.filter(
        (placement) => !(placement && typeof placement === "object" && (placement as Record<string, unknown>).characterId === id)
      );
      if (next.length !== placements.length) {
        await client.query("UPDATE white_models SET layout = $2::jsonb, version = version + 1, updated_at = now() WHERE id = $1", [
          row.id,
          JSON.stringify({ ...layout, placements: next })
        ]);
      }
    }
    const storyboards = await client.query<{ id: string; shots: unknown }>(
      "SELECT id, shots FROM storyboards WHERE owner_id = $1",
      [actor.id]
    );
    for (const row of storyboards.rows) {
      const shots = Array.isArray(row.shots) ? row.shots : [];
      let changed = false;
      const next = shots.map((shot) => {
        if (!shot || typeof shot !== "object") return shot;
        const record = shot as Record<string, unknown>;
        const ids = Array.isArray(record.characterIds) ? record.characterIds.filter((value) => value !== id) : [];
        if (ids.length !== (Array.isArray(record.characterIds) ? record.characterIds.length : 0)) changed = true;
        return { ...record, characterIds: ids };
      });
      if (changed) {
        await client.query("UPDATE storyboards SET shots = $2::jsonb, version = version + 1, updated_at = now() WHERE id = $1", [
          row.id,
          JSON.stringify(next)
        ]);
      }
    }
    await client.query("DELETE FROM characters WHERE id = $1 AND owner_id = $2", [id, actor.id]);
  });
  void existing;
}

/* -------------------------------------------------------------------------- */
/* White models                                                               */
/* -------------------------------------------------------------------------- */

export async function listWhiteModels(actor: SessionUser, limit = 200): Promise<WhiteModelDto[]> {
  const result = await query<WhiteModelRow>(
    `${WHITE_MODEL_SELECT} WHERE w.owner_id = $1 ORDER BY w.updated_at DESC, w.created_at DESC LIMIT $2`,
    [actor.id, Math.min(200, Math.max(1, limit))]
  );
  return result.rows.map(serializeWhiteModel);
}

export async function getWhiteModel(actor: SessionUser, id: string): Promise<WhiteModelDto | null> {
  if (!UUID_RE.test(id)) return null;
  const result = await query<WhiteModelRow>(`${WHITE_MODEL_SELECT} WHERE w.id = $1 AND w.owner_id = $2`, [id, actor.id]);
  return result.rows[0] ? serializeWhiteModel(result.rows[0]) : null;
}

export async function requireWhiteModel(actor: SessionUser, id: string): Promise<WhiteModelDto> {
  const model = await getWhiteModel(actor, id);
  if (!model) throw new HttpError(404, "白模设计不存在或无权访问");
  return model;
}

async function prepareWhiteModelInput(actor: SessionUser, input: WhiteModelInput): Promise<WhiteModelInput> {
  const normalized = normalizeWhiteModelInput(input);
  normalized.referenceAssetIds = await validImageAssetIds(actor, normalized.referenceAssetIds);
  normalized.coverAssetId =
    normalized.coverAssetId && normalized.referenceAssetIds.includes(normalized.coverAssetId)
      ? normalized.coverAssetId
      : normalized.referenceAssetIds[0] || null;
  const characters = await listCharacters(actor);
  const byId = new Map(characters.map((character) => [character.id, character]));
  const seen = new Set<string>();
  normalized.layout.placements = normalized.layout.placements
    .filter((placement) => {
      if (!byId.has(placement.characterId) || seen.has(placement.characterId)) return false;
      seen.add(placement.characterId);
      return true;
    })
    .map((placement) => ({
      ...placement,
      characterName: byId.get(placement.characterId)?.name || placement.characterName
    }));
  return normalized;
}

export async function createWhiteModel(actor: SessionUser, raw: unknown): Promise<WhiteModelDto> {
  const parsed = WhiteModelInputSchema.parse(raw);
  const prepared = await prepareWhiteModelInput(actor, parsed);
  const inserted = await query<WhiteModelRow>(
    `INSERT INTO white_models
      (name, description, layout, reference_asset_ids, cover_asset_id, prompt, notes, owner_id, created_by)
     VALUES ($1,$2,$3::jsonb,$4::jsonb,$5,$6,$7,$8,$8)
     RETURNING *`,
    [
      prepared.name,
      prepared.description,
      JSON.stringify(prepared.layout),
      JSON.stringify(prepared.referenceAssetIds),
      prepared.coverAssetId || null,
      prepared.prompt,
      prepared.notes,
      actor.id
    ]
  );
  return requireWhiteModel(actor, inserted.rows[0].id);
}

export async function updateWhiteModel(actor: SessionUser, id: string, raw: unknown): Promise<WhiteModelDto> {
  const existing = await requireWhiteModel(actor, id);
  const patch = z.record(z.string(), z.unknown()).parse(raw || {});
  const merged = WhiteModelInputSchema.parse({
    name: existing.name,
    description: existing.description,
    layout: existing.layout,
    referenceAssetIds: existing.referenceAssetIds,
    coverAssetId: existing.coverAssetId,
    prompt: existing.prompt,
    notes: existing.notes,
    ...patch
  });
  const prepared = await prepareWhiteModelInput(actor, merged);
  const updated = await query<WhiteModelRow>(
    `UPDATE white_models
        SET name=$2, description=$3, layout=$4::jsonb, reference_asset_ids=$5::jsonb, cover_asset_id=$6,
            prompt=$7, notes=$8, version=version+1, updated_at=now()
      WHERE id=$1 AND owner_id=$9
      RETURNING *`,
    [
      id,
      prepared.name,
      prepared.description,
      JSON.stringify(prepared.layout),
      JSON.stringify(prepared.referenceAssetIds),
      prepared.coverAssetId || null,
      prepared.prompt,
      prepared.notes,
      actor.id
    ]
  );
  if (!updated.rows[0]) throw new HttpError(404, "白模设计不存在或无权访问");
  return requireWhiteModel(actor, id);
}

export async function deleteWhiteModel(actor: SessionUser, id: string): Promise<void> {
  await requireWhiteModel(actor, id);
  await withTransaction(async (client) => {
    const storyboards = await client.query<{ id: string; shots: unknown }>(
      "SELECT id, shots FROM storyboards WHERE owner_id = $1",
      [actor.id]
    );
    for (const row of storyboards.rows) {
      const shots = Array.isArray(row.shots) ? row.shots : [];
      let changed = false;
      const next = shots.map((shot) => {
        if (!shot || typeof shot !== "object") return shot;
        const record = shot as Record<string, unknown>;
        if (record.whiteModelId !== id) return shot;
        changed = true;
        return { ...record, whiteModelId: null };
      });
      if (changed) {
        await client.query("UPDATE storyboards SET shots = $2::jsonb, version = version + 1, updated_at = now() WHERE id = $1", [
          row.id,
          JSON.stringify(next)
        ]);
      }
    }
    await client.query("DELETE FROM white_models WHERE id = $1 AND owner_id = $2", [id, actor.id]);
  });
}

/* -------------------------------------------------------------------------- */
/* Generation context                                                         */
/* -------------------------------------------------------------------------- */

export type CharacterGenerationContext = {
  characters: CharacterDto[];
  whiteModel: WhiteModelDto | null;
  promptBlock: string;
};

/**
 * Worker helper: load the selected characters/white model and build the prompt
 * block appended to video generation prompts. Unknown/deleted references are
 * ignored gracefully so old workflows keep working.
 */
export async function loadCharacterGenerationContext(
  ownerId: string | null | undefined,
  input: { characterIds?: unknown; whiteModelId?: unknown }
): Promise<CharacterGenerationContext> {
  const owner = ownerId && UUID_RE.test(ownerId) ? ownerId : null;
  const rawIds = Array.isArray(input.characterIds) ? input.characterIds : [];
  const characterIds = Array.from(
    new Set(rawIds.filter((id): id is string => typeof id === "string" && UUID_RE.test(id)))
  ).slice(0, 24);
  const whiteModelId =
    typeof input.whiteModelId === "string" && UUID_RE.test(input.whiteModelId) ? input.whiteModelId : null;
  if (!owner) return { characters: [], whiteModel: null, promptBlock: "" };

  let whiteModel: WhiteModelDto | null = null;
  if (whiteModelId) {
    const result = await query<WhiteModelRow>(
      `${WHITE_MODEL_SELECT} WHERE w.id = $1 AND w.owner_id = $2`,
      [whiteModelId, owner]
    );
    whiteModel = result.rows[0] ? serializeWhiteModel(result.rows[0]) : null;
  }
  const allIds = new Set(characterIds);
  for (const placement of whiteModel?.layout.placements || []) allIds.add(placement.characterId);
  const ids = Array.from(allIds).filter(id => UUID_RE.test(id)).slice(0, 44);
  let characters: CharacterDto[] = [];
  if (ids.length) {
    const result = await query<CharacterRow>(
      `${CHARACTER_SELECT} WHERE c.owner_id = $1 AND c.id = ANY($2::uuid[])`,
      [owner, ids]
    );
    characters = result.rows.map(serializeCharacter);
    // Preserve selection order for deterministic prompts.
    const order = new Map(ids.map((id, index) => [id, index]));
    characters.sort((a, b) => (order.get(a.id) ?? 999) - (order.get(b.id) ?? 999));
  }
  return {
    characters,
    whiteModel,
    promptBlock: buildCharacterPromptBlock({ characters, whiteModel })
  };
}

/** Used by AI prompt assembly: compact catalog of characters and white models. */
export async function loadPreproductionCatalog(actor: SessionUser): Promise<{
  characters: CharacterDto[];
  whiteModels: WhiteModelDto[];
}> {
  const [characters, whiteModels] = await Promise.all([listCharacters(actor, 100), listWhiteModels(actor, 60)]);
  return { characters, whiteModels };
}

export { StoryboardShotSchema, normalizeStoryboardShots };
