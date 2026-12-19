import { describe, expect, it } from "vitest";
import type { StudioAsset } from "@/components/studio/types";
import { NODE_DEFAULT_CONFIG } from "@/lib/node-defaults";
import {
  BATCH_CAMERA_PRESETS,
  BATCH_GRID,
  BATCH_MAX_LABEL_LENGTH,
  BATCH_MAX_PER_TYPE,
  BATCH_MAX_TOTAL,
  BATCH_MIN_COUNT,
  BATCH_NODE_WIDTH,
  buildBatchNodes,
  defaultBatchSelection,
  getBatchableNodeTypes,
  getBatchDefaultModel,
  getBatchInputAssetKind,
  getBatchProviderDefaults,
  getBatchProviderModels,
  isBatchProviderType,
  sanitizeBatchSelections,
  type BatchNodeSelection
} from "@/lib/studio-batch-nodes";
import {
  NODE_TYPES,
  type ProviderModelMode,
  type ProviderPublic,
  type WorkflowNodeType
} from "@/lib/types";
import { NODE_DEFINITIONS } from "@/lib/workflow";

const ANCHOR = { x: 1000, y: 800 };

function makeProvider(id: string, overrides: Partial<ProviderPublic> = {}): ProviderPublic {
  return {
    id,
    name: id,
    kind: "custom",
    baseUrl: null,
    config: {},
    hasSecret: true,
    isDefault: false,
    notes: "",
    category: "custom",
    sortIndex: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides
  };
}

function model(id: string, mode: ProviderModelMode, recommended = false) {
  return { id, name: id, mode, recommended };
}

function makeAsset(id: string, kind: string): StudioAsset {
  return {
    id,
    kind,
    name: `${id}.${kind}`,
    url: `/api/assets/${id}/file`,
    thumbnailUrl: null,
    mimeType: "application/octet-stream",
    width: null,
    height: null,
    durationSeconds: null
  };
}

const defaultProviders: ProviderPublic[] = [
  makeProvider("p-first", {
    config: {
      models: [model("first-video", "text-to-video"), model("first-image", "text-to-image")]
    }
  }),
  makeProvider("p-default", {
    isDefault: true,
    config: {
      defaultModel: "vid-default",
      models: [
        model("vid-rec", "text-to-video", true),
        model("vid-default", "image-to-video"),
        model("img-rec", "text-to-image", true),
        model("img-other", "image-to-image")
      ]
    }
  })
];

const assets: StudioAsset[] = [
  makeAsset("img-1", "image"),
  makeAsset("img-2", "image"),
  makeAsset("vid-1", "video"),
  makeAsset("aud-1", "audio"),
  makeAsset("misc-1", "other")
];

function build(selections: BatchNodeSelection[], options: Partial<Parameters<typeof buildBatchNodes>[1]> = {}) {
  return buildBatchNodes(selections, {
    anchor: ANCHOR,
    providers: defaultProviders,
    assets,
    ...options
  });
}

describe("batchable node types and defaults", () => {
  it("reads every node type dynamically from NODE_TYPES (no hardcoded list)", () => {
    const types = getBatchableNodeTypes();
    expect(types).toEqual([...NODE_TYPES]);
    expect(types).toHaveLength(NODE_TYPES.length);
    expect(new Set(types).size).toBe(NODE_TYPES.length);
    for (const type of types) {
      expect(NODE_DEFINITIONS[type]).toBeDefined();
      expect(NODE_DEFAULT_CONFIG[type]).toBeDefined();
    }

    // Returns a fresh copy: a caller cannot mutate the shared order.
    types.pop();
    expect(getBatchableNodeTypes()).toEqual([...NODE_TYPES]);
  });

  it("exposes the documented limits and grid constants", () => {
    expect(BATCH_MIN_COUNT).toBe(1);
    expect(BATCH_MAX_PER_TYPE).toBe(50);
    expect(BATCH_MAX_TOTAL).toBe(200);
    expect(BATCH_MAX_LABEL_LENGTH).toBe(80);
    expect(BATCH_NODE_WIDTH).toBe(248);
    expect(BATCH_GRID).toEqual({ maxColumns: 4, cellWidth: 300, cellHeight: 240 });
    expect(isBatchProviderType("video")).toBe(true);
    expect(isBatchProviderType("imageGen")).toBe(true);
    expect(isBatchProviderType("prompt")).toBe(false);
  });

  it("defaultBatchSelection initialises count 1 and the definition label as prefix", () => {
    for (const type of NODE_TYPES) {
      const selection = defaultBatchSelection(type);
      expect(selection).toEqual({ type, count: 1, labelPrefix: NODE_DEFINITIONS[type].label });
      expect(defaultBatchSelection(type)).not.toBe(selection);
    }
  });

  it("maps input node types to the matching asset kind", () => {
    expect(getBatchInputAssetKind("imageInput")).toBe("image");
    expect(getBatchInputAssetKind("videoInput")).toBe("video");
    expect(getBatchInputAssetKind("audioInput")).toBe("audio");
    for (const type of NODE_TYPES.filter((item) => !["imageInput", "videoInput", "audioInput"].includes(item))) {
      expect(getBatchInputAssetKind(type)).toBeNull();
    }
  });
});

describe("sanitizeBatchSelections", () => {
  it("drops invalid types and zero / negative / non-finite counts", () => {
    const raw = [
      { type: "prompt", count: 0 },
      { type: "prompt", count: -3 },
      { type: "prompt", count: Number.NaN },
      { type: "prompt", count: Number.POSITIVE_INFINITY },
      { type: "prompt", count: 0.4 },
      { type: "not-a-node", count: 2 } as unknown as BatchNodeSelection,
      null as unknown as BatchNodeSelection,
      { type: "video", count: 2 }
    ] as BatchNodeSelection[];
    expect(sanitizeBatchSelections(raw)).toEqual([{ type: "video", count: 2 }]);
    expect(sanitizeBatchSelections(undefined)).toEqual([]);
    expect(sanitizeBatchSelections(null)).toEqual([]);
  });

  it("floors fractional counts, trims ids, drops blank optionals and preserves prompt whitespace", () => {
    const result = sanitizeBatchSelections([
      {
        type: "prompt",
        count: 2.9,
        labelPrefix: "  分镜 A  ",
        promptText: "  保留前后空白\n第二行  ",
        providerId: "  p-1  ",
        model: "  m-1  ",
        assetId: "  a-1  ",
        cameraPreset: "  dolly-in  "
      },
      {
        type: "video",
        count: 1,
        labelPrefix: "   ",
        promptText: "   ",
        providerId: "",
        model: "   ",
        assetId: "",
        cameraPreset: ""
      }
    ]);
    expect(result).toEqual([
      {
        type: "prompt",
        count: 2,
        labelPrefix: "分镜 A",
        promptText: "  保留前后空白\n第二行  ",
        providerId: "p-1",
        model: "m-1",
        assetId: "a-1",
        cameraPreset: "dolly-in"
      },
      { type: "video", count: 1 }
    ]);
  });

  it("clamps a single type to 50 and truncates the batch to 200 in selection order", () => {
    expect(sanitizeBatchSelections([{ type: "prompt", count: 999 }])).toEqual([{ type: "prompt", count: 50 }]);

    const full = sanitizeBatchSelections([
      { type: "prompt", count: 50 },
      { type: "video", count: 50 },
      { type: "imageGen", count: 50 },
      { type: "edit", count: 50 },
      { type: "output", count: 50 }
    ]);
    expect(full.map((item) => item.type)).toEqual(["prompt", "video", "imageGen", "edit"]);
    expect(full.reduce((sum, item) => sum + item.count, 0)).toBe(200);

    // A trailing entry can be partially reduced; everything after the cap is dropped.
    const partial = sanitizeBatchSelections([
      { type: "prompt", count: 45 },
      { type: "video", count: 45 },
      { type: "imageGen", count: 45 },
      { type: "edit", count: 45 },
      { type: "output", count: 45 },
      { type: "camera", count: 5 }
    ]);
    expect(partial.map((item) => `${item.type}:${item.count}`)).toEqual([
      "prompt:45",
      "video:45",
      "imageGen:45",
      "edit:45",
      "output:20"
    ]);
    expect(partial.reduce((sum, item) => sum + item.count, 0)).toBe(200);
  });

  it("does not mutate input entries and preserves duplicate types for different content", () => {
    const raw: BatchNodeSelection[] = [
      { type: "prompt", count: 2, labelPrefix: "  A  ", promptText: "  keep me  " },
      { type: "prompt", count: 1, labelPrefix: "B", promptText: "second" }
    ];
    const snapshot = structuredClone(raw);
    const result = sanitizeBatchSelections(raw);
    expect(raw).toEqual(snapshot);
    expect(result).toEqual([
      { type: "prompt", count: 2, labelPrefix: "A", promptText: "  keep me  " },
      { type: "prompt", count: 1, labelPrefix: "B", promptText: "second" }
    ]);
    expect(result[0]).not.toBe(raw[0]);
  });
});

describe("buildBatchNodes: node shape, labels and limits", () => {
  it("builds a valid StudioNode for every dynamically listed type", () => {
    const nodes = buildBatchNodes(
      getBatchableNodeTypes().map((type) => ({ type, count: 1 })),
      { anchor: ANCHOR, providers: [], assets: [] }
    );
    expect(nodes).toHaveLength(NODE_TYPES.length);
    expect(nodes.map((node) => node.type)).toEqual([...NODE_TYPES]);
    for (const node of nodes) {
      expect(node.type).toBe(node.data.nodeType);
      expect(node.data.runStatus).toBe("idle");
      expect(node.style).toEqual({ width: 248 });
      expect(node.data.label).toBe(NODE_DEFINITIONS[node.type].label);
      expect(node.data.config).toEqual(NODE_DEFAULT_CONFIG[node.type]);
      expect(node.position.x % 10).toBe(0);
      expect(node.position.y % 10).toBe(0);
      expect(node).not.toHaveProperty("selected");
      expect(node.id.startsWith(`${node.type}-`)).toBe(true);
      expect(node.id.length).toBeLessThanOrEqual(120);
    }
    expect(new Set(nodes.map((node) => node.id)).size).toBe(nodes.length);
  });

  it("uses the definition label for a single unprefixed node", () => {
    const [single] = build([{ type: "prompt", count: 1 }]);
    expect(single.data.label).toBe(NODE_DEFINITIONS.prompt.label);
    const [blankPrefix] = build([{ type: "prompt", count: 1, labelPrefix: "   " }]);
    expect(blankPrefix.data.label).toBe(NODE_DEFINITIONS.prompt.label);
  });

  it("suffixes numbers when count > 1, with or without a custom prefix, and trims the prefix", () => {
    const prefixed = build([{ type: "prompt", count: 3, labelPrefix: "  分镜  " }]);
    expect(prefixed.map((node) => node.data.label)).toEqual(["分镜 1", "分镜 2", "分镜 3"]);

    const plain = build([{ type: "video", count: 2 }]);
    expect(plain.map((node) => node.data.label)).toEqual(["视频生成 1", "视频生成 2"]);

    const [single] = build([{ type: "prompt", count: 1, labelPrefix: "主提示" }]);
    expect(single.data.label).toBe("主提示");
  });

  it("caps labels at 80 characters while keeping the numeric suffix", () => {
    const longPrefix = "超长名称".repeat(40);
    const nodes = build([{ type: "prompt", count: 12, labelPrefix: longPrefix }]);
    expect(nodes).toHaveLength(12);
    for (const [index, node] of nodes.entries()) {
      expect(node.data.label.length).toBeLessThanOrEqual(80);
      expect(node.data.label.endsWith(` ${index + 1}`)).toBe(true);
      expect(node.data.label.startsWith("超长名称")).toBe(true);
    }
  });

  it("enforces the per-type (50) and total (200) limits even when called directly", () => {
    expect(build([{ type: "prompt", count: 500 }], { providers: [], assets: [] })).toHaveLength(50);

    const full = build(
      [
        { type: "prompt", count: 50 },
        { type: "video", count: 50 },
        { type: "imageGen", count: 50 },
        { type: "edit", count: 50 },
        { type: "output", count: 50 }
      ],
      { providers: [], assets: [] }
    );
    expect(full).toHaveLength(200);
    expect(new Set(full.map((node) => node.id)).size).toBe(200);
    expect(full.filter((node) => node.type === "output")).toHaveLength(0);

    const partial = build(
      [
        { type: "prompt", count: 45 },
        { type: "video", count: 45 },
        { type: "imageGen", count: 45 },
        { type: "edit", count: 45 },
        { type: "output", count: 45 }
      ],
      { providers: [], assets: [] }
    );
    expect(partial).toHaveLength(200);
    expect(partial.filter((node) => node.type === "output")).toHaveLength(20);

    expect(
      build(
        [
          { type: "prompt", count: 0 },
          { type: "video", count: -2 }
        ],
        { providers: [], assets: [] }
      )
    ).toEqual([]);
    expect(build([], { providers: [], assets: [] })).toEqual([]);
  });
});

describe("buildBatchNodes: provider, model and prompt content", () => {
  it("defaults video to the isDefault provider, its configured defaultModel, and filters models by capability", () => {
    const [video] = build([{ type: "video", count: 1 }]);
    expect(video.data.config.providerId).toBe("p-default");
    expect(video.data.config.model).toBe("vid-default");

    const [imageGen] = build([{ type: "imageGen", count: 1 }]);
    // The configured default (vid-default) is a video model, so the recommended image model wins.
    expect(imageGen.data.config.providerId).toBe("p-default");
    expect(imageGen.data.config.model).toBe("img-rec");

    expect(getBatchProviderModels("video", defaultProviders[1]).map((item) => item.id)).toEqual([
      "vid-rec",
      "vid-default"
    ]);
    expect(getBatchProviderModels("imageGen", defaultProviders[1]).map((item) => item.id)).toEqual([
      "img-rec",
      "img-other"
    ]);
    expect(getBatchProviderModels("prompt", defaultProviders[1])).toEqual([]);
    expect(getBatchProviderModels("video", undefined)).toEqual([]);
  });

  it("falls back to the first provider, then recommended model, then first model", () => {
    const recommended = makeProvider("p-reco", {
      config: { models: [model("m-first", "text-to-video"), model("m-reco", "text-to-video", true)] }
    });
    const [video] = build([{ type: "video", count: 1 }], { providers: [recommended], assets: [] });
    expect(video.data.config.providerId).toBe("p-reco");
    expect(video.data.config.model).toBe("m-reco");

    const first = makeProvider("p-first-only", {
      config: { models: [model("m-1", "text-to-video"), model("m-2", "text-to-video")] }
    });
    const [videoNoRecommended] = build([{ type: "video", count: 1 }], { providers: [first], assets: [] });
    expect(videoNoRecommended.data.config.providerId).toBe("p-first-only");
    expect(videoNoRecommended.data.config.model).toBe("m-1");

    const configuredOnly = makeProvider("p-configured", { config: { defaultModel: "custom-default", models: [] } });
    const [videoConfigured] = build([{ type: "video", count: 1 }], { providers: [configuredOnly], assets: [] });
    expect(videoConfigured.data.config.providerId).toBe("p-configured");
    expect(videoConfigured.data.config.model).toBe("custom-default");

    expect(getBatchProviderDefaults("video", defaultProviders)).toEqual({
      providerId: "p-default",
      model: "vid-default"
    });
    expect(getBatchProviderDefaults("imageGen", defaultProviders)).toEqual({
      providerId: "p-default",
      model: "img-rec"
    });
    expect(getBatchProviderDefaults("prompt", defaultProviders)).toEqual({ providerId: "", model: "" });
    expect(getBatchProviderDefaults("video", [])).toEqual({ providerId: "", model: "" });
  });

  it("leaves providerId/model empty when no providers are configured", () => {
    const [video, imageGen] = build(
      [
        { type: "video", count: 1 },
        { type: "imageGen", count: 1 }
      ],
      { providers: [], assets: [] }
    );
    expect(video.data.config).toMatchObject({ providerId: "", model: "" });
    expect(imageGen.data.config).toMatchObject({ providerId: "", model: "" });
  });

  it("respects an explicitly chosen provider and model, and only applies them to video/imageGen", () => {
    const [customBoth, customProvider] = build([
      { type: "video", count: 1, providerId: "p-first", model: "my/custom-video" },
      { type: "imageGen", count: 1, providerId: "p-first" }
    ]);
    expect(customBoth.data.config.providerId).toBe("p-first");
    expect(customBoth.data.config.model).toBe("my/custom-video");
    expect(customProvider.data.config.providerId).toBe("p-first");
    // p-first only exposes a compatible image model; the provider default is resolved for imageGen.
    expect(customProvider.data.config.model).toBe("first-image");

    // A custom model id without a provider still gets the studio-style default provider.
    const [customModel] = build([{ type: "video", count: 1, model: "manual/model" }]);
    expect(customModel.data.config.providerId).toBe("p-default");
    expect(customModel.data.config.model).toBe("manual/model");

    // Unknown explicit provider id is preserved (the user may have selected it from a stale list).
    const [ghost] = build([{ type: "video", count: 1, providerId: "ghost-provider" }]);
    expect(ghost.data.config.providerId).toBe("ghost-provider");
    expect(ghost.data.config.model).toBe("");

    const [prompt] = build([{ type: "prompt", count: 1, providerId: "p-default", model: "should-not-leak" }]);
    expect(prompt.data.config).not.toHaveProperty("providerId");
    expect(prompt.data.config).not.toHaveProperty("model");
  });

  it("does not assign a known-incompatible model to imageGen", () => {
    const videoOnly = makeProvider("p-video-only", {
      config: { defaultModel: "v1", models: [model("v1", "text-to-video")] }
    });
    expect(getBatchDefaultModel("imageGen", videoOnly)).toBe("");
    const [imageGen] = build([{ type: "imageGen", count: 1 }], { providers: [videoOnly], assets: [] });
    expect(imageGen.data.config.providerId).toBe("p-video-only");
    expect(imageGen.data.config.model).toBe("");
  });

  it("writes promptText to config.text for prompt nodes", () => {
    const promptText = "  雨夜霓虹\n镜头缓慢推近  ";
    const nodes = build([{ type: "prompt", count: 2, promptText }], { providers: [], assets: [] });
    expect(nodes).toHaveLength(2);
    for (const node of nodes) {
      expect(node.data.config.text).toBe(promptText);
      expect(node.data.config).not.toHaveProperty("prompt");
    }
  });

  it("writes promptText to config.prompt for video and imageGen, and nowhere else", () => {
    const [video, imageGen, prompt, edit, blank] = build(
      [
        { type: "video", count: 1, promptText: "推镜" },
        { type: "imageGen", count: 1, promptText: "产品图" },
        { type: "prompt", count: 1, promptText: "仅文本" },
        { type: "edit", count: 1, promptText: "ignored" },
        { type: "video", count: 1, promptText: "   " }
      ],
      { providers: [], assets: [] }
    );
    expect(video.data.config.prompt).toBe("推镜");
    expect(imageGen.data.config.prompt).toBe("产品图");
    expect(prompt.data.config.text).toBe("仅文本");
    expect(prompt.data.config).not.toHaveProperty("prompt");
    expect(edit.data.config).not.toHaveProperty("prompt");
    expect(edit.data.config).not.toHaveProperty("text");
    expect(blank.data.config.prompt).toBe("");
  });
});

describe("buildBatchNodes: assets, camera and output", () => {
  it("links only assets whose kind matches the input node and clears url", () => {
    const [imageInput, videoInput, audioInput] = build(
      [
        { type: "imageInput", count: 1, assetId: "img-1" },
        { type: "videoInput", count: 1, assetId: "vid-1" },
        { type: "audioInput", count: 1, assetId: "aud-1" }
      ],
      { providers: [], assets }
    );
    expect(imageInput.data.config).toMatchObject({ assetId: "img-1", url: "" });
    expect(videoInput.data.config).toMatchObject({ assetId: "vid-1", url: "" });
    expect(audioInput.data.config).toMatchObject({ assetId: "aud-1", url: "", volume: 1, loop: true });
  });

  it("ignores unknown asset ids, mismatched kinds and non-input node types", () => {
    const nodes = build(
      [
        { type: "imageInput", count: 1, assetId: "vid-1" },
        { type: "videoInput", count: 1, assetId: "missing" },
        { type: "audioInput", count: 1, assetId: "img-1" },
        { type: "extractFrame", count: 1, assetId: "img-1" }
      ],
      { providers: [], assets }
    );
    expect(nodes[0].data.config).toEqual(NODE_DEFAULT_CONFIG.imageInput);
    expect(nodes[1].data.config).toEqual(NODE_DEFAULT_CONFIG.videoInput);
    expect(nodes[2].data.config).toEqual(NODE_DEFAULT_CONFIG.audioInput);
    expect(nodes[3].data.config).toEqual(NODE_DEFAULT_CONFIG.extractFrame);
    expect(nodes[3].data.config).not.toHaveProperty("assetId");

    // No asset library supplied: the id cannot be verified, so it is ignored.
    const [noAssets] = build([{ type: "imageInput", count: 1, assetId: "img-1" }], { providers: [], assets: [] });
    expect(noAssets.data.config).toEqual(NODE_DEFAULT_CONFIG.imageInput);
  });

  it("applies a camera preset and keeps keyframes empty so the preview follows the preset", () => {
    const [node] = build([{ type: "camera", count: 1, cameraPreset: "orbit-left" }], { providers: [], assets: [] });
    expect(node.data.config.preset).toBe("orbit-left");
    expect(node.data.config.keyframes).toEqual([]);
    expect(node.data.config).toMatchObject({ duration: 5, fps: 30, intensity: 5, easing: "easeInOut" });

    const [defaulted, blank] = build(
      [{ type: "camera", count: 1 }, { type: "camera", count: 1, cameraPreset: "   " }],
      { providers: [], assets: [] }
    );
    expect(defaulted.data.config.preset).toBe(NODE_DEFAULT_CONFIG.camera.preset);
    expect(defaulted.data.config.keyframes).toEqual([]);
    expect(blank.data.config.preset).toBe("dolly-in");
    expect(blank.data.config.keyframes).toEqual([]);
  });

  it("keeps the camera preset list aligned with the camera previs preset ids", () => {
    expect(BATCH_CAMERA_PRESETS.map((preset) => preset.id)).toEqual([
      "static",
      "dolly-in",
      "dolly-out",
      "truck-left",
      "truck-right",
      "pedestal-up",
      "pedestal-down",
      "pan-left",
      "pan-right",
      "tilt-up",
      "tilt-down",
      "orbit-left",
      "orbit-right",
      "handheld"
    ]);
    expect(BATCH_CAMERA_PRESETS.every((preset) => preset.label.length > 0)).toBe(true);
  });

  it("derives the output filename from a custom label prefix only", () => {
    const custom = build([{ type: "output", count: 2, labelPrefix: "分镜" }], { providers: [], assets: [] });
    expect(custom.map((node) => node.data.config.filename)).toEqual(["分镜-1", "分镜-2"]);
    expect(custom.map((node) => node.data.label)).toEqual(["分镜 1", "分镜 2"]);

    const defaults = build(
      [
        { type: "output", count: 2 },
        { type: "output", count: 1, labelPrefix: NODE_DEFINITIONS.output.label }
      ],
      { providers: [], assets: [] }
    );
    expect(defaults.map((node) => node.data.config.filename)).toEqual(["final", "final", "final"]);
    expect(defaults.map((node) => node.data.label)).toEqual(["输出 1", "输出 2", "输出"]);
  });
});

describe("buildBatchNodes: layout and ids", () => {
  it("places a single node on the anchor, snapped to the 10px grid", () => {
    const [snapped] = buildBatchNodes([{ type: "prompt", count: 1 }], {
      anchor: { x: 503, y: 297 },
      providers: [],
      assets: []
    });
    expect(snapped.position).toEqual({ x: 500, y: 300 });

    const [exact] = buildBatchNodes([{ type: "camera", count: 1 }], {
      anchor: { x: 500, y: 300 },
      providers: [],
      assets: []
    });
    expect(exact.position).toEqual({ x: 500, y: 300 });
  });

  it("lays 10 prompts out as a 4-column, 3-row grid centred on the anchor", () => {
    const nodes = build([{ type: "prompt", count: 10 }], { providers: [], assets: [] });
    expect(nodes).toHaveLength(10);
    expect(nodes.map((node) => node.position)).toEqual([
      { x: 550, y: 560 },
      { x: 850, y: 560 },
      { x: 1150, y: 560 },
      { x: 1450, y: 560 },
      { x: 550, y: 800 },
      { x: 850, y: 800 },
      { x: 1150, y: 800 },
      { x: 1450, y: 800 },
      { x: 550, y: 1040 },
      { x: 850, y: 1040 }
    ]);
    for (const node of nodes) {
      expect(node.position.x % 10).toBe(0);
      expect(node.position.y % 10).toBe(0);
    }
    // The full column lattice and row-top lattice are centred on the anchor.
    expect((550 + 1450) / 2).toBe(ANCHOR.x);
    expect((560 + 1040) / 2).toBe(ANCHOR.y);
  });

  it("uses two columns for two prompts and centres them around the anchor", () => {
    const nodes = build([{ type: "prompt", count: 2 }], { providers: [], assets: [] });
    expect(nodes.map((node) => node.position)).toEqual([
      { x: 850, y: 800 },
      { x: 1150, y: 800 }
    ]);
  });

  it("gives taller camera rows more vertical room and centres shorter nodes inside their row", () => {
    const cameras = build([{ type: "camera", count: 5 }], { providers: [], assets: [] });
    expect(cameras).toHaveLength(5);
    expect(cameras.map((node) => node.position)).toEqual([
      { x: 700, y: 600 },
      { x: 1000, y: 600 },
      { x: 1300, y: 600 },
      { x: 700, y: 1000 },
      { x: 1000, y: 1000 }
    ]);

    const [camera, prompt] = build(
      [
        { type: "camera", count: 1 },
        { type: "prompt", count: 1 }
      ],
      { providers: [], assets: [] }
    );
    expect(camera.position).toEqual({ x: 850, y: 800 });
    // The prompt is vertically centred against the 400px camera row.
    expect(prompt.position).toEqual({ x: 1150, y: 880 });
  });

  it("generates deterministic, type-prefixed ids when idPrefix is supplied", () => {
    const nodes = build(
      [
        { type: "prompt", count: 2 },
        { type: "video", count: 1 }
      ],
      { providers: [], assets: [], now: 1_700_000_000_000, idPrefix: "batch-A" }
    );
    expect(nodes.map((node) => node.id)).toEqual([
      "prompt-batch-A-0",
      "prompt-batch-A-1",
      "video-batch-A-2"
    ]);
    expect(new Set(nodes.map((node) => node.id)).size).toBe(nodes.length);
  });

  it("generates unique ids within a batch and across batches (even in the same millisecond)", () => {
    const selections: BatchNodeSelection[] = [
      { type: "prompt", count: 3 },
      { type: "imageGen", count: 2 },
      { type: "prompt", count: 2 }
    ];
    const first = build(selections, { providers: [], assets: [] });
    const second = build(selections, { providers: [], assets: [], now: 1_700_000_000_000 });
    const third = build(selections, { providers: [], assets: [], now: 1_700_000_000_000 });
    const all = [...first, ...second, ...third];

    expect(new Set(all.map((node) => node.id)).size).toBe(all.length);
    for (const node of first) {
      expect(node.id.startsWith(`${node.type}-`)).toBe(true);
      expect(node.id).toMatch(new RegExp(`^${node.type}-[a-z0-9]+-[a-z0-9]+-\\d+$`));
      expect(node.id.length).toBeLessThanOrEqual(120);
    }
    expect(second[0].id).not.toBe(third[0].id);
    expect(first[0].id).not.toBe(second[0].id);
  });
});

describe("buildBatchNodes: config isolation", () => {
  it("deep-clones NODE_DEFAULT_CONFIG per node so nested objects are never shared", () => {
    const nodes = build(
      [
        { type: "video", count: 2, promptText: "same" },
        { type: "edit", count: 2 }
      ],
      { providers: [], assets: [] }
    );
    const [v1, v2, e1, e2] = nodes;

    expect(v1.data.config).not.toBe(v2.data.config);
    expect(v1.data.config).not.toBe(NODE_DEFAULT_CONFIG.video);
    expect(v1.data.config.extra).not.toBe(v2.data.config.extra);
    expect(v1.data.config.endpointOverride).not.toBe(v2.data.config.endpointOverride);
    expect(e1.data.config.clips).not.toBe(e2.data.config.clips);

    (v1.data.config as Record<string, unknown>).prompt = "changed";
    ((v1.data.config.extra as Record<string, unknown>)).foo = "bar";
    (e1.data.config.clips as unknown[]).push({ nope: true });

    expect(v2.data.config.prompt).toBe("same");
    expect(v2.data.config.extra).toEqual({});
    expect(e2.data.config.clips).toEqual([]);
    expect(NODE_DEFAULT_CONFIG.video.prompt).toBe("");
    expect(NODE_DEFAULT_CONFIG.video.extra).toEqual({});
    expect(NODE_DEFAULT_CONFIG.edit.clips).toEqual([]);

    expect(v2.data.config.extra).not.toBe(NODE_DEFAULT_CONFIG.video.extra);
    expect(v2.data.config.endpointOverride).not.toBe(NODE_DEFAULT_CONFIG.video.endpointOverride);
  });

  it("produces fresh config objects for same-type nodes built in separate batches", () => {
    const a = build([{ type: "prompt", count: 1 }], { providers: [], assets: [] })[0];
    const b = build([{ type: "prompt", count: 1 }], { providers: [], assets: [] })[0];
    expect(a.data.config).not.toBe(b.data.config);
    (a.data.config as Record<string, unknown>).text = "mutated";
    expect(b.data.config.text).toBe("");
    expect(NODE_DEFAULT_CONFIG.prompt.text).toBe("");
  });
});

describe("type coverage helper", () => {
  it("never reports a provider type outside video/imageGen", () => {
    const providerTypes: WorkflowNodeType[] = NODE_TYPES.filter((type) => isBatchProviderType(type));
    expect(providerTypes).toEqual(["imageGen", "video"]);
  });
});
