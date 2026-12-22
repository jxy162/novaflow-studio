import { describe, expect, it } from "vitest";
import { blockingGuide } from "@/lib/blocking";
import { CharacterInputSchema, WhiteModelInputSchema } from "@/lib/character";
import { continuityPlan, framePairInstructions } from "@/lib/continuity";
import { joinFixedTimeline, replaceAudio, subtitleText, titleTrack, validateFinishing } from "@/lib/finishing";
import { buildProviderBody } from "@/lib/providers/custom";
import { resolveGenerationEndpoint } from "@/lib/providers/config";
import { createEmptyStoryboardShot } from "@/lib/storyboard";
import { buildStoryboardWorkflow } from "@/lib/storyboard-workflow";
import { generationSummary } from "@/lib/workflow";

const role = { ...CharacterInputSchema.parse({ name: "学生", coverAssetId: "role" }), id: "student", version: 1 };
const layout = {
  ...WhiteModelInputSchema.parse({
    name: "茶室",
    coverAssetId: "room",
    layout: {
      placements: [{ id: "p", characterId: "student", characterName: "学生", x: 20, y: 60 }],
      props: [{ id: "t", label: "木桌", x: 30, y: 30 }]
    }
  }),
  id: "tea",
  version: 1
};
const endpoint = resolveGenerationEndpoint(
  { protocol: "aliyun-dashscope", apiBaseUrl: "https://example.test" },
  "video",
  "happywan"
);
const request = { model: "happywan", prompt: "test", aspectRatio: "16:9", kind: "video" as const };

describe("visual continuity", () => {
  it("merges duplicate references without shifting the actor number", () => {
    const plan = continuityPlan({ whiteModelId: "tea", sceneReferenceId: "room" }, [role], layout, "room");
    expect(plan.images.map((r) => r.assetId)).toEqual(["room", "role"]);
    expect(plan.instructions).toContain("@Image2：学生");
    expect(plan.instructions).toContain("场景陈设");
    expect(plan.missing).toEqual([]);
  });
  it("reports missing characters, deleted covers and unavailable blocking", () => {
    expect(
      continuityPlan({ whiteModelId: "deleted", characterIds: ["other"] }, [{ ...role, coverAssetId: null }], null)
        .missing
    ).toHaveLength(3);
  });
  it("maps camera, props and people into a numbered visual guide", () => {
    const guide = blockingGuide(layout.layout);
    expect(guide.svg).toContain("translate(216,376)");
    expect(guide.description).toContain("圆点1=学生");
    expect(guide.description).toContain("方块1=木桌");
    expect(guide.svg).not.toContain("学生");
  });
  it("sends ordered references with an explicit ratio instead of a first frame", () => {
    const referenceImages = [{ url: "https://a.test/one" }, { url: "https://a.test/two" }];
    const body = JSON.parse(buildProviderBody(endpoint, { ...request, referenceImages }, {}));
    expect(body.input.media).toEqual(referenceImages.map(({ url }) => ({ url, type: "reference_image" })));
    expect(body.parameters).toMatchObject({
      ratio: "16:9",
      reference_task_type: "reference",
      prompt_extend: false
    });
    expect(() => buildProviderBody(endpoint, { ...request, referenceImages, imageUrl: "x" }, {})).toThrow();
    expect(JSON.parse(buildProviderBody(endpoint, { ...request, imageUrl: "a" }, {})).input.media).toEqual([
      { url: "a", type: "first_frame" }
    ]);
    expect(JSON.parse(buildProviderBody(endpoint, request, {})).parameters.ratio).toBe("16:9");
  });
  it("sends dedicated first and last frames and rejects mixed reference images", () => {
    const firstFrameUrl = "https://a.test/first.jpg";
    const lastFrameUrl = "https://a.test/last.jpg";
    const body = JSON.parse(
      buildProviderBody(endpoint, { ...request, imageUrl: firstFrameUrl, lastFrameUrl }, {})
    );
    expect(body.input.media).toEqual([
      { type: "first_frame", url: firstFrameUrl },
      { type: "last_frame", url: lastFrameUrl }
    ]);
    expect(body.parameters).toMatchObject({ ratio: "16:9", reference_task_type: "auto" });
    expect(body.input.media.some((item: { type: string }) => item.type === "reference_image")).toBe(false);
    expect(() =>
      buildProviderBody(
        endpoint,
        { ...request, imageUrl: firstFrameUrl, lastFrameUrl, referenceImages: [{ url: "https://a.test/role.jpg" }] },
        {}
      )
    ).toThrow();
    expect(() => buildProviderBody(endpoint, { ...request, lastFrameUrl }, {})).toThrow();
  });
  it("adds scene and shot-match instructions to first/last-frame prompts", () => {
    const direction = framePairInstructions({
      sceneDirection: "桥栏始终位于画面右侧",
      matchIn: "前镜的手仍停在书页上",
      matchOut: "笔尖停在纸面上方"
    });
    expect(direction).toContain("场景与固定条件：桥栏始终位于画面右侧");
    expect(direction).toContain("承接上镜结束状态：前镜的手仍停在书页上");
    expect(direction).toContain("为下镜保留衔接状态：笔尖停在纸面上方");
    expect(direction).toContain("first_frame");
    expect(direction).toContain("last_frame");
  });
  it("uses shared scene images and respects the reachability of paid nodes", () => {
    const shots = [1, 2].map((n) =>
      createEmptyStoryboardShot({
        shotNumber: String(n),
        scene: "茶室",
        durationSeconds: 4,
        whiteModelId: n === 1 ? "tea" : null,
        description: "动作" + n,
        narration: "旁白：「请坐」",
        transition: "叠化"
      })
    );
    const { graph } = buildStoryboardWorkflow({
      shots,
      title: "短片",
      characters: [role],
      whiteModels: [layout],
      target: {
        providerId: "p",
        providerName: "test",
        model: "happywan",
        modelName: "happywan",
        aspectRatio: "16:9",
        resolution: "720p"
      }
    });
    expect(graph.nodes.find((n) => n.id === "sb-video-02")?.data.config).toMatchObject({
      referenceSource: "continuity",
      sceneReferenceId: "room",
      matchIn: "动作1"
    });
    const edit = graph.nodes.find((n) => n.id === "sb-edit")!;
    expect(edit.data.config).toMatchObject({
      transition: "cut",
      fit: "blur",
      finishing: { dissolves: [{ clip: 2, seconds: 0.4 }], captions: [{ text: "请坐" }, { text: "请坐" }] }
    });
    expect(generationSummary(graph)).toMatchObject({ videoNodes: 2, videoSeconds: 8 });
    graph.edges = graph.edges.filter((e) => e.source !== "sb-shot-edit-01");
    expect(generationSummary(graph).generationNodes).toBe(1);
  });
});

describe("fixed-duration finishing", () => {
  it("keeps the original clock across fades and hard cuts", () => {
    const plan = validateFinishing({ dissolves: [{ clip: 2, seconds: 0.5 }] }, 12, 3, true, false);
    const filters: string[] = [];
    joinFixedTimeline(filters, [4, 4, 4], 24, plan);
    expect(filters.join(";")).toContain("xfade=transition=fade:duration=0.500000:offset=3.750000");
    expect(filters.join(";")).toContain("trim=end_frame=192");
    expect(filters.join(";")).toContain("trim=end_frame=96");
  });
  it("rejects invalid timelines before export", () => {
    expect(() => validateFinishing({ dissolves: [{ clip: 4, seconds: 0.5 }] }, 8, 3, true, false)).toThrow();
    expect(() => validateFinishing({ dissolves: [{ clip: 2, seconds: 0.5 }] }, 8, 3, true, true)).toThrow();
    expect(() =>
      validateFinishing({ recalls: [{ start: 2, end: 3, parts: [{ from: 0, to: 2, at: 0 }] }] }, 8, 3, true, false)
    ).toThrow();
    expect(() => validateFinishing({ titles: [{ start: 2, end: 9, text: "题字" }] }, 8, 3, true, false)).toThrow();
  });
  it("uses the original audio for recalls and preserves the interval", () => {
    const plan = validateFinishing(
      {
        recalls: [
          {
            start: 4,
            end: 7,
            parts: [
              { from: 0, to: 1, at: 0.25 },
              { from: 2, to: 3, at: 2 }
            ]
          }
        ]
      },
      10,
      3,
      true,
      false
    );
    const filters: string[] = [];
    replaceAudio(filters, plan, 10);
    expect(filters[0]).toContain("[aout]asplit=4");
    expect(filters.join(";")).toContain("adelay=250:all=1");
    expect(filters.join(";")).toContain("apad=whole_dur=1.75");
  });
  it("keeps user text out of filter commands and writes selectable subtitles", () => {
    const plan = validateFinishing(
      {
        titles: [{ start: 1, end: 3, text: "{\\pos(3,4)}第一行\n第二行" }],
        captions: [{ start: 0.2, end: 3.05, text: "请坐" }]
      },
      4,
      1,
      true,
      false
    );
    expect(titleTrack(plan.titles, "KaiTi")).not.toContain("\\pos(3,4)");
    expect(subtitleText(plan.captions)).toContain("00:00:00,200 --> 00:00:03,050");
  });
});
