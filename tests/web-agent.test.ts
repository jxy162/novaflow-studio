import { beforeAll, describe, expect, it } from "vitest";
import { FakeToolCallingModel } from "langchain";
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import type { SessionUser } from "@/lib/auth";
import { HttpError } from "@/lib/http";
import { GraphSchema, createWorkflowGraph } from "@/lib/workflow";
import type { WorkflowGraph } from "@/lib/types";
import { AGENT_TOOLS } from "@/lib/agent/tool-registry";
import { applyWorkflowOperations } from "@/lib/agent/workflow-ops";
import {
  AGENT_WEB_READONLY_TOOL_NAMES,
  AgentProposalSchema,
  AgentSolutionDraftSchema,
  buildAgentRetryPrompt,
  buildAgentSystemPrompt,
  buildConversationTitle,
  composeAgentMessageContent,
  createWebAgentTools,
  describeAgentInvocationError,
  extractAgentUsage,
  formatAgentToolOutput,
  formatGraphForPrompt,
  getWebAgentReadOnlyToolDefinitions,
  graphFingerprint,
  runAgentProposalAttempts,
  runAgentProposalGeneration,
  selectAgentAssetReferences,
  serializeAgentConversation,
  serializeAgentMessage,
  serializeAgentSolution,
  sumAgentUsage,
  validateAgentProposalDrafts,
  type AgentConversationInvoker,
  type AgentSolutionDraft
} from "@/lib/agent/web-agent";

beforeAll(() => {
  process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:5432/test";
  process.env.AUTH_SECRET = "test-secret-that-is-at-least-32-characters-long";
  process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
});

const actor: SessionUser = {
  id: "11111111-1111-4111-8111-111111111111",
  username: "tester",
  email: null,
  name: "Tester",
  role: "user"
};

const baseGraph = createWorkflowGraph("text-to-video");

function makeDraft(options: {
  title: string;
  model?: string;
  duration?: number;
  promptText?: string;
  layout?: boolean;
}): AgentSolutionDraft {
  const operations: AgentSolutionDraft["operations"] = [
    {
      type: "update_node",
      nodeId: "video-1",
      config: {
        providerId: "prov-1",
        model: options.model ?? "video-fast",
        duration: options.duration ?? 5,
        prompt: "cinematic shot"
      }
    }
  ];
  if (options.promptText !== undefined) {
    operations.push({ type: "update_node", nodeId: "prompt-1", config: { text: options.promptText } });
  }
  if (options.layout) operations.push({ type: "auto_layout" });
  return {
    title: options.title,
    summary: `关于「${options.title}」的方案说明`,
    highlights: ["保留现有节点", "直接可应用"],
    operations
  };
}

const draftA = makeDraft({ title: "快节奏主镜头", model: "video-fast", duration: 5, layout: true });
const draftB = makeDraft({ title: "电影感慢镜头", model: "video-cinema", duration: 8, promptText: "slow cinematic shot" });
const draftC = makeDraft({ title: "三段式叙事", model: "video-story", duration: 12, promptText: "three shots story" });
// Same semantic graph as draftA (auto_layout only moves nodes; title differs).
const draftDuplicateOfA: AgentSolutionDraft = {
  ...draftA,
  title: "只是换了标题的重复方案",
  operations: draftA.operations.filter((operation) => operation.type !== "auto_layout")
};
const draftBadOps: AgentSolutionDraft = {
  title: "端口不存在的方案",
  summary: "这个方案会失败",
  highlights: ["无效端口"],
  operations: [
    { type: "connect", source: "prompt-1", sourceHandle: "text", target: "video-1", targetHandle: "no-such-port" }
  ]
};

function proposal(reply: string, solutions: unknown[]) {
  return { reply, solutions };
}

/* -------------------------------------------------------------------------- */

describe("AgentProposalSchema / AgentSolutionDraftSchema", () => {
  it("accepts a well-formed proposal with 2–3 solutions", () => {
    const parsed = AgentProposalSchema.parse(proposal("这是回复", [draftA, draftB, draftC]));
    expect(parsed.solutions).toHaveLength(3);
    expect(parsed.reply).toBe("这是回复");
    const draft = AgentSolutionDraftSchema.parse(draftA);
    expect(draft.title).toBe("快节奏主镜头");
    expect(draft.operations).toHaveLength(2);
  });

  it("rejects fewer than 2 or more than 3 solutions", () => {
    expect(AgentProposalSchema.safeParse(proposal("x", [draftA])).success).toBe(false);
    expect(AgentProposalSchema.safeParse(proposal("x", [draftA, draftB, draftC, draftA])).success).toBe(false);
    expect(AgentProposalSchema.safeParse(proposal("x", [])).success).toBe(false);
    expect(AgentProposalSchema.safeParse({ reply: "x" }).success).toBe(false);
  });

  it("rejects empty/invalid operations and unknown node types", () => {
    expect(
      AgentSolutionDraftSchema.safeParse({ ...draftA, operations: [] }).success
    ).toBe(false);
    expect(
      AgentSolutionDraftSchema.safeParse({
        ...draftA,
        operations: [{ type: "rename_everything", nodeId: "video-1" }]
      }).success
    ).toBe(false);
    expect(
      AgentSolutionDraftSchema.safeParse({
        ...draftA,
        operations: [{ type: "add_node", nodeType: "quantumNode" }]
      }).success
    ).toBe(false);
    expect(
      AgentSolutionDraftSchema.safeParse({ ...draftA, title: "   " }).success
    ).toBe(false);
    expect(
      AgentSolutionDraftSchema.safeParse({ ...draftA, title: "标".repeat(81) }).success
    ).toBe(false);
    expect(
      AgentSolutionDraftSchema.safeParse({ ...draftA, highlights: [] }).success
    ).toBe(false);
    expect(
      AgentSolutionDraftSchema.safeParse({ ...draftA, highlights: ["亮".repeat(181)] }).success
    ).toBe(false);
    expect(
      AgentSolutionDraftSchema.safeParse({ ...draftA, summary: "" }).success
    ).toBe(false);
  });

  it("rejects a reply longer than 1500 characters and trims text", () => {
    expect(AgentProposalSchema.safeParse(proposal("回".repeat(1501), [draftA, draftB])).success).toBe(false);
    const parsed = AgentSolutionDraftSchema.parse({ ...draftA, title: "  带空格的标题  " });
    expect(parsed.title).toBe("带空格的标题");
  });

  it("registers a deterministic extract-* title for structured output", () => {
    const meta = (AgentProposalSchema as unknown as { meta?: () => { title?: string } }).meta?.();
    expect(meta?.title).toBe("extract-agent-proposal");
  });
});

describe("graphFingerprint", () => {
  it("ignores positions, labels, edge ids and ordering", () => {
    const variant: WorkflowGraph = {
      nodes: [...baseGraph.nodes]
        .reverse()
        .map((node, index) => ({
          ...node,
          position: { x: index * 999, y: index * 37 },
          data: { ...node.data, label: `${node.data.label}-renamed` }
        })),
      edges: [...baseGraph.edges]
        .reverse()
        .map((edge, index) => ({ ...edge, id: `renamed-edge-${index}` }))
    };
    expect(graphFingerprint(baseGraph)).toBe(graphFingerprint(variant));
  });

  it("detects config and connection changes", () => {
    const changedConfig = structuredClone(baseGraph);
    changedConfig.nodes.find((node) => node.id === "video-1")!.data.config.duration = 99;
    expect(graphFingerprint(baseGraph)).not.toBe(graphFingerprint(changedConfig));

    const changedEdges = structuredClone(baseGraph);
    changedEdges.edges = changedEdges.edges.slice(0, 1);
    expect(graphFingerprint(baseGraph)).not.toBe(graphFingerprint(changedEdges));
  });
});

describe("validateAgentProposalDrafts", () => {
  it("applies every draft to the shared base graph, dedupes identical results and reports failures", () => {
    const before = structuredClone(baseGraph);
    const { solutions, failures } = validateAgentProposalDrafts(baseGraph, [
      draftA,
      draftB,
      draftDuplicateOfA,
      draftBadOps
    ]);

    // Base graph is never mutated.
    expect(baseGraph).toEqual(before);

    expect(solutions.map((solution) => solution.title)).toEqual(["快节奏主镜头", "电影感慢镜头"]);
    expect(solutions.map((solution) => solution.ordinal)).toEqual([0, 1]);
    expect(solutions.map((solution) => solution.draftIndex)).toEqual([0, 1]);

    // Both graphs must equal the result of applying that draft to the *base* graph.
    expect(solutions[0].graph).toEqual(applyWorkflowOperations(baseGraph, draftA.operations).graph);
    expect(solutions[1].graph).toEqual(applyWorkflowOperations(baseGraph, draftB.operations).graph);
    expect(solutions[0].graph.nodes.find((node) => node.id === "video-1")!.data.config.model).toBe("video-fast");
    expect(solutions[1].graph.nodes.find((node) => node.id === "video-1")!.data.config.model).toBe("video-cinema");
    // draftB is based on the base graph, not on draftA's result.
    expect(solutions[1].graph.nodes.find((node) => node.id === "video-1")!.data.config.duration).toBe(8);
    expect(GraphSchema.safeParse(solutions[0].graph).success).toBe(true);
    expect(solutions[0].appliedSummary.length).toBeGreaterThan(0);

    const duplicate = failures.find((failure) => failure.reason === "duplicate");
    expect(duplicate).toMatchObject({ attempt: 1, draftIndex: 2, title: "只是换了标题的重复方案" });
    const bad = failures.find((failure) => failure.reason === "operations");
    expect(bad).toMatchObject({ attempt: 1, draftIndex: 3, title: "端口不存在的方案" });
    expect(bad?.error).toContain("no-such-port");
    expect(failures).toHaveLength(2);
  });

  it("reports malformed drafts without throwing", () => {
    const { solutions, failures } = validateAgentProposalDrafts(baseGraph, [
      { ...draftA, title: "" } as unknown as AgentSolutionDraft,
      draftB
    ]);
    expect(solutions).toHaveLength(1);
    expect(failures[0]).toMatchObject({ draftIndex: 0, reason: "draft" });
  });

  it("caps accepted solutions at maxSolutions and labels extra drafts", () => {
    const extraValid = makeDraft({ title: "第四个方案", model: "video-extra", duration: 15, promptText: "extra" });
    const { solutions, failures } = validateAgentProposalDrafts(
      baseGraph,
      [draftA, draftB, draftC, extraValid],
      { maxSolutions: 3 }
    );
    expect(solutions).toHaveLength(3);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ draftIndex: 3, reason: "limit" });
  });

  it("treats an operations no-op as a duplicate when the final graph is unchanged", () => {
    const noopDraft: AgentSolutionDraft = {
      title: "无变化方案",
      summary: "只更新了不存在的字段值之外的相同配置",
      highlights: ["与基线相同"],
      operations: [{ type: "update_node", nodeId: "video-1", config: { prompt: "" } }]
    };
    const { solutions } = validateAgentProposalDrafts(baseGraph, [draftA, { ...draftA, title: "另一个" }, noopDraft]);
    // 1: draftA; 2: duplicate of draftA; 3: noop is not equal to draftA (base config), so still valid.
    expect(solutions).toHaveLength(2);
    expect(solutions[1].title).toBe("无变化方案");
  });
});

describe("selectAgentAssetReferences", () => {
  const availableAssets = [
    { id: "asset-a1", name: "产品主图.png", kind: "image" },
    { id: "asset-a2", name: "背景音乐.mp3", kind: "audio" },
    { id: "asset-a3", name: "logo", kind: "image" },
    { id: "asset-a4", name: "Product Shot", kind: "image" },
    { id: "asset-a5", name: "A", kind: "image" },
    { id: "asset-a6", name: "未提及的素材", kind: "video" }
  ];

  it("orders explicit ids, graph assetIds and requirement matches, deduping across sources", () => {
    const graph = structuredClone(baseGraph);
    graph.nodes.push({
      id: "image-1",
      type: "imageInput",
      position: { x: 0, y: 0 },
      data: { label: "参考图", config: { assetId: "asset-a4", url: "" } }
    });
    const references = selectAgentAssetReferences({
      requirement: "请用产品主图作为首帧，参考 Product Shot，配乐用背景音乐.mp3；asset-a3 也要用。",
      baseGraph: graph,
      requestedAssetIds: ["asset-a5", "asset-a1"],
      availableAssets
    });
    expect(references.map((item) => item.assetId)).toEqual(["asset-a5", "asset-a1", "asset-a4", "asset-a2"]);
    expect(references.map((item) => item.reason)).toEqual(["requested", "requested", "graph", "requirement"]);
    // asset-a3 is mentioned by id but the cap of 4 was already reached.
  });

  it("matches by id or name case-insensitively and caps at 4 by default", () => {
    const allMatch = selectAgentAssetReferences({
      requirement: "产品主图.png / 背景音乐.mp3 / logo / product shot / asset-a5 / asset-a6",
      availableAssets
    });
    expect(allMatch).toHaveLength(4);
    expect(allMatch.every((item) => item.reason === "requirement")).toBe(true);
    expect(allMatch.map((item) => item.assetId)).toEqual(["asset-a1", "asset-a2", "asset-a3", "asset-a4"]);

    const byId = selectAgentAssetReferences({ requirement: "用 asset-a6 做背景", availableAssets });
    expect(byId.map((item) => item.assetId)).toEqual(["asset-a6"]);
  });

  it("does not match very short or empty asset names, and handles missing inputs", () => {
    expect(selectAgentAssetReferences({ requirement: "A", availableAssets })).toEqual([]);
    expect(selectAgentAssetReferences({ requirement: "没有任何素材", availableAssets })).toEqual([]);
    expect(selectAgentAssetReferences({ requirement: "", availableAssets: [] })).toEqual([]);
    expect(
      selectAgentAssetReferences({ requirement: "需求", availableAssets, requestedAssetIds: ["  ", "asset-x", "asset-x"] })
    ).toEqual([{ assetId: "asset-x", reason: "requested" }]);
  });
});

describe("composeAgentMessageContent", () => {
  const inspectedAsset = {
    id: "asset-a1",
    kind: "image" as const,
    name: "产品主图.png",
    mimeType: "image/png",
    sizeBytes: 1234,
    width: 1024,
    height: 768,
    durationSeconds: null,
    source: "upload",
    storagePath: "uploads/x.png",
    metadata: {},
    images: [],
    notes: ["由测试构造"]
  };
  const attachments = {
    images: [
      { mimeType: "image/jpeg", dataBase64: "QUFB", label: "产品主图.png · image-preview", assetId: "asset-a1", assetName: "产品主图.png" },
      { mimeType: "image/jpeg", dataBase64: "QkJC", label: "产品主图.png · frame-2", assetId: "asset-a1", assetName: "产品主图.png" },
      { mimeType: "image/png", dataBase64: "Q0ND", label: "extra", assetId: "asset-a2", assetName: "另一个素材.png" }
    ],
    audio: [
      { mimeType: "audio/mpeg", dataBase64: "RERERC==", label: "背景音乐 · audio-track", assetId: "asset-a3", assetName: "背景音乐.mp3" }
    ],
    inspected: [inspectedAsset]
  };

  it("builds text + image_url + audio blocks for vision/audio capable models", () => {
    const composed = composeAgentMessageContent({
      requirement: "请基于产品主图生成一个电影感镜头",
      workflowId: "wf-1",
      baseVersion: 3,
      attachments,
      supportsVision: true,
      supportsAudio: true,
      maxImages: 8
    });
    expect(composed.attachedImageCount).toBe(3);
    expect(composed.attachedAudioCount).toBe(1);
    expect(Array.isArray(composed.content)).toBe(true);
    const blocks = composed.content as Array<Record<string, any>>;
    expect(blocks).toHaveLength(5);
    expect(blocks[0]).toMatchObject({ type: "text" });
    expect(blocks[0].text).toContain("请基于产品主图生成一个电影感镜头");
    expect(blocks[0].text).toContain("asset-a1");
    expect(blocks[0].text).toContain("产品主图.png");
    expect(blocks[0].text).toContain("baseVersion: 3");
    expect(blocks[1]).toEqual({ type: "image_url", image_url: { url: "data:image/jpeg;base64,QUFB" } });
    expect(blocks[2]).toEqual({ type: "image_url", image_url: { url: "data:image/jpeg;base64,QkJC" } });
    expect(blocks[3]).toEqual({ type: "image_url", image_url: { url: "data:image/png;base64,Q0ND" } });
    expect(blocks[4]).toEqual({ type: "audio", source_type: "base64", mime_type: "audio/mpeg", data: "RERERC==" });
    expect(composed.attachmentSummaries).toEqual([
      {
        assetId: "asset-a1",
        assetName: "产品主图.png",
        kind: "image",
        mimeType: "image/png",
        width: 1024,
        height: 768,
        durationSeconds: null,
        attachedImages: 2,
        attachedAudio: false,
        notes: ["由测试构造"]
      }
    ]);
  });

  it("never attaches image/audio blocks when the model does not support them", () => {
    const composed = composeAgentMessageContent({
      requirement: "需求",
      workflowId: "wf-1",
      baseVersion: 1,
      attachments,
      supportsVision: false,
      supportsAudio: false
    });
    expect(typeof composed.content).toBe("string");
    expect(composed.content).not.toContain("data:image");
    expect(composed.attachedImageCount).toBe(0);
    expect(composed.attachedAudioCount).toBe(0);
    expect(composed.text).toContain("不支持");
    expect(composed.text).toContain("未附加");
    expect(composed.attachmentSummaries[0].attachedImages).toBe(0);
    expect(composed.attachmentSummaries[0].attachedAudio).toBe(false);
  });

  it("caps the number of attached images and audio independently", () => {
    const visionOnly = composeAgentMessageContent({
      requirement: "需求",
      workflowId: "wf-1",
      baseVersion: 1,
      attachments,
      supportsVision: true,
      supportsAudio: false,
      maxImages: 2
    });
    const blocks = visionOnly.content as Array<Record<string, any>>;
    expect(blocks.filter((block) => block.type === "image_url")).toHaveLength(2);
    expect(blocks.some((block) => block.type === "audio")).toBe(false);
    expect(visionOnly.attachedImageCount).toBe(2);
    expect(visionOnly.attachedAudioCount).toBe(0);
    expect(visionOnly.attachmentSummaries[0].attachedImages).toBe(2);
  });

  it("returns plain text without attachments and mentions skipped ids", () => {
    const composed = composeAgentMessageContent({
      requirement: "只要文本",
      workflowId: "wf-1",
      baseVersion: 2,
      attachments: null,
      supportsVision: true,
      supportsAudio: true,
      skippedAssetIds: ["missing-1"]
    });
    expect(typeof composed.content).toBe("string");
    expect(composed.text).toContain("未发现");
    expect(composed.text).toContain("missing-1");
    expect(composed.attachmentSummaries).toEqual([]);
  });
});

describe("extractAgentUsage / sumAgentUsage", () => {
  it("reads usage_metadata from the last AI message that has it", () => {
    const usage = extractAgentUsage([
      new HumanMessage("hi"),
      new AIMessage({ content: "", usage_metadata: { input_tokens: 100, output_tokens: 20, total_tokens: 120 } }),
      new AIMessage({ content: "Returning structured response" })
    ]);
    expect(usage).toEqual({ inputTokens: 100, outputTokens: 20, totalTokens: 120 });
  });

  it("falls back to response_metadata.tokenUsage / usage", () => {
    expect(
      extractAgentUsage([
        {
          response_metadata: { tokenUsage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } }
        }
      ])
    ).toEqual({ inputTokens: 10, outputTokens: 5, totalTokens: 15 });
    expect(
      extractAgentUsage([{ response_metadata: { usage: { input_tokens: 7, output_tokens: 3 } } }])
    ).toEqual({ inputTokens: 7, outputTokens: 3, totalTokens: 10 });
    expect(extractAgentUsage([{ response_metadata: {} }, new HumanMessage("x")])).toEqual({});
    expect(extractAgentUsage([])).toEqual({});
  });

  it("sums usage across attempts", () => {
    expect(
      sumAgentUsage(
        { inputTokens: 10, outputTokens: 2, totalTokens: 12 },
        { inputTokens: 20, outputTokens: 3, totalTokens: 23 },
        {}
      )
    ).toEqual({ inputTokens: 30, outputTokens: 5, totalTokens: 35 });
    expect(sumAgentUsage({}, {})).toEqual({});
  });
});

describe("read-only tool boundary", () => {
  it("exposes exactly the read-only allow-list and no write/execute tool", () => {
    const definitions = getWebAgentReadOnlyToolDefinitions();
    expect(definitions.map((definition) => definition.name)).toEqual([...AGENT_WEB_READONLY_TOOL_NAMES]);
    expect(AGENT_WEB_READONLY_TOOL_NAMES).toHaveLength(10);
    expect(definitions.every((definition) => definition.effect === "read")).toBe(true);

    const writeOrExecute = AGENT_TOOLS.filter((definition) => definition.effect !== "read");
    expect(writeOrExecute.length).toBeGreaterThan(0);
    expect(writeOrExecute.some((definition) => definition.name === "patch_workflow")).toBe(true);
    expect(writeOrExecute.some((definition) => definition.name === "start_run")).toBe(true);

    const tools = createWebAgentTools(actor);
    expect(tools.map((item) => item.name)).toEqual([...AGENT_WEB_READONLY_TOOL_NAMES]);
    for (const forbidden of writeOrExecute) {
      expect(tools.some((item) => item.name === forbidden.name)).toBe(false);
    }
  });

  it("actually runs a read-only tool (get_node_catalog) and returns its text", async () => {
    const tools = createWebAgentTools(actor);
    const catalog = tools.find((item) => item.name === "get_node_catalog");
    expect(catalog).toBeDefined();
    const output = await catalog!.invoke({});
    expect(typeof output).toBe("string");
    expect(output).toContain("prompt");
    expect(output).toContain("video");
    expect(output).toContain("templates");
  });

  it("turns tool failures into readable text and notes dropped image blocks", () => {
    expect(
      formatAgentToolOutput({ text: "{\"ok\":true}", images: [{ mimeType: "image/jpeg", dataBase64: "", label: "x" }] })
    ).toContain("未包含图片二进制");
    expect(formatAgentToolOutput({ text: "plain", audio: { mimeType: "audio/mpeg", dataBase64: "", label: "a" } })).toContain(
      "未包含音频二进制"
    );
    expect(formatAgentToolOutput({ text: "plain" })).toBe("plain");
  });
});

describe("prompt builders", () => {
  const providers = [
    {
      id: "prov-1",
      name: "Video Provider",
      kind: "video",
      isDefault: true,
      hasSecret: true,
      notes: "默认视频服务",
      models: [{ id: "video-fast", name: "Fast", mode: "text-to-video", recommended: true }]
    }
  ];

  it("includes workflow graph, configured providers and read-only rules", () => {
    const prompt = buildAgentSystemPrompt({
      workflow: { id: "wf-1", name: "主工作流", description: "说明" },
      baseVersion: 4,
      baseGraph,
      providers,
      supportsVision: false,
      supportsAudio: false
    });
    expect(prompt).toContain("wf-1");
    expect(prompt).toContain("主工作流");
    expect(prompt).toContain("v4");
    expect(prompt).toContain('"video-1"');
    expect(prompt).toContain("prov-1");
    expect(prompt).toContain("video-fast");
    expect(prompt).toContain("get_node_catalog");
    expect(prompt).toContain("2–3 个");
    expect(prompt).toContain("auto_layout");
    expect(prompt).toContain("只读");
    expect(prompt).toContain("不支持视觉");
    // No write/execute tool names are advertised to the model.
    for (const definition of AGENT_TOOLS) {
      if (definition.effect === "read") continue;
      expect(prompt).not.toContain(definition.name);
    }
    // Secrets never enter the prompt: providers only carry a hasSecret flag.
    expect(prompt).not.toContain("apiKey");
  });

  it("switches to a graph summary + get_workflow instruction when the graph is huge", () => {
    const huge: WorkflowGraph = {
      nodes: Array.from({ length: 1200 }, (_, index) => ({
        id: `node-${index}`,
        type: "prompt" as const,
        position: { x: index, y: index },
        data: { label: `节点 ${index}`, config: { text: "x".repeat(40) } }
      })),
      edges: []
    };
    const formatted = formatGraphForPrompt(huge);
    expect(formatted.mode).toBe("summary");
    expect(formatted.note).toContain("get_workflow");
    expect(formatted.text.length).toBeLessThan(40_000);
    const prompt = buildAgentSystemPrompt({
      workflow: { id: "wf-1", name: "大图" },
      baseVersion: 1,
      baseGraph: huge,
      providers: [],
      supportsVision: true,
      supportsAudio: true
    });
    expect(prompt).toContain("get_workflow");
    expect(prompt).toContain("支持视觉");
  });

  it("describes retry feedback with valid count and failure reasons", () => {
    const retry = buildAgentRetryPrompt({
      validCount: 1,
      failures: [
        { title: "坏方案", error: "目标节点 video-1 没有输入端口 no-such-port" },
        { draftIndex: -1, error: "结构化输出不符合 schema" } as unknown as { title?: string; error: string }
      ]
    });
    expect(retry).toContain("有效方案为 1 个");
    expect(retry).toContain("至少需要 2 个");
    expect(retry).toContain("坏方案");
    expect(retry).toContain("no-such-port");
    expect(retry).toContain("结构化输出不符合 schema");
    expect(retry).toContain("2–3 个方案");
  });

  it("builds a <=80 char conversation title from the requirement", () => {
    expect(buildConversationTitle("  做 一个\n 春节 短视频  ")).toBe("做 一个 春节 短视频");
    expect(buildConversationTitle("字".repeat(100))).toHaveLength(80);
    expect(buildConversationTitle("   ")).toBe("未命名对话");
  });
});

describe("runAgentProposalAttempts (injected invoker, no DB / no network)", () => {
  function invokeRecorder(responses: Array<unknown | Error>) {
    const calls: BaseMessage[][] = [];
    const invoke: AgentConversationInvoker = async (messages) => {
      calls.push(messages);
      const response = responses[calls.length - 1];
      if (response instanceof Error) throw response;
      return { messages, structuredResponse: response };
    };
    return { calls, invoke };
  }

  it("accepts the first attempt when it yields at least 2 valid solutions", async () => {
    const { calls, invoke } = invokeRecorder([proposal("第一次回复", [draftA, draftB])]);
    const result = await runAgentProposalAttempts({
      baseGraph,
      invoke,
      initialMessages: [new HumanMessage("需求")],
      maxAttempts: 2
    });
    expect(calls).toHaveLength(1);
    expect(result.attempts).toBe(1);
    expect(result.retried).toBe(false);
    expect(result.reply).toBe("第一次回复");
    expect(result.solutions.map((solution) => solution.title)).toEqual(["快节奏主镜头", "电影感慢镜头"]);
    expect(result.failures).toEqual([]);
  });

  it("retries once with feedback when only 1 solution survived, and uses the retry result", async () => {
    const { calls, invoke } = invokeRecorder([
      proposal("第一次回复", [draftA, draftBadOps]),
      proposal("第二次回复", [draftB, draftC])
    ]);
    const result = await runAgentProposalAttempts({
      baseGraph,
      invoke,
      initialMessages: [new HumanMessage("需求")],
      maxAttempts: 2
    });
    expect(calls).toHaveLength(2);
    expect(result.attempts).toBe(2);
    expect(result.retried).toBe(true);
    expect(result.reply).toBe("第二次回复");
    expect(result.solutions.map((solution) => solution.title)).toEqual(["电影感慢镜头", "三段式叙事"]);
    expect(result.solutions.map((solution) => solution.ordinal)).toEqual([0, 1]);

    const retryMessage = calls[1][calls[1].length - 1];
    expect(retryMessage).toBeInstanceOf(HumanMessage);
    expect(String(retryMessage.content)).toContain("有效方案为 1 个");
    expect(String(retryMessage.content)).toContain("no-such-port");
    expect(result.failures.map((failure) => failure.attempt)).toContain(1);
  });

  it("returns a single valid solution when the retry also yields only one", async () => {
    const { calls, invoke } = invokeRecorder([
      proposal("第一次回复", [draftA, draftBadOps]),
      proposal("第二次回复", [draftB, draftBadOps])
    ]);
    const result = await runAgentProposalAttempts({
      baseGraph,
      invoke,
      initialMessages: [new HumanMessage("需求")],
      maxAttempts: 2
    });
    expect(calls).toHaveLength(2);
    expect(result.solutions).toHaveLength(1);
    expect(result.solutions[0].title).toBe("电影感慢镜头");
    expect(result.retried).toBe(true);
    expect(result.attempts).toBe(2);
  });

  it("recovers with one solution from the first attempt when the retry request fails", async () => {
    const firstMessages = [
      new HumanMessage("需求"),
      new AIMessage({ content: "", usage_metadata: { input_tokens: 10, output_tokens: 2, total_tokens: 12 } })
    ] as BaseMessage[];
    let callCount = 0;
    const invoke: AgentConversationInvoker = async () => {
      callCount += 1;
      if (callCount === 1) {
        return { messages: firstMessages, structuredResponse: proposal("第一次回复", [draftA, draftBadOps]) };
      }
      throw Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
    };
    const result = await runAgentProposalAttempts({
      baseGraph,
      invoke,
      initialMessages: [new HumanMessage("需求")],
      maxAttempts: 2
    });
    expect(callCount).toBe(2);
    expect(result.solutions).toHaveLength(1);
    expect(result.solutions[0].title).toBe("快节奏主镜头");
    expect(result.reply).toBe("第一次回复");
    expect(result.retried).toBe(true);
    expect(result.warnings.join("")).toContain("补充生成调用失败");
    expect(result.usage).toEqual({ inputTokens: 10, outputTokens: 2, totalTokens: 12 });
  });

  it("sums usage across both attempts", async () => {
    const firstMessages = [
      new HumanMessage("需求"),
      new AIMessage({ content: "", usage_metadata: { input_tokens: 10, output_tokens: 2, total_tokens: 12 } })
    ] as BaseMessage[];
    const secondMessages = [
      new HumanMessage("需求"),
      new AIMessage({ content: "", usage_metadata: { input_tokens: 20, output_tokens: 3, total_tokens: 23 } })
    ] as BaseMessage[];
    let callCount = 0;
    const invoke: AgentConversationInvoker = async (messages) => {
      callCount += 1;
      if (callCount === 1) {
        return { messages: firstMessages, structuredResponse: proposal("第一次回复", [draftA, draftBadOps]) };
      }
      return { messages: [...messages, ...secondMessages], structuredResponse: proposal("第二次回复", [draftB, draftC]) };
    };
    const result = await runAgentProposalAttempts({
      baseGraph,
      invoke,
      initialMessages: [new HumanMessage("需求")],
      maxAttempts: 2
    });
    expect(result.usage).toEqual({ inputTokens: 30, outputTokens: 5, totalTokens: 35 });
  });

  it("throws a readable HttpError when no attempt yields a valid solution", async () => {
    const { calls, invoke } = invokeRecorder([
      proposal("第一次回复", [draftBadOps, draftBadOps]),
      { reply: "没有 solutions", solutions: [draftA] }
    ]);
    await expect(
      runAgentProposalAttempts({
        baseGraph,
        invoke,
        initialMessages: [new HumanMessage("需求")],
        maxAttempts: 2
      })
    ).rejects.toMatchObject({ status: 502, message: expect.stringContaining("未能生成") });
    expect(calls).toHaveLength(2);
  });

  it("does not retry when maxAttempts is 1: a single valid solution is still returned, zero valid throws", async () => {
    const { calls, invoke } = invokeRecorder([proposal("只有一次", [draftA, draftBadOps])]);
    const single = await runAgentProposalAttempts({
      baseGraph,
      invoke,
      initialMessages: [new HumanMessage("需求")],
      maxAttempts: 1
    });
    expect(single.solutions).toHaveLength(1);
    expect(single.retried).toBe(false);
    expect(single.attempts).toBe(1);
    expect(calls).toHaveLength(1);

    const none = invokeRecorder([proposal("没有有效方案", [draftBadOps, draftBadOps])]);
    await expect(
      runAgentProposalAttempts({
        baseGraph,
        invoke: none.invoke,
        initialMessages: [new HumanMessage("需求")],
        maxAttempts: 1
      })
    ).rejects.toBeInstanceOf(HttpError);
    expect(none.calls).toHaveLength(1);
  });

  it("propagates invocation failures", async () => {
    const failing: AgentConversationInvoker = async () => {
      throw new Error("provider down");
    };
    await expect(
      runAgentProposalAttempts({
        baseGraph,
        invoke: failing,
        initialMessages: [new HumanMessage("需求")],
        maxAttempts: 2
      })
    ).rejects.toThrow("provider down");
  });
});

describe("runAgentProposalGeneration with FakeToolCallingModel + real read-only tools", () => {
  function makeModel(responses: Array<{ name: string; args: Record<string, unknown> }[]>) {
    return new FakeToolCallingModel({
      toolCalls: responses.map((calls) => calls.map((call) => ({ ...call, type: "tool_call" as const })))
    });
  }

  it("runs a read-only tool call, then returns structured solutions", async () => {
    const model = makeModel([
      [{ name: "get_node_catalog", args: {} }],
      [{ name: "extract-agent-proposal", args: proposal("基于目录生成的方案", [draftA, draftB]) }]
    ]);
    const result = await runAgentProposalGeneration({
      model,
      tools: createWebAgentTools(actor),
      systemPrompt: "你是工作流规划助手，只能使用只读工具。",
      messageContent: "帮我做一个产品展示视频",
      baseGraph
    });
    expect(result.attempts).toBe(1);
    expect(result.retried).toBe(false);
    expect(result.reply).toBe("基于目录生成的方案");
    expect(result.solutions.map((solution) => solution.title)).toEqual(["快节奏主镜头", "电影感慢镜头"]);
    expect(result.usage).toEqual({});

    const toolMessages = result.messages.filter(
      (message) => ToolMessage.isInstance(message) && message.name === "get_node_catalog"
    ) as ToolMessage[];
    expect(toolMessages).toHaveLength(1);
    expect(String(toolMessages[0].content)).toContain("prompt");
    expect(String(toolMessages[0].content)).toContain("templates");
    // The agent saw the catalog before the structured extraction call.
    const firstAi = result.messages.find((message) => AIMessage.isInstance(message)) as AIMessage | undefined;
    expect(firstAi?.tool_calls?.[0]?.name).toBe("get_node_catalog");
    expect(firstAi?.tool_calls?.some((call) => call.name !== "get_node_catalog")).toBe(false);
  });

  it("retries against the same agent with the failure feedback and succeeds", async () => {
    const model = makeModel([
      [{ name: "get_node_catalog", args: {} }],
      [{ name: "extract-agent-proposal", args: proposal("第一次有问题的方案", [draftA, draftBadOps]) }],
      [{ name: "extract-agent-proposal", args: proposal("第二次修正后的方案", [draftB, draftC]) }]
    ]);
    const result = await runAgentProposalGeneration({
      model,
      tools: createWebAgentTools(actor),
      systemPrompt: "你是工作流规划助手。",
      messageContent: "帮我做一个产品展示视频",
      baseGraph
    });
    expect(result.attempts).toBe(2);
    expect(result.retried).toBe(true);
    expect(result.reply).toBe("第二次修正后的方案");
    expect(result.solutions.map((solution) => solution.title)).toEqual(["电影感慢镜头", "三段式叙事"]);
    const retryHuman = result.messages.find(
      (message) => HumanMessage.isInstance(message) && String(message.content).includes("有效方案为 1 个")
    ) as HumanMessage | undefined;
    expect(retryHuman).toBeDefined();
    expect(String(retryHuman!.content)).toContain("no-such-port");
    expect(result.failures.some((failure) => failure.attempt === 1 && failure.reason === "operations")).toBe(true);
  });
});

describe("describeAgentInvocationError", () => {
  it("maps provider/network failures to readable, secret-free messages", () => {
    expect(describeAgentInvocationError(Object.assign(new Error("Unauthorized"), { status: 401 }))).toEqual({
      status: 502,
      message: expect.stringContaining("鉴权失败")
    });
    expect(describeAgentInvocationError({ status: 429, message: "rate limited for sk-secret-key" })).toEqual({
      status: 503,
      message: expect.stringContaining("繁忙")
    });
    expect(describeAgentInvocationError({ name: "AbortError", message: "This operation was aborted" })).toEqual({
      status: 504,
      message: expect.stringContaining("超时")
    });
    expect(describeAgentInvocationError({ statusCode: 404, message: "model not found" })).toEqual({
      status: 502,
      message: expect.stringContaining("不存在")
    });
    const generic = describeAgentInvocationError(new Error("secret sk-live-key leaked"));
    expect(generic.status).toBe(502);
    expect(generic.message).not.toContain("secret");
    expect(generic.message).not.toContain("sk-live-key");
    expect(describeAgentInvocationError({ name: "GraphRecursionError", message: "Recursion limit of 20 reached" }).message).toContain(
      "步骤过多"
    );
  });
});

describe("row serializers (API response shape)", () => {
  it("serializes conversations, solutions and messages to the documented camelCase DTOs", () => {
    const createdAt = new Date("2026-01-02T03:04:05.000Z");
    const conversation = serializeAgentConversation(
      {
        id: "conv-1",
        workflow_id: "wf-1",
        user_id: "u-1",
        title: "需求标题",
        created_at: createdAt,
        updated_at: createdAt
      },
      { message_count: "2", solution_count: 3 }
    );
    expect(conversation).toEqual({
      id: "conv-1",
      workflowId: "wf-1",
      userId: "u-1",
      title: "需求标题",
      createdAt: "2026-01-02T03:04:05.000Z",
      updatedAt: "2026-01-02T03:04:05.000Z",
      messageCount: 2,
      solutionCount: 3
    });

    const solution = serializeAgentSolution({
      id: "sol-1",
      conversation_id: "conv-1",
      message_id: "msg-2",
      ordinal: 0,
      title: "方案一",
      summary: "说明",
      highlights: ["亮点 1", "亮点 2"],
      graph: baseGraph,
      base_version: 4,
      status: "proposed",
      applied_by: null,
      applied_at: null,
      created_at: createdAt
    });
    expect(solution).toMatchObject({
      id: "sol-1",
      conversationId: "conv-1",
      messageId: "msg-2",
      ordinal: 0,
      title: "方案一",
      highlights: ["亮点 1", "亮点 2"],
      baseVersion: 4,
      status: "proposed",
      appliedBy: null,
      appliedAt: null,
      createdAt: "2026-01-02T03:04:05.000Z"
    });
    expect(solution.graph).toEqual(baseGraph);

    const message = serializeAgentMessage(
      {
        id: "msg-2",
        conversation_id: "conv-1",
        role: "assistant",
        content: "回复",
        metadata: { baseVersion: 4 },
        usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
        created_at: createdAt
      },
      [solution]
    );
    expect(message).toMatchObject({
      id: "msg-2",
      conversationId: "conv-1",
      role: "assistant",
      content: "回复",
      metadata: { baseVersion: 4 },
      usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
      createdAt: "2026-01-02T03:04:05.000Z"
    });
    expect(message.solutions).toHaveLength(1);
    expect(JSON.stringify(message)).not.toContain("apiKey");
  });
});
