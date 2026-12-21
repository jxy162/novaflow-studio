import { describe, expect, it } from "vitest";
import { GraphSchema } from "@/lib/workflow";
import { normalizeStoryboardShots, createEmptyStoryboardShot } from "@/lib/storyboard";
import {
  buildStoryboardWorkflow,
  chooseStoryboardVideoTarget,
  type StoryboardWorkflowProvider
} from "@/lib/storyboard-workflow";
import { buildAgentSystemPrompt, serializeAgentSolution } from "@/lib/agent/web-agent";
import type { CharacterDto, WhiteModelDto } from "@/lib/character";

const character = (overrides: Partial<CharacterDto> = {}): CharacterDto => ({
  id: "11111111-1111-4111-8111-111111111111",
  name: "林夏",
  aliases: ["小夏"],
  role: "主角",
  identity: "独立摄影师",
  appearance: "25 岁女性，米黄色风衣，齐肩短发",
  personality: "冷静敏锐",
  prompt: "",
  assetIds: ["22222222-2222-4222-8222-222222222222"],
  coverAssetId: "22222222-2222-4222-8222-222222222222",
  relations: [],
  color: "#c6ff4a",
  notes: "",
  version: 1,
  ...overrides
});

const whiteModel: WhiteModelDto = {
  id: "33333333-3333-4333-8333-333333333333",
  name: "天台对峙",
  description: "雨夜天台",
  layout: {
    stage: { widthMeters: 12, depthMeters: 8 },
    camera: { x: 50, y: 92, rotation: 0, fov: 50, shotSize: "中景", cameraAngle: "平视" },
    placements: [
      { id: "p1", characterId: "11111111-1111-4111-8111-111111111111", characterName: "林夏", x: 25, y: 70, facing: 90, pose: "站立", note: "" }
    ],
    props: []
  },
  referenceAssetIds: [],
  coverAssetId: null,
  prompt: "",
  notes: "",
  version: 1
};

const providers: StoryboardWorkflowProvider[] = [
  {
    id: "prov-text",
    name: "文本服务",
    isDefault: true,
    models: [{ id: "text-1", name: "Text", mode: "text" }]
  },
  {
    id: "prov-video",
    name: "视频服务",
    models: [
      { id: "video-lite", name: "Lite", mode: "text-to-video" },
      { id: "video-pro", name: "Pro", mode: "image-to-video", recommended: true, aspectRatio: "9:16", resolution: "1080p" }
    ]
  }
];

describe("chooseStoryboardVideoTarget", () => {
  it("优先选择支持视频的模型与推荐项，并带上画幅/分辨率", () => {
    expect(chooseStoryboardVideoTarget(providers)).toEqual({
      providerId: "prov-video",
      providerName: "视频服务",
      model: "video-pro",
      modelName: "Pro",
      aspectRatio: "9:16",
      resolution: "1080p"
    });
  });

  it("没有视频模型时返回 null", () => {
    expect(chooseStoryboardVideoTarget([providers[0]])).toBeNull();
    expect(chooseStoryboardVideoTarget([])).toBeNull();
  });
});

describe("buildStoryboardWorkflow", () => {
  const shots = normalizeStoryboardShots([
    createEmptyStoryboardShot({
      id: "shot-1",
      shotNumber: "01",
      title: "雨夜开场",
      shotSize: "远景",
      cameraMove: "推镜",
      durationSeconds: 5,
      description: "雨夜天台，林夏撑伞走入画面",
      characters: ["林夏"],
      characterIds: ["11111111-1111-4111-8111-111111111111"],
      whiteModelId: "33333333-3333-4333-8333-333333333333",
      whiteModelName: "天台对峙",
      transition: "淡入淡出"
    }),
    createEmptyStoryboardShot({
      id: "shot-2",
      shotNumber: "02",
      shotSize: "特写",
      durationSeconds: 3.5,
      description: "雨水打在旧车票上",
      prompt: "自定义特写提示词"
    })
  ]);

  it("逐镜头生成视频 → 显式 sourceIndex 剪辑 → 输出，且通过 GraphSchema 校验", () => {
    const target = chooseStoryboardVideoTarget(providers);
    const built = buildStoryboardWorkflow({
      title: "雨夜追踪",
      shots,
      characters: [character()],
      whiteModels: [whiteModel],
      target
    });
    const graph = GraphSchema.parse(built.graph);
    expect(graph.nodes.map((node) => node.type)).toEqual(["prompt", "video", "edit", "prompt", "video", "edit", "edit", "output"]);
    expect(graph.edges).toHaveLength(7);
    expect(built.videoNodeIds).toEqual(["sb-video-01", "sb-video-02"]);
    const first = graph.nodes.find((node) => node.id === "sb-video-01")!;
    const firstPrompt = graph.nodes.find((node) => node.id === "sb-prompt-01")!;
    expect(firstPrompt.data.config.text).toBe(first.data.config.prompt);
    expect(graph.edges).toContainEqual(expect.objectContaining({ source: "sb-prompt-01", target: "sb-video-01" }));
    expect(first.data.config).toMatchObject({
      providerId: "prov-video",
      model: "video-pro",
      duration: 5,
      aspectRatio: "9:16",
      resolution: "1080p",
      characterIds: ["11111111-1111-4111-8111-111111111111"],
      whiteModelId: "33333333-3333-4333-8333-333333333333",
      referenceSource: "auto",
      storyboardShotId: "shot-1"
    });
    expect(String(first.data.config.prompt)).toContain("雨夜天台");
    expect(String(first.data.config.prompt)).toContain("林夏");
    const second = graph.nodes.find((node) => node.id === "sb-video-02")!;
    expect(second.data.config.prompt).toBe("自定义特写提示词");
    expect(second.data.config.duration).toBe(3.5);
    const edit = graph.nodes.find((node) => node.id === "sb-edit")!;
    expect(edit.type).toBe("edit");
    expect(edit.data.config.transition).toBe("fade");
    expect(edit.data.config.clips).toEqual([
      expect.objectContaining({ sourceIndex: 0 }),
      expect.objectContaining({ sourceIndex: 1 })
    ]);
    expect((edit.data.config.clips as Array<{ sourceIndex: number }>).map((clip) => clip.sourceIndex)).toEqual([0, 1]);
    expect(graph.edges.filter((edge) => edge.target === "sb-edit").map((edge) => edge.source)).toEqual([
      "sb-shot-edit-01",
      "sb-shot-edit-02"
    ]);
    expect(graph.nodes.find((node) => node.id === "sb-shot-edit-01")?.data.config.clips).toEqual([
      expect.objectContaining({ sourceIndex: 0 })
    ]);
    expect(built.shots.map((shot) => shot.videoNodeId)).toEqual(["sb-video-01", "sb-video-02"]);
    expect(built.shots[0].prompt).toContain("雨夜天台");
  });

  it("未配置视频模型时仍生成结构合法的占位工作流并给出 warning", () => {
    const built = buildStoryboardWorkflow({
      title: "空模型",
      shots: shots.slice(0, 1),
      characters: [character()],
      whiteModels: [whiteModel],
      target: null
    });
    const graph = GraphSchema.parse(built.graph);
    expect(graph.nodes.find((node) => node.id === "sb-video-01")?.data.config.providerId).toBe("");
    expect(graph.nodes.find((node) => node.id === "sb-video-01")?.data.config.model).toBe("");
    expect(built.warnings.join(" ")).toContain("尚未配置可用的视频模型");
  });

  it("空分镜返回 warning，不生成非法图", () => {
    const built = buildStoryboardWorkflow({
      title: "空",
      shots: [],
      characters: [],
      whiteModels: [],
      target: null
    });
    expect(built.graph.nodes).toEqual([]);
    expect(built.warnings.join(" ")).toContain("没有镜头");
    expect(GraphSchema.safeParse(built.graph).success).toBe(true);
  });

  it("长分镜的节点和连接提示与实际工作流一致", () => {
    const built = buildStoryboardWorkflow({
      title: "长分镜",
      shots: normalizeStoryboardShots(Array.from({ length: 60 }, () => ({ description: "湖面" }))),
      characters: [], whiteModels: [], target: null
    });
    const graph = GraphSchema.parse(built.graph);
    expect(graph.nodes).toHaveLength(182);
    expect(graph.edges).toHaveLength(181);
    expect(built.warnings.join(" ")).toContain("182 个节点与 181 条边");
  });
});

describe("AI 助手人物/白模上下文", () => {
  it("普通工作流方案 prompt 包含人物与白模目录、ID 和引用约束", () => {
    const prompt = buildAgentSystemPrompt({
      workflow: { id: "wf-1", name: "测试", description: "" },
      baseVersion: 1,
      baseGraph: { nodes: [], edges: [] },
      providers: [],
      supportsVision: false,
      supportsAudio: false,
      characters: [character()],
      whiteModels: [whiteModel]
    });
    expect(prompt).toContain("可用人物定义与白模设计");
    expect(prompt).toContain("11111111-1111-4111-8111-111111111111");
    expect(prompt).toContain("33333333-3333-4333-8333-333333333333");
    expect(prompt).toContain("米黄色风衣");
    expect(prompt).toContain("characterIds");
    expect(prompt).toContain("whiteModelId");
    expect(prompt).toContain("referenceSource");
    expect(prompt).toContain("不要编造");
  });

  it("AI 方案 DTO 保留分镜提案与已创建分镜 ID", () => {
    const dto = serializeAgentSolution({
      id: "sol-1",
      conversation_id: "conv-1",
      message_id: "msg-1",
      ordinal: 0,
      title: "分镜成片",
      summary: "summary",
      highlights: ["h1"],
      graph: { nodes: [], edges: [] },
      base_version: 1,
      status: "proposed",
      applied_by: null,
      applied_at: null,
      created_at: "2026-12-19T15:00:00.000Z",
      storyboard: {
        title: "雨夜追踪",
        description: "",
        shots: [{ id: "s1", shotNumber: "01", description: "雨夜" }]
      },
      storyboard_id: "sb-1"
    } as Parameters<typeof serializeAgentSolution>[0]);
    expect(dto.storyboard?.shots).toHaveLength(1);
    expect(dto.storyboard?.shots[0].description).toBe("雨夜");
    expect(dto.storyboardId).toBe("sb-1");
    // Old rows without storyboard data stay compatible.
    const legacy = serializeAgentSolution({
      id: "sol-2",
      conversation_id: "conv-1",
      message_id: "msg-1",
      ordinal: 1,
      title: "普通方案",
      summary: "",
      highlights: [],
      graph: { nodes: [], edges: [] },
      base_version: 1,
      status: "proposed",
      applied_by: null,
      applied_at: null,
      created_at: "2026-12-19T15:00:00.000Z"
    } as Parameters<typeof serializeAgentSolution>[0]);
    expect(legacy.storyboard).toBeNull();
    expect(legacy.storyboardId).toBeNull();
  });
});
