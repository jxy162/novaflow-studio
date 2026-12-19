import { GraphSchema } from "./workflow";
import type { WorkflowGraph } from "./types";

export const WORKFLOW_SHARE_FORMAT = "novaflow.workflow" as const;
export const WORKFLOW_SHARE_FORMAT_VERSION = 1 as const;
export const WORKFLOW_SHARE_GENERATOR = "NovaFlow Studio" as const;
export const WORKFLOW_SHARE_FILE_EXTENSION = ".novaflow.json" as const;

/** Maximum accepted workflow JSON document size in the browser (8 MiB). */
export const MAX_WORKFLOW_SHARE_FILE_BYTES = 8 * 1024 * 1024;

/**
 * Maximum raw request body accepted by POST /api/workflows/import. It is a
 * little larger than the file limit so wrapping the JSON in a string payload
 * plus metadata does not reject a valid file at the boundary.
 */
export const MAX_WORKFLOW_IMPORT_REQUEST_BYTES = 12 * 1024 * 1024;

const MAX_IMPORT_NODES = 2000;
const MAX_IMPORT_EDGES = 5000;
const MAX_NAME_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 500;
const MAX_REFERENCED_ASSETS = 5000;
const MAX_ASSET_MANIFEST_ENTRIES = 2000;
const MAX_REPORTED_ERRORS = 40;

export type WorkflowShareAssetInput = {
  id: string;
  name: string;
  kind: string;
  mimeType: string;
  width?: number | string | null;
  height?: number | string | null;
  durationSeconds?: number | string | null;
  sizeBytes?: number | string | null;
};

export type WorkflowShareAsset = {
  id: string;
  name: string;
  kind: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  sizeBytes: number | null;
};

export type WorkflowShareExport = {
  format: typeof WORKFLOW_SHARE_FORMAT;
  formatVersion: typeof WORKFLOW_SHARE_FORMAT_VERSION;
  exportedAt: string;
  generator: typeof WORKFLOW_SHARE_GENERATOR;
  workflow: {
    name: string;
    description: string;
    version: number;
    graph: WorkflowGraph;
  };
  referencedAssetIds: string[];
  assets: WorkflowShareAsset[];
};

export type WorkflowSharePreview = {
  name: string;
  description: string;
  nodeCount: number;
  edgeCount: number;
  version: number;
  exportedAt?: string;
  assetReferences: string[];
  assetManifest: Array<{ id: string; name: string; kind: string }>;
  legacy: boolean;
  warnings: string[];
};

export type WorkflowShareNormalized = {
  name: string;
  description: string;
  graph: WorkflowGraph;
};

export type WorkflowShareParseResult =
  | { ok: true; preview: WorkflowSharePreview; normalized: WorkflowShareNormalized }
  | { ok: false; errors: string[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isAssetReferenceKey(key: string) {
  return key === "assetId" || key.endsWith("AssetId");
}

/**
 * Recursively collects non-empty string values stored under `assetId` or any
 * `*AssetId` key (for example `musicAssetId`). Ordinary strings, URL fields and
 * arrays under other keys (such as `assetIds`) are intentionally ignored.
 *
 * The whole graph is walked rather than only `data.config`, so references kept
 * in `data.extraPorts` or other nested/extra node payloads are covered too.
 * Returned ids are trimmed, de-duplicated and sorted for deterministic output.
 */
export function collectReferencedAssetIds(graph: unknown): string[] {
  const ids = new Set<string>();
  if (!graph || typeof graph !== "object") return [];

  const seen = new WeakSet<object>();
  const stack: unknown[] = [graph];
  while (stack.length) {
    const value = stack.pop();
    if (!value || typeof value !== "object") continue;
    if (seen.has(value)) continue;
    seen.add(value);

    if (Array.isArray(value)) {
      for (const item of value) stack.push(item);
      continue;
    }

    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (isAssetReferenceKey(key) && typeof child === "string") {
        const id = child.trim();
        if (id) ids.add(id);
      } else if (child && typeof child === "object") {
        stack.push(child);
      }
    }
  }

  return Array.from(ids).sort((a, b) => a.localeCompare(b));
}

function finiteNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeVersion(value: number | undefined) {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 1;
}

/**
 * Builds the canonical, portable workflow share document.
 *
 * Only metadata for assets referenced by the graph is embedded; document URLs,
 * storage paths, inline media and base64 payloads are never included.
 */
export function createWorkflowExport(input: {
  name: string;
  description?: string;
  graph: unknown;
  version?: number;
  assets?: WorkflowShareAssetInput[];
  exportedAt?: string;
}): WorkflowShareExport {
  const graph = GraphSchema.parse(input.graph) as WorkflowGraph;
  const referencedAssetIds = collectReferencedAssetIds(graph);
  const referenced = new Set(referencedAssetIds);
  const assetsById = new Map<string, WorkflowShareAssetInput>();
  for (const asset of input.assets ?? []) {
    if (!asset || typeof asset !== "object" || typeof asset.id !== "string") continue;
    if (!assetsById.has(asset.id)) assetsById.set(asset.id, asset);
  }

  const assets: WorkflowShareAsset[] = [];
  for (const id of referencedAssetIds) {
    const asset = assetsById.get(id);
    if (!asset || !referenced.has(id)) continue;
    assets.push({
      id,
      name: typeof asset.name === "string" ? asset.name : id,
      kind: typeof asset.kind === "string" ? asset.kind : "other",
      mimeType: typeof asset.mimeType === "string" ? asset.mimeType : "",
      width: finiteNumberOrNull(asset.width),
      height: finiteNumberOrNull(asset.height),
      durationSeconds: finiteNumberOrNull(asset.durationSeconds),
      sizeBytes: finiteNumberOrNull(asset.sizeBytes)
    });
  }

  return {
    format: WORKFLOW_SHARE_FORMAT,
    formatVersion: WORKFLOW_SHARE_FORMAT_VERSION,
    exportedAt: input.exportedAt ?? new Date().toISOString(),
    generator: WORKFLOW_SHARE_GENERATOR,
    workflow: {
      name: input.name,
      description: input.description ?? "",
      version: normalizeVersion(input.version),
      graph
    },
    referencedAssetIds,
    assets
  };
}

/**
 * Produces a download-safe file name that keeps CJK/letters/digits and limits
 * the basename to 80 code points. Path separators, Windows-reserved characters
 * and device names are neutralized, then `.novaflow.json` is appended.
 */
export function workflowShareFileName(name: string): string {
  let base =
    (typeof name === "string" ? name : "")
      .normalize("NFKC")
      .replace(/[^\p{L}\p{N}._-]+/gu, "-")
      .replace(/-{2,}/g, "-")
      .replace(/^[-._]+|[-._]+$/g, "")
      .slice(0, 80)
      .replace(/[-._]+$/g, "") || "workflow";

  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(base)) {
    base = `workflow-${base}`.slice(0, 80).replace(/[-._]+$/g, "") || "workflow";
  }

  return `${base}${WORKFLOW_SHARE_FILE_EXTENSION}`;
}

export function serializeWorkflowShareFile(payload: WorkflowShareExport): string {
  return `${JSON.stringify(payload, null, 2)}\n`;
}

function typeLabel(value: unknown): string {
  if (typeof value === "string") {
    const labels: Record<string, string> = {
      string: "字符串",
      number: "数字",
      integer: "整数",
      int: "整数",
      boolean: "布尔值",
      array: "数组",
      object: "对象",
      null: "null",
      undefined: "未提供",
      bigint: "大整数"
    };
    return labels[value] ?? value;
  }
  if (Array.isArray(value)) return value.map(typeLabel).join(" / ");
  return "有效值";
}

function translateGraphCustomMessage(message: string): string {
  let match = /^Duplicate node id: (.+)$/.exec(message);
  if (match) return `节点 ID 重复：「${match[1]}」`;

  match = /^Duplicate (input|output) port id "(.+)" for (.+)$/.exec(message);
  if (match) {
    return `${match[1] === "input" ? "输入" : "输出"}端口 ID 重复：「${match[2]}」（节点类型 ${match[3]}）`;
  }

  match = /^Edge references a missing node: (.+)$/.exec(message);
  if (match) return `连线「${match[1]}」引用了不存在的节点`;

  match = /^Self-loop edges are not allowed: (.+)$/.exec(message);
  if (match) return `连线「${match[1]}」不能连接节点自身`;

  match = /^Unknown input "(.+)" for (.+)$/.exec(message);
  if (match) return `连线目标端口不存在：${match[2]} 没有输入端口「${match[1]}」`;

  match = /^Unknown output "(.+)" for (.+)$/.exec(message);
  if (match) return `连线源端口不存在：${match[2]} 没有输出端口「${match[1]}」`;

  if (message === "Workflow graph contains a cycle") return "工作流连线形成循环，必须是有向无环图";
  return message;
}

type GraphIssueLike = {
  path: PropertyKey[];
  code: string;
  message: string;
  expected?: unknown;
  received?: unknown;
  maximum?: unknown;
  minimum?: unknown;
  origin?: unknown;
  values?: unknown;
};

function formatGraphIssue(issue: GraphIssueLike): string {
  const path = issue.path.length ? issue.path.map(String).join(".") : "graph";
  if (issue.code === "invalid_type") {
    return `${path}：字段类型错误，应为${typeLabel(issue.expected)}，实际为${typeLabel(issue.received)}`;
  }
  if (issue.code === "too_big") {
    const maximum = Number(issue.maximum);
    const unit = issue.origin === "string" ? "个字符" : "项";
    return `${path}：数量超过上限（最多 ${Number.isFinite(maximum) ? maximum : "?"} ${unit}）`;
  }
  if (issue.code === "too_small") {
    const minimum = Number(issue.minimum);
    if (minimum === 1 && issue.origin === "string") return `${path}：不能为空`;
    return `${path}：数量低于下限（至少 ${Number.isFinite(minimum) ? minimum : "?"} 项）`;
  }
  if (issue.code === "invalid_value") {
    return `${path}：取值不在允许范围内`;
  }
  if (issue.code === "custom") {
    return `${path}：${translateGraphCustomMessage(issue.message)}`;
  }
  return `${path}：${issue.message}`;
}

function normalizeErrors(errors: string[]) {
  const unique = Array.from(new Set(errors));
  if (unique.length <= MAX_REPORTED_ERRORS) return unique;
  return [
    ...unique.slice(0, MAX_REPORTED_ERRORS),
    `错误过多，仅显示前 ${MAX_REPORTED_ERRORS} 条（共 ${unique.length} 条）。`
  ];
}

function describeValue(value: unknown) {
  if (typeof value === "string") return value.length > 40 ? `"${value.slice(0, 40)}…"` : `"${value}"`;
  if (value === null) return "null";
  if (Array.isArray(value)) return "数组";
  return typeof value;
}

/**
 * Validates and normalizes an untrusted workflow share document (both the new
 * `novaflow.workflow` envelope and the legacy Studio `{ name, version, graph }`
 * export). Never throws; validation failures are returned as Chinese messages.
 */
export function parseWorkflowShareFile(input: unknown): WorkflowShareParseResult {
  const errors: string[] = [];
  try {
    if (!isRecord(input)) {
      return {
        ok: false,
        errors: ["导入内容必须是一个 JSON 对象（不能是数组、纯文本或空值）。"]
      };
    }
    if (Object.keys(input).length === 0) {
      return { ok: false, errors: ["导入内容为空对象，缺少工作流数据。"] };
    }

    const source = input;
    const hasFormat = Object.prototype.hasOwnProperty.call(source, "format");
    let legacy = false;
    let workflowRaw: Record<string, unknown> | null = null;
    let exportedAtRaw: unknown;

    if (!hasFormat) {
      if (Object.prototype.hasOwnProperty.call(source, "workflow")) {
        return {
          ok: false,
          errors: [
            `缺少 format 字段，无法识别为 NovaFlow 分享文件（期望 format 为 "${WORKFLOW_SHARE_FORMAT}"）。`
          ]
        };
      }
      if (Object.prototype.hasOwnProperty.call(source, "graph")) {
        legacy = true;
        workflowRaw = source;
        exportedAtRaw = source.exportedAt;
      } else {
        return {
          ok: false,
          errors: [
            "缺少 format 字段，无法识别为 NovaFlow 分享文件；也不像旧版 Studio 导出（缺少 graph）。"
          ]
        };
      }
    } else {
      const envelopeErrors: string[] = [];
      if (source.format !== WORKFLOW_SHARE_FORMAT) {
        envelopeErrors.push(
          `不支持的文件格式：${describeValue(source.format)}（期望 "${WORKFLOW_SHARE_FORMAT}"）。`
        );
      }
      const formatVersion = source.formatVersion;
      if (formatVersion === undefined) {
        envelopeErrors.push(
          `缺少 formatVersion 字段（当前仅支持版本 ${WORKFLOW_SHARE_FORMAT_VERSION}）。`
        );
      } else if (typeof formatVersion !== "number" || !Number.isInteger(formatVersion)) {
        envelopeErrors.push(
          `formatVersion 无效：必须为整数 ${WORKFLOW_SHARE_FORMAT_VERSION}（当前仅支持版本 ${WORKFLOW_SHARE_FORMAT_VERSION}）。`
        );
      } else if (formatVersion !== WORKFLOW_SHARE_FORMAT_VERSION) {
        envelopeErrors.push(
          `不支持的工作流分享格式版本：${formatVersion}（当前仅支持版本 ${WORKFLOW_SHARE_FORMAT_VERSION}，请升级应用后再导入）。`
        );
      }
      if (envelopeErrors.length) return { ok: false, errors: envelopeErrors };

      if (!isRecord(source.workflow)) {
        return { ok: false, errors: ["缺少有效的 workflow 对象，无法读取工作流内容。"] };
      }
      workflowRaw = source.workflow;
      exportedAtRaw = source.exportedAt;
    }

    const rawName = workflowRaw.name;
    let name = "";
    if (typeof rawName !== "string") {
      errors.push("name：缺少工作流名称（必填，最多 100 个字符）。");
    } else {
      name = rawName.trim();
      if (!name) {
        errors.push("name：工作流名称不能为空。");
      } else if (name.length > MAX_NAME_LENGTH) {
        errors.push(
          `name：工作流名称不能超过 ${MAX_NAME_LENGTH} 个字符（当前 ${name.length} 个字符）。`
        );
      }
    }

    const rawDescription = workflowRaw.description;
    let description = "";
    if (rawDescription === undefined || rawDescription === null) {
      description = "";
    } else if (typeof rawDescription !== "string") {
      errors.push("description：工作流描述必须为字符串。");
    } else {
      description = rawDescription.trim();
      if (description.length > MAX_DESCRIPTION_LENGTH) {
        errors.push(
          `description：工作流描述不能超过 ${MAX_DESCRIPTION_LENGTH} 个字符（当前 ${description.length} 个字符）。`
        );
      }
    }

    const rawVersion = workflowRaw.version;
    let version = 1;
    if (rawVersion !== undefined) {
      if (typeof rawVersion !== "number" || !Number.isInteger(rawVersion) || rawVersion <= 0) {
        errors.push("version：工作流版本必须为正整数。");
      } else {
        version = rawVersion;
      }
    }

    let exportedAt: string | undefined;
    if (exportedAtRaw !== undefined && exportedAtRaw !== null) {
      if (
        typeof exportedAtRaw !== "string" ||
        !exportedAtRaw.trim() ||
        Number.isNaN(Date.parse(exportedAtRaw))
      ) {
        errors.push("exportedAt：导出时间必须为有效的 ISO 时间字符串。");
      } else {
        exportedAt = exportedAtRaw;
      }
    }

    const rawGraph = workflowRaw.graph;
    let graph: WorkflowGraph | null = null;
    if (!isRecord(rawGraph)) {
      errors.push("graph：缺少工作流图结构（需包含 nodes 和 edges）。");
    } else {
      const nodeCount = Array.isArray(rawGraph.nodes) ? rawGraph.nodes.length : 0;
      const edgeCount = Array.isArray(rawGraph.edges) ? rawGraph.edges.length : 0;
      let extremeGraph = false;
      if (nodeCount > MAX_IMPORT_NODES) {
        errors.push(`graph.nodes：节点数量 ${nodeCount} 超过上限 ${MAX_IMPORT_NODES}。`);
        extremeGraph = true;
      }
      if (edgeCount > MAX_IMPORT_EDGES) {
        errors.push(`graph.edges：连线数量 ${edgeCount} 超过上限 ${MAX_IMPORT_EDGES}。`);
        extremeGraph = true;
      }

      if (!extremeGraph) {
        const parsedGraph = GraphSchema.safeParse(rawGraph);
        if (parsedGraph.success) {
          graph = parsedGraph.data as WorkflowGraph;
        } else {
          for (const issue of parsedGraph.error.issues as GraphIssueLike[]) {
            errors.push(formatGraphIssue(issue));
          }
        }
      }
    }

    const warnings: string[] = [];
    let assetReferences: string[] = [];
    let assetManifest: Array<{ id: string; name: string; kind: string }> = [];

    if (legacy) {
      warnings.push("检测到旧版 Studio 导出格式（无 format 字段），已按兼容模式解析。");
    }

    if (graph) {
      assetReferences = collectReferencedAssetIds(graph);

      // Asset fields live on the envelope in the new format and at the top level
      // of the legacy document (`workflowRaw === source`), so `source` covers both.
      if (legacy && assetReferences.length > 0 && source.referencedAssetIds === undefined) {
        warnings.push("旧版导出不包含素材清单，导入后请检查引用的素材并按需重新选择。");
      }

      const rawReferencedIds = source.referencedAssetIds;
      if (rawReferencedIds !== undefined) {
        if (!Array.isArray(rawReferencedIds)) {
          errors.push("referencedAssetIds：素材引用列表必须为字符串数组。");
        } else if (rawReferencedIds.length > MAX_REFERENCED_ASSETS) {
          errors.push(
            `referencedAssetIds：素材引用数量 ${rawReferencedIds.length} 超过上限 ${MAX_REFERENCED_ASSETS}。`
          );
        } else {
          const declared = new Set<string>();
          let invalidCount = 0;
          for (const item of rawReferencedIds) {
            if (typeof item !== "string" || !item.trim()) {
              invalidCount += 1;
              continue;
            }
            declared.add(item.trim());
          }
          if (invalidCount > 0) {
            errors.push(
              `referencedAssetIds：包含 ${invalidCount} 项无效引用（必须为非空字符串）。`
            );
          }
          if (!errors.length) {
            const collected = new Set(assetReferences);
            const same =
              declared.size === collected.size &&
              Array.from(collected).every((assetId) => declared.has(assetId));
            if (!same) {
              warnings.push(
                "文件中的 referencedAssetIds 与节点实际引用的素材不一致，已以工作流节点配置为准。"
              );
            }
          }
        }
      }

      const rawAssets = source.assets;
      if (rawAssets !== undefined) {
        if (!Array.isArray(rawAssets)) {
          errors.push("assets：素材清单必须为数组。");
        } else if (rawAssets.length > MAX_ASSET_MANIFEST_ENTRIES) {
          errors.push(
            `assets：素材清单数量 ${rawAssets.length} 超过上限 ${MAX_ASSET_MANIFEST_ENTRIES}。`
          );
        } else {
          const referenced = new Set(assetReferences);
          const manifestById = new Map<string, { id: string; name: string; kind: string }>();
          let invalidEntries = 0;
          for (const entry of rawAssets) {
            if (!isRecord(entry) || typeof entry.id !== "string" || !entry.id.trim()) {
              invalidEntries += 1;
              continue;
            }
            const id = entry.id.trim();
            if (!referenced.has(id) || manifestById.has(id)) continue;
            manifestById.set(id, {
              id,
              name: typeof entry.name === "string" && entry.name.trim() ? entry.name : id,
              kind: typeof entry.kind === "string" && entry.kind.trim() ? entry.kind : "other"
            });
          }
          if (invalidEntries > 0) {
            warnings.push(
              `素材清单中有 ${invalidEntries} 项缺少有效 id，已忽略；其余素材仍可正常导入。`
            );
          }
          assetManifest = assetReferences.flatMap((id) => {
            const item = manifestById.get(id);
            return item ? [item] : [];
          });
        }
      }
    }

    if (errors.length) return { ok: false, errors: normalizeErrors(errors) };
    if (!graph) {
      return { ok: false, errors: ["graph：无法读取有效的工作流图结构。"] };
    }

    return {
      ok: true,
      preview: {
        name,
        description,
        nodeCount: graph.nodes.length,
        edgeCount: graph.edges.length,
        version,
        ...(exportedAt ? { exportedAt } : {}),
        assetReferences,
        assetManifest,
        legacy,
        warnings
      },
      normalized: { name, description, graph }
    };
  } catch (error) {
    return {
      ok: false,
      errors: [
        `解析工作流文件时发生意外错误：${error instanceof Error ? error.message : "未知错误"}`
      ]
    };
  }
}

/**
 * Parses raw workflow share JSON text. BOMs and surrounding whitespace are
 * tolerated; malformed JSON never throws and is reported as a readable error.
 */
export function parseWorkflowShareJson(text: string): WorkflowShareParseResult {
  try {
    if (typeof text !== "string") {
      return { ok: false, errors: ["导入内容必须为 JSON 文本。"] };
    }
    const cleaned = text.replace(/^\uFEFF/, "").trim();
    if (!cleaned) {
      return {
        ok: false,
        errors: ["导入内容为空，请选择工作流 JSON 文件或粘贴分享内容。"]
      };
    }
    let value: unknown;
    try {
      value = JSON.parse(cleaned);
    } catch {
      return {
        ok: false,
        errors: [
          "JSON 解析失败：内容不是有效的 JSON，请检查括号、引号和逗号是否完整，或重新导出文件。"
        ]
      };
    }
    return parseWorkflowShareFile(value);
  } catch {
    return { ok: false, errors: ["JSON 解析失败：无法读取导入内容。"] };
  }
}
