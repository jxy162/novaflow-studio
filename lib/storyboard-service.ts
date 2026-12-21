import { z } from "zod";
import { assertWorkflowAccess } from "./api-auth";
import type { SessionUser } from "./auth";
import { query, withTransaction } from "./db";
import { HttpError } from "./http";
import {
  StoryboardExportSchema,
  StoryboardInputSchema,
  StoryboardShotSchema,
  buildStoryboardShotPrompt,
  normalizeStoryboardShots,
  resolveStoryboardReferences,
  serializeStoryboardExport,
  storyboardStats,
  storyboardTotalDuration,
  type StoryboardDto,
  type StoryboardInput,
  type StoryboardShot,
  type StoryboardSummary,
  type StoryboardWorkflowExport
} from "./storyboard";
import {
  parseStoryboardMarkdown,
  storyboardFileBase,
  storyboardToMarkdown
} from "./storyboard-markdown";
import {
  listCharacters,
  listWhiteModels,
  createCharacter,
  updateCharacter,
  createWhiteModel,
  type CharacterGenerationContext
} from "./character-service";
import type { CharacterDto, WhiteModelDto } from "./character";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_IMPORT_BYTES = 1_500_000;

function toIso(value: unknown): string | undefined {
  if (!value) return undefined;
  if (value instanceof Date) return value.toISOString();
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

type StoryboardRow = {
  id: string;
  title: string;
  description: string;
  shots: unknown;
  source_format: string;
  source_markdown: string;
  workflow_id: string | null;
  owner_id: string | null;
  version: number;
  created_at: unknown;
  updated_at: unknown;
  workflow_name?: string | null;
};

function parseShots(value: unknown): StoryboardShot[] {
  if (!Array.isArray(value)) return [];
  try {
    return normalizeStoryboardShots(value as Array<Partial<StoryboardShot>>);
  } catch {
    return [];
  }
}

function serializeStoryboardRow(row: StoryboardRow): StoryboardDto {
  const shots = parseShots(row.shots);
  const sourceFormat = ["manual", "markdown", "json", "ai"].includes(row.source_format)
    ? (row.source_format as StoryboardInput["sourceFormat"])
    : "manual";
  return {
    id: row.id,
    title: row.title,
    description: row.description || "",
    shots,
    workflowId: row.workflow_id || null,
    sourceFormat,
    sourceMarkdown: row.source_markdown || "",
    version: row.version,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    workflowName: row.workflow_name || null,
    ...storyboardStats(shots)
  };
}

function storyboardInputFromDto(storyboard: StoryboardDto): StoryboardInput {
  return {
    title: storyboard.title,
    description: storyboard.description || "",
    shots: storyboard.shots,
    workflowId: storyboard.workflowId || null,
    sourceFormat: storyboard.sourceFormat || "manual",
    sourceMarkdown: storyboard.sourceMarkdown || ""
  };
}

async function validateWorkflowId(actor: SessionUser, workflowId: string | null | undefined): Promise<string | null> {
  const value = (workflowId || "").trim();
  if (!value) return null;
  if (!UUID_RE.test(value)) throw new HttpError(400, "关联的工作流 ID 无效");
  await assertWorkflowAccess(value, actor, { write: true });
  return value;
}

type StoryboardListOptions = { workflowId?: string | null; limit?: number };

/** Keep full shot text and original Markdown out of the list page and assistant picker. */
export async function listStoryboardSummaries(
  actor: SessionUser,
  options: StoryboardListOptions = {}
): Promise<StoryboardSummary[]> {
  const limit = Math.min(200, Math.max(1, Math.floor(options.limit ?? 100)));
  const workflowId = (options.workflowId || "").trim();
  if (workflowId && !UUID_RE.test(workflowId)) return [];
  const result = await query<StoryboardSummary>(
    `SELECT s.id, s.title, s.description, s.version, s.source_format AS "sourceFormat",
            s.created_at AS "createdAt", s.updated_at AS "updatedAt",
            s.workflow_id AS "workflowId", w.name AS "workflowName",
            stats.*
       FROM (
         SELECT id, title, description, version, source_format, created_at, updated_at, workflow_id, shots
           FROM storyboards
          WHERE owner_id = $1 AND ($2::uuid IS NULL OR workflow_id = $2)
          ORDER BY updated_at DESC, created_at DESC LIMIT $3
       ) s
       LEFT JOIN workflows w ON w.id = s.workflow_id
       CROSS JOIN LATERAL (
         SELECT count(*)::int AS "shotCount",
                count(*) FILTER (WHERE btrim(shot->>'prompt') <> '')::int AS "promptCount",
                round(coalesce(sum(coalesce((shot->>'durationSeconds')::numeric, 5)), 0), 3)::float8 AS "totalDurationSeconds"
           FROM jsonb_array_elements(s.shots) AS shot
       ) stats
      ORDER BY s.updated_at DESC, s.created_at DESC`,
    [actor.id, workflowId || null, limit]
  );
  return result.rows.map((row) => ({ ...row, createdAt: toIso(row.createdAt), updatedAt: toIso(row.updatedAt) }));
}

export async function listStoryboards(
  actor: SessionUser,
  options: StoryboardListOptions = {}
): Promise<StoryboardDto[]> {
  const limit = Math.min(200, Math.max(1, Math.floor(options.limit ?? 100)));
  const workflowId = (options.workflowId || "").trim();
  if (workflowId && !UUID_RE.test(workflowId)) return [];
  const result = workflowId
    ? await query<StoryboardRow>(
        `SELECT s.*, w.name AS workflow_name
           FROM storyboards s LEFT JOIN workflows w ON w.id = s.workflow_id
          WHERE s.owner_id = $1 AND s.workflow_id = $2
          ORDER BY s.updated_at DESC, s.created_at DESC LIMIT $3`,
        [actor.id, workflowId, limit]
      )
    : await query<StoryboardRow>(
        `SELECT s.*, w.name AS workflow_name
           FROM storyboards s LEFT JOIN workflows w ON w.id = s.workflow_id
          WHERE s.owner_id = $1
          ORDER BY s.updated_at DESC, s.created_at DESC LIMIT $2`,
        [actor.id, limit]
      );
  return result.rows.map(serializeStoryboardRow);
}

export async function getStoryboard(actor: SessionUser, id: string): Promise<StoryboardDto | null> {
  if (!UUID_RE.test(id)) return null;
  const result = await query<StoryboardRow>(
    `SELECT s.*, w.name AS workflow_name
       FROM storyboards s LEFT JOIN workflows w ON w.id = s.workflow_id
      WHERE s.id = $1 AND s.owner_id = $2`,
    [id, actor.id]
  );
  return result.rows[0] ? serializeStoryboardRow(result.rows[0]) : null;
}

export async function requireStoryboard(actor: SessionUser, id: string): Promise<StoryboardDto> {
  const storyboard = await getStoryboard(actor, id);
  if (!storyboard) throw new HttpError(404, "分镜表不存在或无权访问");
  return storyboard;
}

async function resolveForActor(actor: SessionUser, shots: StoryboardShot[]): Promise<StoryboardShot[]> {
  const [characters, whiteModels] = await Promise.all([listCharacters(actor), listWhiteModels(actor)]);
  return resolveStoryboardReferences(normalizeStoryboardShots(shots), characters, whiteModels);
}

export async function createStoryboard(actor: SessionUser, raw: unknown): Promise<StoryboardDto> {
  const parsed = StoryboardInputSchema.parse(raw);
  const workflowId = await validateWorkflowId(actor, parsed.workflowId);
  const shots = await resolveForActor(actor, parsed.shots);
  const inserted = await query<StoryboardRow>(
    `INSERT INTO storyboards (title, description, shots, source_format, source_markdown, workflow_id, owner_id, created_by)
     VALUES ($1,$2,$3::jsonb,$4,$5,$6,$7,$7)
     RETURNING *`,
    [
      parsed.title,
      parsed.description,
      JSON.stringify(shots),
      parsed.sourceFormat,
      parsed.sourceMarkdown.slice(0, 500_000),
      workflowId,
      actor.id
    ]
  );
  return requireStoryboard(actor, inserted.rows[0].id);
}

/**
 * PATCH fields must be optional *without* Zod defaults: partial() on a schema
 * whose fields have defaults still fills those defaults and would wipe shots
 * when a caller only links a workflow. Build an explicit optional patch.
 */
const StoryboardPatchSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(2000).optional(),
  shots: z.array(StoryboardShotSchema).max(80).optional(),
  workflowId: z.string().trim().max(100).nullable().optional(),
  sourceFormat: z.enum(["manual", "markdown", "json", "ai"]).optional(),
  sourceMarkdown: z.string().max(500_000).optional(),
  version: z.number().int().positive().optional()
});

export async function updateStoryboard(actor: SessionUser, id: string, raw: unknown): Promise<StoryboardDto> {
  const existing = await requireStoryboard(actor, id);
  const patch = StoryboardPatchSchema.parse(raw || {});
  if (patch.version !== undefined && patch.version !== existing.version) {
    throw new HttpError(409, `分镜表已被其他窗口修改（当前版本 v${existing.version}），请刷新后再试`, {
      currentVersion: existing.version
    });
  }
  const merged: StoryboardInput = StoryboardInputSchema.parse({
    ...storyboardInputFromDto(existing),
    ...patch,
    title: patch.title ?? existing.title,
    description: patch.description ?? existing.description,
    shots: patch.shots ?? existing.shots,
    workflowId: patch.workflowId !== undefined ? patch.workflowId : existing.workflowId,
    sourceFormat: patch.sourceFormat ?? existing.sourceFormat,
    sourceMarkdown: patch.sourceMarkdown ?? existing.sourceMarkdown
  });
  const workflowId = await validateWorkflowId(actor, merged.workflowId);
  const shots = await resolveForActor(actor, merged.shots);
  const updated = await query<StoryboardRow>(
    `UPDATE storyboards
        SET title=$2, description=$3, shots=$4::jsonb, source_format=$5, source_markdown=$6,
            workflow_id=$7, version=version+1, updated_at=now()
      WHERE id=$1 AND owner_id=$8 AND version=$9
      RETURNING *`,
    [
      id,
      merged.title,
      merged.description,
      JSON.stringify(shots),
      merged.sourceFormat,
      merged.sourceMarkdown.slice(0, 500_000),
      workflowId,
      actor.id,
      existing.version
    ]
  );
  if (!updated.rows[0]) throw new HttpError(409, "分镜表已被修改或删除，请刷新后再试");
  return requireStoryboard(actor, id);
}

export async function deleteStoryboard(actor: SessionUser, id: string): Promise<void> {
  await requireStoryboard(actor, id);
  await query("DELETE FROM storyboards WHERE id = $1 AND owner_id = $2", [id, actor.id]);
}

/* -------------------------------------------------------------------------- */
/* Parsing / importing                                                        */
/* -------------------------------------------------------------------------- */

export type StoryboardImportBody = {
  content: string;
  format?: "auto" | "markdown" | "json";
  filename?: string;
  title?: string;
  workflowId?: string | null;
};

function detectImportFormat(body: StoryboardImportBody): "markdown" | "json" {
  if (body.format === "markdown" || body.format === "json") return body.format;
  const trimmed = body.content.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return "json";
  if (/\.json$/i.test(body.filename || "")) return "json";
  return "markdown";
}

const ImportBodySchema = z.object({
  content: z.string().min(1, "请提供分镜文档内容").max(MAX_IMPORT_BYTES, "分镜文档过大（上限约 1.5 MB）"),
  format: z.enum(["auto", "markdown", "json"]).optional().default("auto"),
  filename: z.string().trim().max(200).optional(),
  title: z.string().trim().max(120).optional(),
  workflowId: z.string().trim().max(100).nullable().optional()
});

type ParsedImport = {
  format: "markdown" | "json";
  title: string;
  description: string;
  shots: StoryboardShot[];
  sourceMarkdown: string;
  exportPayload: StoryboardWorkflowExport | null;
  warnings: string[];
  characterNames: string[];
  whiteModelNames: string[];
};

function parseImportContent(body: StoryboardImportBody): ParsedImport {
  const format = detectImportFormat(body);
  if (format === "markdown") {
    const parsed = parseStoryboardMarkdown(body.content, { filename: body.filename });
    return {
      format,
      title: body.title || parsed.title,
      description: parsed.description,
      shots: parsed.shots,
      sourceMarkdown: body.content,
      exportPayload: null,
      warnings: parsed.warnings,
      characterNames: parsed.characterNames,
      whiteModelNames: parsed.whiteModelNames
    };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(body.content);
  } catch {
    throw new HttpError(400, "JSON 分镜文档无法解析，请检查格式");
  }
  const exported = StoryboardExportSchema.safeParse(raw);
  if (exported.success) {
    return {
      format,
      title: body.title || exported.data.storyboard.title,
      description: exported.data.storyboard.description,
      shots: normalizeStoryboardShots(exported.data.storyboard.shots),
      sourceMarkdown: "",
      exportPayload: exported.data,
      warnings: [],
      characterNames: [],
      whiteModelNames: []
    };
  }
  const plain = StoryboardInputSchema.safeParse(raw);
  if (plain.success) {
    return {
      format,
      title: body.title || plain.data.title,
      description: plain.data.description,
      shots: normalizeStoryboardShots(plain.data.shots),
      sourceMarkdown: "",
      exportPayload: null,
      warnings: [],
      characterNames: [],
      whiteModelNames: []
    };
  }
  throw new HttpError(400, "JSON 分镜文档格式无效：需要 novaflow.storyboard v1 或 { title, shots } 结构", {
    issues: exported.error.issues.slice(0, 8).map((issue) => `${issue.path.join(".")}: ${issue.message}`)
  });
}

/**
 * Preview a Markdown/JSON document without saving. Character and white-model
 * names are resolved against the user's current workspace so the editor
 * immediately shows linked people.
 */
export async function previewStoryboardImport(
  actor: SessionUser,
  raw: unknown
): Promise<{
  title: string;
  description: string;
  shots: StoryboardShot[];
  format: "markdown" | "json";
  warnings: string[];
  characterNames: string[];
  whiteModelNames: string[];
  snapshotCounts: { characters: number; whiteModels: number } | null;
}> {
  const body = ImportBodySchema.parse(raw);
  const parsed = parseImportContent(body);
  const [characters, whiteModels] = await Promise.all([listCharacters(actor), listWhiteModels(actor)]);
  let shots = resolveStoryboardReferences(parsed.shots, characters, whiteModels);
  if (parsed.exportPayload) {
    // Preview snapshots: map by sourceId when the same names already exist.
    const characterMap = new Map<string, string>();
    for (const snapshot of parsed.exportPayload.characters) {
      const match = characters.find((item) => item.name.toLowerCase() === snapshot.name.toLowerCase());
      if (match && snapshot.sourceId) characterMap.set(snapshot.sourceId, match.id);
    }
    const whiteModelMap = new Map<string, string>();
    for (const snapshot of parsed.exportPayload.whiteModels) {
      const match = whiteModels.find((item) => item.name.toLowerCase() === snapshot.name.toLowerCase());
      if (match && snapshot.sourceId) whiteModelMap.set(snapshot.sourceId, match.id);
    }
    if (characterMap.size || whiteModelMap.size) {
      shots = resolveStoryboardReferences(
        shots.map((shot) => ({
          ...shot,
          characterIds: shot.characterIds.map((id) => characterMap.get(id) || id),
          whiteModelId: shot.whiteModelId ? whiteModelMap.get(shot.whiteModelId) || shot.whiteModelId : null
        })),
        characters,
        whiteModels
      );
    }
  }
  const warnings = [...parsed.warnings];
  const unmatchedCharacters = Array.from(
    new Set(shots.flatMap((shot) => shot.characters).filter((name) => !characters.some((character) => [character.name, ...character.aliases].some((alias) => alias.toLowerCase() === name.toLowerCase()))))
  );
  const unmatchedModels = Array.from(
    new Set(shots.map((shot) => shot.whiteModelName).filter((name) => name && !whiteModels.some((model) => model.name.toLowerCase() === name.toLowerCase())))
  );
  if (parsed.format === "markdown" && (unmatchedCharacters.length || unmatchedModels.length)) {
    warnings.push(
      `未匹配到人物定义：${unmatchedCharacters.length ? unmatchedCharacters.join("、") : "无"}；未匹配到白模：${unmatchedModels.length ? unmatchedModels.join("、") : "无"}。未匹配名称会保留在分镜中。`
    );
  }
  return {
    title: parsed.title,
    description: parsed.description,
    shots,
    format: parsed.format,
    warnings,
    characterNames: Array.from(new Set(shots.flatMap((shot) => shot.characters))).slice(0, 100),
    whiteModelNames: Array.from(new Set(shots.map((shot) => shot.whiteModelName).filter(Boolean))).slice(0, 100),
    snapshotCounts: parsed.exportPayload
      ? { characters: parsed.exportPayload.characters.length, whiteModels: parsed.exportPayload.whiteModels.length }
      : null
  };
}

export async function importStoryboard(
  actor: SessionUser,
  raw: unknown
): Promise<{
  storyboard: StoryboardDto;
  warnings: string[];
  imported: { characters: number; whiteModels: number };
}> {
  const body = ImportBodySchema.parse(raw);
  const workflowId = await validateWorkflowId(actor, body.workflowId);
  const parsed = parseImportContent(body);
  const warnings = [...parsed.warnings];
  let shots = parsed.shots;
  let importedCharacters = 0;
  let importedWhiteModels = 0;

  if (parsed.format === "markdown" && parsed.shots.length) {
    const [knownCharacters, knownWhiteModels] = await Promise.all([listCharacters(actor), listWhiteModels(actor)]);
    const unmatchedCharacters = Array.from(
      new Set(
        parsed.shots.flatMap((shot) => shot.characters).filter(
          (name) =>
            !knownCharacters.some((character) =>
              [character.name, ...character.aliases].some((alias) => alias.toLowerCase() === name.toLowerCase())
            )
        )
      )
    );
    const unmatchedModels = Array.from(
      new Set(parsed.shots.map((shot) => shot.whiteModelName).filter((name) => name && !knownWhiteModels.some((model) => model.name.toLowerCase() === name.toLowerCase())))
    );
    if (unmatchedCharacters.length || unmatchedModels.length) {
      warnings.push(
        `未匹配到人物定义：${unmatchedCharacters.length ? unmatchedCharacters.join("、") : "无"}；未匹配到白模：${unmatchedModels.length ? unmatchedModels.join("、") : "无"}。未匹配名称会保留在分镜中，可稍后在编辑器里绑定或创建人物定义。`
      );
    }
  }

  if (parsed.exportPayload) {
    const existingCharacters = await listCharacters(actor);
    const existingModels = await listWhiteModels(actor);
    const characterMap = new Map<string, string>();
    const createdCharacterIds: Array<{ id: string; snapshot: (typeof parsed.exportPayload.characters)[number] }> = [];
    for (const snapshot of parsed.exportPayload.characters) {
      const match = existingCharacters.find(
        (item) =>
          item.name.toLowerCase() === snapshot.name.toLowerCase() ||
          snapshot.aliases.some((alias) => [item.name, ...item.aliases].some((candidate) => candidate.toLowerCase() === alias.toLowerCase()))
      );
      if (match) {
        if (snapshot.sourceId) characterMap.set(snapshot.sourceId, match.id);
        continue;
      }
      try {
        const created = await createCharacter(actor, snapshot);
        importedCharacters += 1;
        if (snapshot.sourceId) characterMap.set(snapshot.sourceId, created.id);
        createdCharacterIds.push({ id: created.id, snapshot });
      } catch (error) {
        warnings.push(`人物「${snapshot.name}」导入失败：${error instanceof Error ? error.message : "未知错误"}`);
      }
    }
    // Second pass: remap new characters' relations now that every snapshot has an id.
    for (const item of createdCharacterIds) {
      const relations = (item.snapshot.relations || []).map((relation) => ({
        targetCharacterId: relation.targetCharacterId ? characterMap.get(relation.targetCharacterId) || null : null,
        targetName: relation.targetName,
        type: relation.type,
        description: relation.description
      }));
      if (relations.length) {
        await updateCharacter(actor, item.id, { relations }).catch(() => undefined);
      }
    }

    const whiteModelMap = new Map<string, string>();
    for (const snapshot of parsed.exportPayload.whiteModels) {
      const match = existingModels.find((item) => item.name.toLowerCase() === snapshot.name.toLowerCase());
      if (match) {
        if (snapshot.sourceId) whiteModelMap.set(snapshot.sourceId, match.id);
        continue;
      }
      try {
        const layout = {
          ...snapshot.layout,
          placements: snapshot.layout.placements
            .map((placement) => ({
              ...placement,
              characterId: characterMap.get(placement.characterId) || "",
              characterName: placement.characterName
            }))
            .filter((placement) => placement.characterId)
        };
        const created = await createWhiteModel(actor, { ...snapshot, layout });
        importedWhiteModels += 1;
        if (snapshot.sourceId) whiteModelMap.set(snapshot.sourceId, created.id);
      } catch (error) {
        warnings.push(`白模「${snapshot.name}」导入失败：${error instanceof Error ? error.message : "未知错误"}`);
      }
    }

    shots = shots.map((shot) => ({
      ...shot,
      characterIds: shot.characterIds.map((id) => characterMap.get(id) || id),
      whiteModelId: shot.whiteModelId ? whiteModelMap.get(shot.whiteModelId) || null : null
    }));
  }

  const created = await createStoryboard(actor, {
    title: parsed.title,
    description: parsed.description,
    shots,
    workflowId,
    sourceFormat: parsed.format,
    sourceMarkdown: parsed.sourceMarkdown
  });
  return { storyboard: created, warnings, imported: { characters: importedCharacters, whiteModels: importedWhiteModels } };
}

/* -------------------------------------------------------------------------- */
/* Export                                                                     */
/* -------------------------------------------------------------------------- */

export async function exportStoryboard(
  actor: SessionUser,
  id: string,
  format: "md" | "json"
): Promise<{ filename: string; content: string; contentType: string }> {
  const storyboard = await requireStoryboard(actor, id);
  const [characters, whiteModels] = await Promise.all([listCharacters(actor), listWhiteModels(actor)]);
  const base = storyboardFileBase(storyboard.title);
  if (format === "json") {
    const payload = serializeStoryboardExport({
      title: storyboard.title,
      description: storyboard.description,
      shots: storyboard.shots,
      characters,
      whiteModels
    });
    return {
      filename: `${base}.novaflow-storyboard.json`,
      content: JSON.stringify(payload, null, 2),
      contentType: "application/json; charset=utf-8"
    };
  }
  return {
    filename: `${base}-分镜表.md`,
    content: storyboardToMarkdown({
      title: storyboard.title,
      description: storyboard.description,
      shots: storyboard.shots,
      characters,
      whiteModels
    }),
    contentType: "text/markdown; charset=utf-8"
  };
}

/** Compact draft used by AI conversion and agent persistence. */
export function toStoryboardDraft(storyboard: Pick<StoryboardDto, "title" | "description" | "shots">): {
  title: string;
  description: string;
  shots: StoryboardShot[];
} {
  return {
    title: storyboard.title,
    description: storyboard.description || "",
    shots: normalizeStoryboardShots(storyboard.shots)
  };
}

export function buildStoryboardShotPromptForDto(
  shot: StoryboardShot,
  characters: CharacterDto[],
  whiteModels: WhiteModelDto[]
): string {
  return buildStoryboardShotPrompt(
    shot,
    characters,
    shot.whiteModelId ? whiteModels.find((model) => model.id === shot.whiteModelId) || null : null
  );
}

export type AgentStoryboardDraft = {
  sourceVersion?: number;
  title: string;
  description?: string;
  shots: StoryboardShot[];
};

/** Materialize a turn only once, including concurrent retries and sibling solutions. */
export async function ensureAgentStoryboard(input: {
  actor: SessionUser;
  solutionId: string;
  workflowId: string;
  storyboard: AgentStoryboardDraft;
  sourceStoryboardId?: string | null;
}): Promise<string> {
  const { actor, solutionId, workflowId } = input;
  const parsed = StoryboardInputSchema.pick({ title: true, description: true, shots: true })
    .extend({ sourceVersion: z.number().int().positive().optional() })
    .safeParse(input.storyboard);
  if (!parsed.success || !parsed.data.shots.length) {
    throw new HttpError(422, "分镜提案数据不完整，请重新生成方案");
  }
  const { title, description, shots, sourceVersion } = parsed.data;
  const resolvedShots = JSON.stringify(await resolveForActor(actor, shots));

  return withTransaction(async (client) => {
    // Lock in a consistent order before checking for an existing linked storyboard.
    const turn = await client.query<{ id: string; storyboard_id: string | null }>(
      `SELECT id, storyboard_id FROM agent_solutions
        WHERE id = $1 OR message_id = (SELECT message_id FROM agent_solutions WHERE id = $1)
        ORDER BY id FOR UPDATE`,
      [solutionId]
    );
    const current = turn.rows.find((row) => row.id === solutionId);
    if (!current) throw new HttpError(404, "分镜方案不存在");
    if (current.storyboard_id) return current.storyboard_id;
    let storyboardId = turn.rows.find((row) => row.storyboard_id)?.storyboard_id;
    if (!storyboardId && input.sourceStoryboardId && sourceVersion) {
      const updated = await client.query<{ id: string }>(
        `UPDATE storyboards
            SET title=$2, description=$3, shots=$4::jsonb, source_format='ai',
                workflow_id=$5, version=version+1, updated_at=now()
          WHERE id=$1 AND owner_id=$6 AND version=$7 RETURNING id`,
        [input.sourceStoryboardId, title, description, resolvedShots, workflowId, actor.id, sourceVersion]
      );
      storyboardId = updated.rows[0]?.id;
    }
    if (!storyboardId) {
      // Older proposals have no source version. Never overwrite a more recent edit.
      const asCopy = input.sourceStoryboardId || sourceVersion;
      const newTitle = asCopy ? `${title.slice(0, 114)}（方案副本）` : title;
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO storyboards (title, description, shots, source_format, workflow_id, owner_id, created_by)
         VALUES ($1,$2,$3::jsonb,'ai',$4,$5,$5) RETURNING id`,
        [newTitle, description, resolvedShots, workflowId, actor.id]
      );
      storyboardId = inserted.rows[0].id;
    }
    await client.query("UPDATE agent_solutions SET storyboard_id = $2 WHERE id = $1", [solutionId, storyboardId]);
    return storyboardId;
  });
}

export { storyboardTotalDuration };
