import { describe, expect, it } from "vitest";
import {
  collectReferencedAssetIds,
  createWorkflowExport,
  MAX_WORKFLOW_SHARE_FILE_BYTES,
  parseWorkflowShareFile,
  parseWorkflowShareJson,
  serializeWorkflowShareFile,
  WORKFLOW_SHARE_FORMAT,
  WORKFLOW_SHARE_FORMAT_VERSION,
  WORKFLOW_SHARE_GENERATOR,
  workflowShareFileName,
  type WorkflowShareAssetInput,
  type WorkflowShareExport
} from "@/lib/workflow-sharing";
import { createWorkflowGraph, GraphSchema } from "@/lib/workflow";
import type { WorkflowGraph } from "@/lib/types";

const FIXED_EXPORTED_AT = "2026-12-19T09:30:00.000Z";

function graphWithAssetReferences(): WorkflowGraph {
  return {
    nodes: [
      {
        id: "image-1",
        type: "imageInput",
        position: { x: 10, y: 20 },
        data: {
          label: "参考图",
          config: {
            assetId: " asset-b ",
            url: "https://example.com/assetId=not-a-real-reference.jpg",
            assetIds: ["asset-ignored-array"],
            nested: {
              musicAssetId: "asset-a",
              prompt: "assetId 不应从普通字符串中收集"
            }
          }
        }
      },
      {
        id: "stitch-1",
        type: "stitch",
        position: { x: 300, y: 20 },
        data: {
          label: "拼接",
          config: {
            musicAssetId: "asset-c",
            musicVolume: 0.35,
            audioMode: "concat"
          }
        }
      },
      {
        id: "video-1",
        type: "videoInput",
        position: { x: 10, y: 220 },
        data: {
          label: "视频",
          config: {
            assetId: "asset-a",
            url: ""
          }
        }
      }
    ],
    edges: []
  };
}

function validExport(overrides: Partial<WorkflowShareExport> = {}): WorkflowShareExport {
  const graph = createWorkflowGraph("text-to-video");
  return {
    ...createWorkflowExport({
      name: "雨夜霓虹",
      description: "一个测试工作流",
      version: 4,
      graph,
      exportedAt: FIXED_EXPORTED_AT
    }),
    ...overrides
  };
}

const ASSET_INPUTS: WorkflowShareAssetInput[] = [
  {
    id: "asset-b",
    name: "参考图.png",
    kind: "image",
    mimeType: "image/png",
    width: 1024,
    height: 768,
    durationSeconds: null,
    sizeBytes: 2048
  },
  {
    id: "asset-a",
    name: "背景音乐.mp3",
    kind: "audio",
    mimeType: "audio/mpeg",
    durationSeconds: "12.5",
    sizeBytes: "4096"
  }
];

describe("collectReferencedAssetIds", () => {
  it("recursively collects assetId and *AssetId strings while ignoring ordinary values", () => {
    const graph = graphWithAssetReferences();
    expect(collectReferencedAssetIds(graph)).toEqual(["asset-a", "asset-b", "asset-c"]);
  });

  it("covers extraPorts and top-level extra fields, trims values and de-duplicates", () => {
    const raw = {
      nodes: [
        {
          id: "custom-node",
          type: "imageInput",
          data: {
            config: { assetId: " asset-z " },
            extraPorts: { inputs: [{ id: "port-1", assetId: "asset-z" }] }
          }
        },
        {
          id: "other",
          type: "audioInput",
          data: {
            config: {
              musicAssetId: "asset-a",
              coverAssetId: " asset-z ",
              assetIds: ["asset-array-not-collected"],
              description: "assetId=普通字符串不收集",
              assetId: "",
              coverAssetIdEmpty: 12
            },
            extraPorts: {
              outputs: [{ id: "port-2", labelAssetId: "asset-a" }]
            }
          }
        }
      ],
      edges: [],
      topLevelAssetId: "asset-top",
      nested: [{ deepTrackAssetId: "asset-a" }],
      note: "musicAssetId 不应从普通字符串中收集"
    };

    expect(collectReferencedAssetIds(raw)).toEqual([
      "asset-a",
      "asset-top",
      "asset-z"
    ]);
  });

  it("returns an empty array for missing, malformed or cyclic inputs", () => {
    expect(collectReferencedAssetIds(null)).toEqual([]);
    expect(collectReferencedAssetIds("not a graph")).toEqual([]);
    expect(collectReferencedAssetIds({ nodes: [], edges: [] })).toEqual([]);

    const cyclic: Record<string, unknown> = { assetId: "asset-cycle" };
    cyclic.self = cyclic;
    expect(collectReferencedAssetIds({ nodes: [cyclic], edges: [] })).toEqual(["asset-cycle"]);
  });
});

describe("createWorkflowExport", () => {
  it("builds the exact novaflow.workflow envelope and defaults", () => {
    const graph = createWorkflowGraph("text-to-video");
    const before = Date.now();
    const exported = createWorkflowExport({
      name: "演示工作流",
      description: "描述",
      graph
    });
    const after = Date.now();

    expect(Object.keys(exported)).toEqual([
      "format",
      "formatVersion",
      "exportedAt",
      "generator",
      "workflow",
      "referencedAssetIds",
      "assets"
    ]);
    expect(exported.format).toBe(WORKFLOW_SHARE_FORMAT);
    expect(exported.formatVersion).toBe(WORKFLOW_SHARE_FORMAT_VERSION);
    expect(exported.generator).toBe(WORKFLOW_SHARE_GENERATOR);
    expect(exported.workflow.version).toBe(1);
    expect(exported.workflow.name).toBe("演示工作流");
    expect(exported.workflow.description).toBe("描述");
    expect(exported.referencedAssetIds).toEqual([]);
    expect(exported.assets).toEqual([]);
    expect(Date.parse(exported.exportedAt)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(exported.exportedAt)).toBeLessThanOrEqual(after);
    expect(exported.workflow.graph).toEqual(GraphSchema.parse(graph));
  });

  it("keeps metadata only for referenced assets and drops URL/path/base64-like fields", () => {
    const graph = graphWithAssetReferences();
    const richAssets = [
      {
        ...ASSET_INPUTS[0],
        url: "https://secret.example/asset-b.png",
        storagePath: "/private/asset-b.png",
        storage_path: "/private/asset-b.png",
        base64: "c2VjcmV0"
      },
      {
        ...ASSET_INPUTS[1],
        publicUrl: "https://secret.example/asset-a.mp3"
      },
      {
        id: "asset-unused",
        name: "未引用素材",
        kind: "video",
        mimeType: "video/mp4",
        sizeBytes: 999
      },
      { ...ASSET_INPUTS[0], name: "重复 ID 只保留首个" }
    ] as unknown as WorkflowShareAssetInput[];

    const exported = createWorkflowExport({
      name: "素材测试",
      description: "",
      graph,
      version: 7,
      assets: richAssets,
      exportedAt: FIXED_EXPORTED_AT
    });

    expect(exported.referencedAssetIds).toEqual(["asset-a", "asset-b", "asset-c"]);
    expect(exported.assets.map((asset) => asset.id)).toEqual(["asset-a", "asset-b"]);
    expect(exported.assets).toEqual([
      {
        id: "asset-a",
        name: "背景音乐.mp3",
        kind: "audio",
        mimeType: "audio/mpeg",
        width: null,
        height: null,
        durationSeconds: 12.5,
        sizeBytes: 4096
      },
      {
        id: "asset-b",
        name: "参考图.png",
        kind: "image",
        mimeType: "image/png",
        width: 1024,
        height: 768,
        durationSeconds: null,
        sizeBytes: 2048
      }
    ]);
    expect(Object.keys(exported.assets[0])).toEqual([
      "id",
      "name",
      "kind",
      "mimeType",
      "width",
      "height",
      "durationSeconds",
      "sizeBytes"
    ]);
    const serialized = JSON.stringify(exported);
    expect(serialized).not.toContain("secret.example");
    expect(serialized).not.toContain("/private/");
    expect(serialized).not.toContain("c2VjcmV0");
    expect(serialized).not.toContain("asset-unused");
    expect(exported.workflow.version).toBe(7);
    expect(exported.exportedAt).toBe(FIXED_EXPORTED_AT);
  });

  it("returns an empty manifest when no assets are provided and rejects invalid graphs", () => {
    const exported = createWorkflowExport({
      name: "无素材",
      description: "",
      graph: graphWithAssetReferences()
    });
    expect(exported.referencedAssetIds).toEqual(["asset-a", "asset-b", "asset-c"]);
    expect(exported.assets).toEqual([]);

    expect(() =>
      createWorkflowExport({
        name: "坏图",
        description: "",
        graph: { nodes: [{ id: "x", type: "not-a-node", position: { x: 0, y: 0 }, data: { label: "x", config: {} } }], edges: [] }
      })
    ).toThrow();
  });
});

describe("workflowShareFileName", () => {
  it("keeps CJK and alphanumerics and replaces unsafe characters", () => {
    expect(workflowShareFileName("my workflow")).toBe("my-workflow.novaflow.json");
    expect(workflowShareFileName("新品广告 · 雨夜霓虹 / final:v2")).toBe(
      "新品广告-雨夜霓虹-final-v2.novaflow.json"
    );
    expect(workflowShareFileName("a\\b/c:d*e?f\"g<h>i|j")).toBe("a-b-c-d-e-f-g-h-i-j.novaflow.json");
  });

  it("neutralizes traversal, reserved names and empty names", () => {
    expect(workflowShareFileName("../../etc/passwd")).toBe("etc-passwd.novaflow.json");
    expect(workflowShareFileName("CON")).toBe("workflow-CON.novaflow.json");
    expect(workflowShareFileName("con.txt")).toBe("workflow-con.txt.novaflow.json");
    expect(workflowShareFileName("   ")).toBe("workflow.novaflow.json");
    expect(workflowShareFileName("???")).toBe("workflow.novaflow.json");
  });

  it("limits the basename length and always uses the novaflow extension", () => {
    const result = workflowShareFileName("长".repeat(200));
    expect(result).toBe(`${"长".repeat(80)}.novaflow.json`);
    expect(result.endsWith(".novaflow.json")).toBe(true);
    expect(result.length).toBeLessThan(100);
    expect(MAX_WORKFLOW_SHARE_FILE_BYTES).toBe(8 * 1024 * 1024);
  });
});

describe("parseWorkflowShareFile", () => {
  it("round-trips a new export including preview metadata and normalized graph", () => {
    const graph = graphWithAssetReferences();
    const exported = createWorkflowExport({
      name: " 分享工作流 ",
      description: " 描述内容 ",
      version: 3,
      graph,
      assets: ASSET_INPUTS,
      exportedAt: FIXED_EXPORTED_AT
    });
    const text = serializeWorkflowShareFile(exported);
    expect(() => JSON.parse(text)).not.toThrow();
    expect(text.endsWith("\n")).toBe(true);

    const result = parseWorkflowShareJson(text);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.preview).toEqual({
      name: "分享工作流",
      description: "描述内容",
      nodeCount: 3,
      edgeCount: 0,
      version: 3,
      exportedAt: FIXED_EXPORTED_AT,
      assetReferences: ["asset-a", "asset-b", "asset-c"],
      assetManifest: [
        { id: "asset-a", name: "背景音乐.mp3", kind: "audio" },
        { id: "asset-b", name: "参考图.png", kind: "image" }
      ],
      legacy: false,
      warnings: []
    });
    expect(result.normalized.name).toBe("分享工作流");
    expect(result.normalized.description).toBe("描述内容");
    expect(result.normalized.graph).toEqual(GraphSchema.parse(graph));
  });

  it("accepts BOM-prefixed JSON and direct object input", () => {
    const exported = validExport();
    const result = parseWorkflowShareJson(`\uFEFF${JSON.stringify(exported)}`);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.preview.name).toBe("雨夜霓虹");
      expect(result.preview.exportedAt).toBe(FIXED_EXPORTED_AT);
      expect(result.preview.legacy).toBe(false);
    }
    expect(parseWorkflowShareFile(exported).ok).toBe(true);
  });

  it("parses the legacy { name, version, graph } Studio export", () => {
    const graph = graphWithAssetReferences();
    const legacy = { name: "旧版工作流", version: 6, graph };
    const result = parseWorkflowShareFile(legacy);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.preview.legacy).toBe(true);
    expect(result.preview.name).toBe("旧版工作流");
    expect(result.preview.description).toBe("");
    expect(result.preview.version).toBe(6);
    expect(result.preview.exportedAt).toBeUndefined();
    expect(result.preview.nodeCount).toBe(3);
    expect(result.preview.edgeCount).toBe(0);
    expect(result.preview.assetReferences).toEqual(["asset-a", "asset-b", "asset-c"]);
    expect(result.preview.assetManifest).toEqual([]);
    expect(result.preview.warnings.some((warning) => warning.includes("旧版"))).toBe(true);
    expect(result.normalized).toEqual({ name: "旧版工作流", description: "", graph: GraphSchema.parse(graph) });
  });

  it("rejects unknown formats and unsupported or missing formatVersion", () => {
    const base = validExport();

    const wrongFormat = parseWorkflowShareFile({ ...base, format: "other.format" });
    expect(wrongFormat.ok).toBe(false);
    if (!wrongFormat.ok) {
      expect(wrongFormat.errors.join("\n")).toContain("other.format");
      expect(wrongFormat.errors.join("\n")).toContain(WORKFLOW_SHARE_FORMAT);
    }

    const wrongVersion = parseWorkflowShareFile({ ...base, formatVersion: 2 });
    expect(wrongVersion.ok).toBe(false);
    if (!wrongVersion.ok) {
      expect(wrongVersion.errors.join("\n")).toContain("版本");
      expect(wrongVersion.errors.join("\n")).toContain("2");
      expect(wrongVersion.errors.join("\n")).toContain("1");
    }

    const missingVersion = parseWorkflowShareFile({ ...base, formatVersion: undefined });
    expect(missingVersion.ok).toBe(false);
    if (!missingVersion.ok) expect(missingVersion.errors.join("\n")).toContain("formatVersion");

    const stringVersion = parseWorkflowShareFile({ ...base, formatVersion: "1" });
    expect(stringVersion.ok).toBe(false);
    if (!stringVersion.ok) expect(stringVersion.errors.join("\n")).toContain("formatVersion");
  });

  it("does not silently treat a new-shape document without format as legacy", () => {
    const { format: _format, formatVersion: _formatVersion, ...withoutFormat } = validExport();
    const result = parseWorkflowShareFile(withoutFormat);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join("\n")).toContain("format");
  });

  it("reports missing workflow/name/graph fields in readable Chinese with paths", () => {
    const missingWorkflow = parseWorkflowShareFile({
      format: WORKFLOW_SHARE_FORMAT,
      formatVersion: WORKFLOW_SHARE_FORMAT_VERSION
    });
    expect(missingWorkflow.ok).toBe(false);
    if (!missingWorkflow.ok) expect(missingWorkflow.errors.join("\n")).toContain("workflow");

    const missingName = parseWorkflowShareFile({
      ...validExport(),
      workflow: { ...validExport().workflow, name: undefined }
    });
    expect(missingName.ok).toBe(false);
    if (!missingName.ok) expect(missingName.errors.join("\n")).toContain("name");

    const blankName = parseWorkflowShareFile({
      ...validExport(),
      workflow: { ...validExport().workflow, name: "   " }
    });
    expect(blankName.ok).toBe(false);
    if (!blankName.ok) expect(blankName.errors.join("\n")).toContain("不能为空");

    const missingGraph = parseWorkflowShareFile({
      ...validExport(),
      workflow: { ...validExport().workflow, graph: undefined }
    });
    expect(missingGraph.ok).toBe(false);
    if (!missingGraph.ok) expect(missingGraph.errors.join("\n")).toContain("graph");
  });

  it("rejects overly long names and descriptions instead of truncating", () => {
    const base = validExport();
    const longName = parseWorkflowShareFile({
      ...base,
      workflow: { ...base.workflow, name: "名".repeat(101) }
    });
    expect(longName.ok).toBe(false);
    if (!longName.ok) {
      expect(longName.errors.join("\n")).toContain("name");
      expect(longName.errors.join("\n")).toContain("100");
    }

    const longDescription = parseWorkflowShareFile({
      ...base,
      workflow: { ...base.workflow, description: "描".repeat(501) }
    });
    expect(longDescription.ok).toBe(false);
    if (!longDescription.ok) {
      expect(longDescription.errors.join("\n")).toContain("description");
      expect(longDescription.errors.join("\n")).toContain("500");
    }

    const boundary = parseWorkflowShareFile({
      ...base,
      workflow: { ...base.workflow, name: "名".repeat(100), description: "描".repeat(500) }
    });
    expect(boundary.ok).toBe(true);
  });

  it("turns GraphSchema issues into readable Chinese errors that include the path", () => {
    const graph = createWorkflowGraph("text-to-video");
    const invalidNodeType = {
      ...graph,
      nodes: graph.nodes.map((node, index) =>
        index === 0 ? { ...node, type: "unknownNode" } : node
      )
    };
    const result = parseWorkflowShareFile({
      ...validExport(),
      workflow: { ...validExport().workflow, graph: invalidNodeType }
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join("\n")).toContain("nodes.0.type");
      expect(result.errors.join("\n")).toMatch(/取值|类型|允许|无效/);
    }

    const brokenEdge = {
      ...graph,
      edges: [...graph.edges, { id: "bad-edge", source: "missing-source", target: "output-1", targetHandle: "video" }]
    };
    const edgeResult = parseWorkflowShareFile({
      ...validExport(),
      workflow: { ...validExport().workflow, graph: brokenEdge }
    });
    expect(edgeResult.ok).toBe(false);
    if (!edgeResult.ok) {
      const joined = edgeResult.errors.join("\n");
      expect(joined).toContain("edges");
      expect(joined).toMatch(/不存在|missing/);
    }

    const cycleGraph = {
      nodes: [
        { id: "a", type: "video", position: { x: 0, y: 0 }, data: { label: "A", config: {} } },
        { id: "b", type: "stitch", position: { x: 0, y: 0 }, data: { label: "B", config: {} } }
      ],
      edges: [
        { id: "ab", source: "a", target: "b", targetHandle: "video", sourceHandle: "video" },
        { id: "ba", source: "b", target: "a", targetHandle: "prompt", sourceHandle: "video" }
      ]
    };
    const cycleResult = parseWorkflowShareFile({
      ...validExport(),
      workflow: { ...validExport().workflow, graph: cycleGraph }
    });
    expect(cycleResult.ok).toBe(false);
    if (!cycleResult.ok) expect(cycleResult.errors.join("\n")).toContain("循环");
  });

  it("rejects extreme graph sizes before attempting GraphSchema parsing", () => {
    const graph = createWorkflowGraph("blank");
    const tooManyNodes = {
      nodes: Array.from({ length: 2001 }, (_, index) => ({
        id: `node-${index}`,
        type: "prompt",
        position: { x: 0, y: 0 },
        data: { label: "x", config: {} }
      })),
      edges: []
    };
    const nodeResult = parseWorkflowShareFile({
      ...validExport(),
      workflow: { ...validExport().workflow, graph: tooManyNodes }
    });
    expect(nodeResult.ok).toBe(false);
    if (!nodeResult.ok) {
      expect(nodeResult.errors.join("\n")).toContain("2001");
      expect(nodeResult.errors.join("\n")).toContain("2000");
    }

    const tooManyEdges = {
      nodes: graph.nodes,
      edges: Array.from({ length: 5001 }, (_, index) => ({
        id: `edge-${index}`,
        source: "a",
        target: "b"
      }))
    };
    const edgeResult = parseWorkflowShareFile({
      ...validExport(),
      workflow: { ...validExport().workflow, graph: tooManyEdges }
    });
    expect(edgeResult.ok).toBe(false);
    if (!edgeResult.ok) {
      expect(edgeResult.errors.join("\n")).toContain("5001");
      expect(edgeResult.errors.join("\n")).toContain("5000");
    }
  });

  it("also surfaces the existing GraphSchema node/edge caps as Chinese errors", () => {
    const tooManyForSchema = {
      nodes: Array.from({ length: 301 }, (_, index) => ({
        id: `node-${index}`,
        type: "prompt",
        position: { x: 0, y: 0 },
        data: { label: "x", config: {} }
      })),
      edges: []
    };
    const result = parseWorkflowShareFile({
      ...validExport(),
      workflow: { ...validExport().workflow, graph: tooManyForSchema }
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join("\n")).toContain("nodes");
      expect(result.errors.join("\n")).toContain("300");
    }
  });

  it("filters manifest entries to referenced assets and warns about mismatches or invalid entries", () => {
    const graph = graphWithAssetReferences();
    const base = createWorkflowExport({
      name: "清单测试",
      description: "",
      graph,
      assets: ASSET_INPUTS
    });
    const result = parseWorkflowShareFile({
      ...base,
      referencedAssetIds: ["asset-a"],
      assets: [
        ...base.assets,
        { id: "asset-not-referenced", name: "未引用", kind: "video", mimeType: "video/mp4" },
        { id: "", name: "坏条目" },
        null
      ]
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.preview.assetReferences).toEqual(["asset-a", "asset-b", "asset-c"]);
    expect(result.preview.assetManifest.map((asset) => asset.id)).toEqual(["asset-a", "asset-b"]);
    expect(Object.keys(result.preview.assetManifest[0])).toEqual(["id", "name", "kind"]);
    expect(result.preview.warnings.some((warning) => warning.includes("referencedAssetIds"))).toBe(true);
    expect(result.preview.warnings.some((warning) => warning.includes("素材清单"))).toBe(true);
  });

  it("allows a reference with no manifest entry and reports missing metadata only as a preview gap", () => {
    const base = validExport();
    const graph = graphWithAssetReferences();
    const result = parseWorkflowShareFile({
      ...base,
      workflow: { ...base.workflow, graph },
      referencedAssetIds: ["asset-a", "asset-b", "asset-c"],
      assets: [ASSET_INPUTS[0]]
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.preview.assetReferences).toEqual(["asset-a", "asset-b", "asset-c"]);
    expect(result.preview.assetManifest).toEqual([{ id: "asset-b", name: "参考图.png", kind: "image" }]);
    expect(result.preview.warnings).toEqual([]);
  });

  it("rejects malformed non-object inputs and empty files without throwing", () => {
    for (const input of [null, undefined, "text", 42, [], {}]) {
      const result = parseWorkflowShareFile(input);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors.length).toBeGreaterThan(0);
        expect(result.errors.join("\n")).toMatch(/导入内容|缺少/);
      }
    }

    expect(parseWorkflowShareJson("").ok).toBe(false);
    expect(parseWorkflowShareJson("   \n ").ok).toBe(false);
    const malformed = parseWorkflowShareJson('{"format": "novaflow.workflow", ');
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) {
      expect(malformed.errors.join("\n")).toContain("JSON 解析失败");
      expect(malformed.errors.join("\n")).toContain("JSON");
    }
  });

  it("validates version, exportedAt, reference arrays, and manifest container types", () => {
    const base = validExport();
    for (const version of [0, -2, 1.5, "3", null]) {
      const result = parseWorkflowShareFile({
        ...base,
        workflow: { ...base.workflow, version }
      });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.errors.join("\n")).toContain("version");
    }

    for (const exportedAt of ["not-a-date", 123, ""]) {
      const result = parseWorkflowShareFile({ ...base, exportedAt });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.errors.join("\n")).toContain("exportedAt");
    }

    for (const referencedAssetIds of ["asset-a", ["ok", 42], [""]]) {
      const result = parseWorkflowShareFile({ ...base, referencedAssetIds });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.errors.join("\n")).toContain("referencedAssetIds");
    }

    for (const assets of [{}, "none"]) {
      const result = parseWorkflowShareFile({ ...base, assets });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.errors.join("\n")).toContain("assets");
    }
  });
});
