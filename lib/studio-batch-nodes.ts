import type { StudioAsset, StudioNode } from "@/components/studio/types";
import { NODE_DEFAULT_CONFIG } from "./node-defaults";
import { getProviderModels } from "./provider-presets";
import {
  NODE_TYPES,
  modelSupportsImage,
  modelSupportsVideo,
  type ProviderModel,
  type ProviderPublic,
  type WorkflowNodeType
} from "./types";
import { NODE_DEFINITIONS } from "./workflow";

/**
 * Pure helpers for the studio "batch add nodes" dialog.
 *
 * Everything in this module is framework-free (no React / DOM): the dialog builds
 * selections, calls `buildBatchNodes`, and hands the resulting `StudioNode[]` to the
 * canvas parent, which owns history / selection.
 */

/** Smallest selectable count for an enabled node type. */
export const BATCH_MIN_COUNT = 1;
/** A single node type can contribute at most this many nodes to one batch. */
export const BATCH_MAX_PER_TYPE = 50;
/** A single batch creates at most this many nodes. */
export const BATCH_MAX_TOTAL = 200;
/** Labels are trimmed to this length (the workflow schema allows 120, leaving headroom). */
export const BATCH_MAX_LABEL_LENGTH = 80;
/** Same width the existing palette / addNode flow uses for single nodes. */
export const BATCH_NODE_WIDTH = 248;
/** Grid footprint used to tile a batch around the viewport-centre anchor. */
export const BATCH_GRID = { maxColumns: 4, cellWidth: 300, cellHeight: 240 } as const;

/**
 * A single enabled node type in the batch dialog.
 *
 * `promptText` is written to `config.text` for prompt nodes and to `config.prompt` for
 * video / imageGen nodes. `labelPrefix` is the editable "节点名称前缀".
 */
export type BatchNodeSelection = {
  type: WorkflowNodeType;
  count: number;
  labelPrefix?: string;
  promptText?: string;
  providerId?: string;
  model?: string;
  assetId?: string;
  cameraPreset?: string;
};

export type BuildBatchNodesOptions = {
  /** Flow coordinates for the centre of the new cluster (from `screenToFlowPosition`). */
  anchor: { x: number; y: number };
  providers: ProviderPublic[];
  assets: StudioAsset[];
  /** Override the timestamp used for generated ids (tests / deterministic replays). */
  now?: number;
  /**
   * Deterministic batch token for generated ids (tests). When omitted a random token is
   * mixed in so two batches created in the same millisecond never collide.
   */
  idPrefix?: string;
};

/**
 * Camera preset ids mirror the PRESETS table in `components/studio/camera-previs.tsx`.
 * Kept as plain data here so the dialog does not import the (Three.js) previs component.
 */
export const BATCH_CAMERA_PRESETS = [
  { id: "static", label: "固定机位" },
  { id: "dolly-in", label: "推镜 Dolly In" },
  { id: "dolly-out", label: "拉镜 Dolly Out" },
  { id: "truck-left", label: "左移 Truck Left" },
  { id: "truck-right", label: "右移 Truck Right" },
  { id: "pedestal-up", label: "升镜 Pedestal Up" },
  { id: "pedestal-down", label: "降镜 Pedestal Down" },
  { id: "pan-left", label: "左摇 Pan Left" },
  { id: "pan-right", label: "右摇 Pan Right" },
  { id: "tilt-up", label: "上仰 Tilt Up" },
  { id: "tilt-down", label: "下俯 Tilt Down" },
  { id: "orbit-left", label: "左环绕 Orbit Left" },
  { id: "orbit-right", label: "右环绕 Orbit Right" },
  { id: "handheld", label: "手持 Handheld" }
] as const;

/**
 * Vertical slot reserved for a node in the batch grid. Most nodes are ~190px tall;
 * edit / stitch carry a timeline preview (~320px) and camera embeds a 3D preview
 * (~370px), so they get extra room to avoid overlapping the row below.
 */
const BATCH_SLOT_HEIGHTS: Record<WorkflowNodeType, number> = {
  prompt: BATCH_GRID.cellHeight,
  imageInput: BATCH_GRID.cellHeight,
  imageGen: BATCH_GRID.cellHeight,
  videoInput: BATCH_GRID.cellHeight,
  audioInput: BATCH_GRID.cellHeight,
  video: BATCH_GRID.cellHeight,
  edit: 340,
  camera: 400,
  stitch: 340,
  extractFrame: BATCH_GRID.cellHeight,
  output: BATCH_GRID.cellHeight
};

const KNOWN_NODE_TYPES = new Set<string>(NODE_TYPES);

const INPUT_ASSET_KINDS: Partial<Record<WorkflowNodeType, "image" | "video" | "audio">> = {
  imageInput: "image",
  videoInput: "video",
  audioInput: "audio"
};

/** All node types offered by the batch dialog, read dynamically from `NODE_TYPES`. */
export function getBatchableNodeTypes(): WorkflowNodeType[] {
  return [...NODE_TYPES];
}

/** Initial selection used by the dialog: one node with the definition label as prefix. */
export function defaultBatchSelection(type: WorkflowNodeType): BatchNodeSelection {
  return { type, count: BATCH_MIN_COUNT, labelPrefix: NODE_DEFINITIONS[type].label };
}

/** Input node types can be pre-linked to a matching asset from the library. */
export function getBatchInputAssetKind(type: WorkflowNodeType): "image" | "video" | "audio" | null {
  return INPUT_ASSET_KINDS[type] ?? null;
}

/** Node types whose config carries a provider + model pair. */
export function isBatchProviderType(type: WorkflowNodeType): type is "video" | "imageGen" {
  return type === "video" || type === "imageGen";
}

/**
 * Provider models that make sense for a video / imageGen node, filtered by capability.
 * A provider without capability metadata yields an empty list; callers then fall back
 * to a free-text model id input.
 */
export function getBatchProviderModels(
  type: WorkflowNodeType,
  provider: ProviderPublic | null | undefined
): ProviderModel[] {
  if (!provider || !isBatchProviderType(type)) return [];
  const models = getProviderModels(provider.config);
  return type === "video"
    ? models.filter((model) => modelSupportsVideo(model.mode))
    : models.filter((model) => modelSupportsImage(model.mode));
}

/**
 * Default model for one provider, mirroring the Studio `addNode` priority:
 * `config.defaultModel` -> recommended model -> first model. When the catalog exposes
 * capability metadata we restrict the choice to models that fit the node type; when
 * no compatible model is known (empty / all-unknown catalog) we fall back to the
 * provider's configured default and first/recommended model, exactly like addNode.
 */
export function getBatchDefaultModel(type: WorkflowNodeType, provider: ProviderPublic | null | undefined): string {
  if (!provider || !isBatchProviderType(type)) return "";
  const models = getProviderModels(provider.config);
  const configured = typeof provider.config?.defaultModel === "string" ? provider.config.defaultModel.trim() : "";
  if (models.length === 0) return configured;

  const compatible = getBatchProviderModels(type, provider);
  const capabilityUnknown = models.every((model) => !model.mode || model.mode === "unknown");
  const catalog = compatible.length ? compatible : capabilityUnknown ? models : [];
  if (catalog.length === 0) return "";
  if (configured && catalog.some((model) => model.id === configured)) return configured;
  return catalog.find((model) => model.recommended)?.id || catalog[0]?.id || "";
}

/**
 * Auto-selection used when the dialog enables a video / imageGen type (and as a preview
 * of what the helper will resolve when `providerId` / `model` are omitted):
 * `providers.find(isDefault) || providers[0]`, then its default model.
 * With no providers configured both values stay empty.
 */
export function getBatchProviderDefaults(
  type: WorkflowNodeType,
  providers: ProviderPublic[]
): { providerId: string; model: string } {
  if (!isBatchProviderType(type) || !Array.isArray(providers) || providers.length === 0) {
    return { providerId: "", model: "" };
  }
  const preferred = providers.find((provider) => provider.isDefault) || providers[0];
  if (!preferred) return { providerId: "", model: "" };
  return { providerId: preferred.id, model: getBatchDefaultModel(type, preferred) };
}

function trimmedOrUndefined(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Normalise raw selections into a safe, build-ready list (new objects, input untouched).
 *
 * Rules:
 * - unknown node types and non-finite / non-positive counts are dropped (count <= 0 is ignored);
 * - fractional counts are floored; per-type counts are clamped to `[1, 50]`;
 * - the running total is capped at 200 in selection order: a trailing entry can be reduced
 *   and later entries are dropped (this function truncates, it never throws);
 * - empty optional strings are removed and label / provider / model / asset / preset ids
 *   are trimmed; prompt text keeps its original whitespace when it is not blank;
 * - duplicate entries of the same type are preserved so callers may add the same type
 *   with different content (the dialog itself only produces one entry per type).
 */
export function sanitizeBatchSelections(
  selections: readonly BatchNodeSelection[] | null | undefined
): BatchNodeSelection[] {
  if (!Array.isArray(selections)) return [];
  const result: BatchNodeSelection[] = [];
  let remaining = BATCH_MAX_TOTAL;

  for (const raw of selections) {
    if (!raw || typeof raw !== "object") continue;
    const type = raw.type;
    if (typeof type !== "string" || !KNOWN_NODE_TYPES.has(type)) continue;
    const numericCount = typeof raw.count === "number" ? raw.count : Number(raw.count);
    if (!Number.isFinite(numericCount)) continue;
    const floored = Math.floor(numericCount);
    if (floored < BATCH_MIN_COUNT) continue;
    if (remaining <= 0) break;

    const count = Math.min(floored, BATCH_MAX_PER_TYPE, remaining);
    remaining -= count;

    const item: BatchNodeSelection = { type: type as WorkflowNodeType, count };
    const labelPrefix = trimmedOrUndefined(raw.labelPrefix);
    if (labelPrefix) item.labelPrefix = labelPrefix;
    if (typeof raw.promptText === "string" && raw.promptText.trim()) item.promptText = raw.promptText;
    const providerId = trimmedOrUndefined(raw.providerId);
    if (providerId) item.providerId = providerId;
    const model = trimmedOrUndefined(raw.model);
    if (model) item.model = model;
    const assetId = trimmedOrUndefined(raw.assetId);
    if (assetId) item.assetId = assetId;
    const cameraPreset = trimmedOrUndefined(raw.cameraPreset);
    if (cameraPreset) item.cameraPreset = cameraPreset;

    result.push(item);
  }

  return result;
}

function snapToGrid(value: number): number {
  const rounded = Math.round(value / 10) * 10;
  return rounded === 0 ? 0 : rounded;
}

type BatchSlot = { type: WorkflowNodeType; selection: BatchNodeSelection; index: number };

/**
 * Tiles the slots into a grid centred on `anchor`:
 * - `cols = min(4, max(1, ceil(sqrt(total))))` (10 prompts -> 4 columns x 3 rows);
 * - columns are 300px apart; rows use the tallest node in that row (240px for most
 *   types, 340px for edit / stitch, 400px for camera) so tall nodes never overlap;
 * - the column lattice and the row-top lattice are centred on the anchor, mirroring
 *   `startX = anchor.x - ((cols-1)*cellW)/2` and `startY = anchor.y - ((rows-1)*cellH)/2`
 *   for uniform rows;
 * - short rows stay left-aligned; nodes are vertically centred inside their row;
 * - every coordinate is rounded to the nearest multiple of 10 (`snapToGrid` on the canvas);
 * - a single node lands exactly on the (rounded) anchor.
 */
function layoutBatchSlots(slots: BatchSlot[], anchor: { x: number; y: number }): Array<{ x: number; y: number }> {
  if (!slots.length) return [];
  const anchorX = Number.isFinite(anchor?.x) ? Number(anchor?.x) : 0;
  const anchorY = Number.isFinite(anchor?.y) ? Number(anchor?.y) : 0;
  const family = BATCH_GRID;
  const columns = Math.min(family.maxColumns, Math.max(1, Math.ceil(Math.sqrt(slots.length))));
  const rowCount = Math.ceil(slots.length / columns);

  const rowHeights: number[] = [];
  for (let row = 0; row < rowCount; row += 1) {
    let height: number = family.cellHeight;
    for (let column = 0; column < columns; column += 1) {
      const slot = slots[row * columns + column];
      if (slot) height = Math.max(height, BATCH_SLOT_HEIGHTS[slot.type]);
    }
    rowHeights.push(height);
  }

  const rowTops: number[] = [];
  let cursorY = 0;
  for (const height of rowHeights) {
    rowTops.push(cursorY);
    cursorY += height;
  }
  const averageRowTop = rowTops.reduce((sum, top) => sum + top, 0) / rowCount;
  const yShift = anchorY - averageRowTop;
  const startX = anchorX - ((columns - 1) * family.cellWidth) / 2;

  return slots.map((slot, index) => {
    const row = Math.floor(index / columns);
    const column = index % columns;
    const slotHeight = BATCH_SLOT_HEIGHTS[slot.type];
    const rowHeight = rowHeights[row] ?? slotHeight;
    const x = startX + column * family.cellWidth;
    const y = (rowTops[row] ?? 0) + yShift + (rowHeight - slotHeight) / 2;
    return { x: snapToGrid(x), y: snapToGrid(y) };
  });
}

function truncateLabel(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  let clipped = value.slice(0, maxLength);
  // Never cut a surrogate pair in half (labels are capped in UTF-16 code units).
  if (/[\uD800-\uDBFF]$/.test(clipped)) clipped = clipped.slice(0, -1);
  return clipped;
}

function buildBatchLabel(selection: BatchNodeSelection, index: number): string {
  const definition = NODE_DEFINITIONS[selection.type];
  const prefix = typeof selection.labelPrefix === "string" ? selection.labelPrefix.trim() : "";
  const base = prefix || definition.label;
  const suffix = selection.count > 1 ? ` ${index + 1}` : "";
  const maxBaseLength = Math.max(1, BATCH_MAX_LABEL_LENGTH - suffix.length);
  const clippedBase = truncateLabel(base, maxBaseLength).trimEnd() || truncateLabel(definition.label, maxBaseLength);
  return `${clippedBase}${suffix}`;
}

function buildBatchNodeConfig(
  selection: BatchNodeSelection,
  index: number,
  providers: ProviderPublic[],
  assets: StudioAsset[]
): Record<string, unknown> {
  const type = selection.type;
  // structuredClone guarantees nested defaults (extra / endpointOverride / clips / keyframes)
  // are owned by this node and never shared across nodes or with NODE_DEFAULT_CONFIG.
  const config = structuredClone(NODE_DEFAULT_CONFIG[type]) as Record<string, unknown>;
  const prefix = typeof selection.labelPrefix === "string" ? selection.labelPrefix.trim() : "";
  const promptText = typeof selection.promptText === "string" && selection.promptText.trim() ? selection.promptText : "";

  if (promptText) {
    if (type === "prompt") config.text = promptText;
    else if (type === "video" || type === "imageGen") config.prompt = promptText;
  }

  if (isBatchProviderType(type)) {
    const requestedProviderId = trimmedOrUndefined(selection.providerId) ?? "";
    const requestedModel = trimmedOrUndefined(selection.model) ?? "";
    const preferred = providers.find((provider) => provider.isDefault) || providers[0];
    if (requestedProviderId) {
      // Explicit provider always wins; fall back to that provider's default model.
      const provider = providers.find((item) => item.id === requestedProviderId);
      config.providerId = requestedProviderId;
      config.model = requestedModel || (provider ? getBatchDefaultModel(type, provider) : "");
    } else if (preferred) {
      // Studio addNode behaviour: default provider, model can still be overridden explicitly.
      config.providerId = preferred.id;
      config.model = requestedModel || getBatchDefaultModel(type, preferred);
    } else if (requestedModel) {
      config.model = requestedModel;
    }
    // No providers: keep the empty providerId / model defaults from NODE_DEFAULT_CONFIG.
  }

  if (getBatchInputAssetKind(type)) {
    const assetId = trimmedOrUndefined(selection.assetId);
    if (assetId) {
      const asset = assets.find((item) => item.id === assetId);
      // Only link an asset whose kind matches the input node; otherwise silently ignore.
      if (asset && asset.kind === getBatchInputAssetKind(type)) {
        config.assetId = assetId;
        config.url = "";
      }
    }
  }

  if (type === "camera") {
    const preset = trimmedOrUndefined(selection.cameraPreset);
    if (preset) {
      config.preset = preset;
      // Preset-driven camera preview: never leave keyframes that would shadow the preset.
      config.keyframes = [];
    }
  }

  if (type === "output") {
    // Default prefix ("输出") keeps the original default filename ("final"); a custom
    // prefix becomes the output filename base: `${prefix}-${i+1}`.
    if (prefix && prefix !== NODE_DEFINITIONS.output.label) {
      config.filename = `${prefix}-${index + 1}`;
    }
  }

  return config;
}

function randomToken(): string {
  try {
    const uuid = globalThis.crypto?.randomUUID?.();
    if (uuid) return uuid.replace(/-/g, "").slice(0, 10);
  } catch {
    // Some embedded webviews block the Web Crypto API; fall through to Math.random.
  }
  return Math.random().toString(36).slice(2, 12).padEnd(10, "0");
}

function buildBatchToken(now: number, idPrefix?: string): string {
  if (typeof idPrefix === "string") {
    const custom = idPrefix
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40);
    // A caller-supplied prefix is deterministic and expected to be unique per batch
    // (tests / replays); the default path mixes in randomness instead.
    if (custom) return custom;
  }
  const timestamp = Number.isFinite(now) ? Math.max(0, Math.floor(now)) : Date.now();
  return `${timestamp.toString(36)}-${randomToken()}`;
}

/**
 * Build ready-to-add `StudioNode[]` for the given selections.
 *
 * Limits are enforced by `sanitizeBatchSelections` (never throws): counts <= 0 and invalid
 * types are ignored, per-type counts are clamped to 50, and the batch is truncated in
 * order to 200 nodes. Invalid provider / asset / preset references are ignored gracefully.
 *
 * - ids: `${type}-${token}-${seq}`; `seq` makes ids unique inside the batch and the random
 *   token (timestamp + random, or `idPrefix` for deterministic tests) keeps batches apart;
 * - config: a deep clone of `NODE_DEFAULT_CONFIG[type]` plus the selection overrides;
 * - labels: prefix (or definition label) + ` ${i+1}` when the type contributes > 1 node;
 *   capped at 80 characters while keeping the numeric suffix;
 * - layout: grid centred on `anchor`, positions snapped to multiples of 10;
 * - node shape: `{ id, type, position, style: { width: 248 }, data: { label, config, nodeType, runStatus: "idle" } }`
 *   (no `selected` flag: the parent decides selection).
 */
export function buildBatchNodes(
  selections: readonly BatchNodeSelection[] | null | undefined,
  options: BuildBatchNodesOptions
): StudioNode[] {
  const normalized = sanitizeBatchSelections(selections);
  if (!normalized.length) return [];

  const providerList = Array.isArray(options?.providers) ? options.providers : [];
  const assetList = Array.isArray(options?.assets) ? options.assets : [];
  const anchor = options?.anchor ?? { x: 0, y: 0 };
  const now = Number.isFinite(options?.now) ? Number(options.now) : Date.now();
  const token = buildBatchToken(now, options?.idPrefix);

  const slots: BatchSlot[] = [];
  for (const selection of normalized) {
    for (let index = 0; index < selection.count; index += 1) {
      slots.push({ type: selection.type, selection, index });
    }
  }
  const positions = layoutBatchSlots(slots, anchor);

  return slots.map((slot, seq): StudioNode => ({
    id: `${slot.type}-${token}-${seq}`,
    type: slot.type,
    position: positions[seq] ?? { x: 0, y: 0 },
    style: { width: BATCH_NODE_WIDTH },
    data: {
      label: buildBatchLabel(slot.selection, slot.index),
      config: buildBatchNodeConfig(slot.selection, slot.index, providerList, assetList),
      nodeType: slot.type,
      runStatus: "idle"
    }
  }));
}
