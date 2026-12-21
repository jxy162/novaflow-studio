import { describe, expect, it } from "vitest";
import {
  parseStoryboardMarkdown,
  storyboardToMarkdown
} from "@/lib/storyboard-markdown";
import {
  buildStoryboardShotPrompt,
  MAX_STORYBOARD_SHOTS,
  createEmptyStoryboardShot,
  normalizeStoryboardShots,
  serializeStoryboardExport,
  StoryboardExportSchema,
  storyboardTotalDuration
} from "@/lib/storyboard";
import type { CharacterDto, WhiteModelDto } from "@/lib/character";
import { buildCharacterPromptBlock, chooseReferenceAsset } from "@/lib/character";

const character = (overrides: Partial<CharacterDto> = {}): CharacterDto => ({
  id: "char-lin",
  name: "林夏",
  aliases: ["小夏"],
  role: "主角",
  identity: "独立摄影师",
  appearance: "25 岁女性，齐肩短发，米黄色风衣",
  personality: "冷静敏锐",
  prompt: "film still, warm skin tone",
  assetIds: ["asset-lin-cover", "asset-lin-full"],
  coverAssetId: "asset-lin-cover",
  relations: [
    { targetCharacterId: "char-zhou", targetName: "周屿", type: "搭档", description: "彼此信任，行动默契" }
  ],
  color: "#c6ff4a",
  notes: "",
  version: 1,
  ...overrides
});

const characterZhou = (overrides: Partial<CharacterDto> = {}): CharacterDto => ({
  ...character(),
  id: "char-zhou",
  name: "周屿",
  aliases: ["阿屿"],
  role: "配角",
  identity: "前刑警",
  appearance: "30 岁男性，黑色夹克，短寸头",
  relations: [],
  assetIds: ["asset-zhou"],
  coverAssetId: "asset-zhou",
  ...overrides
});

const whiteModel = (): WhiteModelDto => ({
  id: "wm-1",
  name: "天台对峙",
  description: "雨夜天台，两人隔着一盏灯对峙",
  layout: {
    stage: { widthMeters: 12, depthMeters: 8 },
    camera: { x: 50, y: 92, rotation: 0, fov: 50, shotSize: "中景", cameraAngle: "平视" },
    placements: [
      { id: "p1", characterId: "char-lin", characterName: "林夏", x: 25, y: 70, facing: 90, pose: "站立", note: "" },
      { id: "p2", characterId: "char-zhou", characterName: "周屿", x: 75, y: 55, facing: 270, pose: "对峙", note: "" }
    ],
    props: []
  },
  referenceAssetIds: ["asset-wm-cover"],
  coverAssetId: "asset-wm-cover",
  prompt: "白模黏土风格",
  notes: "",
  version: 1
});

describe("parseStoryboardMarkdown", () => {
  it("只在确实截掉多余镜头时给出提示", () => {
    const markdown = [
      "| 镜号 | 画面 |", "| --- | --- |",
      ...Array.from({ length: MAX_STORYBOARD_SHOTS }, (_, i) => `| ${i + 1} | 镜头 ${i + 1} |`)
    ].join("\n");
    expect(parseStoryboardMarkdown(markdown).warnings).toEqual([]);
    const overflow = parseStoryboardMarkdown(markdown + "\n| 81 | 结尾 |");
    expect(overflow.shots).toHaveLength(MAX_STORYBOARD_SHOTS);
    expect(overflow.warnings.join("")).toContain("已忽略");
  });

  it("最长镜头 ID 去重和本地补词后仍可保存", () => {
    const shot = createEmptyStoryboardShot({ id: "x".repeat(100), description: "雪".repeat(4000), shotSize: "远景" });
    const shots = normalizeStoryboardShots([shot, shot, shot]);
    expect(new Set(shots.map((item) => item.id)).size).toBe(3);
    expect(normalizeStoryboardShots(shots)).toEqual(shots);
    expect(buildStoryboardShotPrompt(shot, []).length).toBeLessThanOrEqual(4000);
  });

  it("解析 Markdown 分镜表格：别名表头、时长、人物、白模与 <br>", () => {
    const md = [
      "# 《雨夜追踪》分镜表",
      "",
      "> 一场发生在雨夜天台的对峙",
      "",
      "## 分镜表",
      "| 镜号 | 场次 | 镜头标题 | 景别 | 运镜 | 机位 | 时长 | 画面描述 | 台词 | 人物 | 白模 | 提示词 |",
      "| --- | --- | --- | --- | --- | --- | ---: | --- | --- | --- | --- | --- |",
      "| 01 | 1 | 雨夜开场 | 远景 | 推镜 | 平视 | 5s | 雨夜天台，霓虹倒影<br>林夏走入画面 | 林夏：终于到了。 | 林夏、周屿 | 天台对峙 | 电影感雨夜，缓慢推近 |",
      "| 02 | 1 | 对峙 | 近景 | 固定 | 过肩 | 00:03.5 | 林夏与周屿对视 | 周屿：你迟到了。 | 林夏 / 周屿 | 天台对峙 | 冷暖对比，浅景深 |",
      "| 03 | 2 | 转场 | 特写 | 手持 | 平视 | 2 秒 | 雨水打在相机上 | | | | |"
    ].join("\n");
    const result = parseStoryboardMarkdown(md);
    expect(result.format).toBe("table");
    expect(result.title).toBe("雨夜追踪");
    expect(result.description).toContain("雨夜天台的对峙");
    expect(result.shots).toHaveLength(3);
    expect(result.shots[0]).toMatchObject({
      shotNumber: "01",
      scene: "1",
      title: "雨夜开场",
      shotSize: "远景",
      cameraMove: "推镜",
      cameraAngle: "平视",
      durationSeconds: 5,
      characters: ["林夏", "周屿"],
      whiteModelName: "天台对峙",
      prompt: "电影感雨夜，缓慢推近"
    });
    expect(result.shots[0].description).toContain("霓虹倒影\n林夏走入画面");
    expect(result.shots[1].durationSeconds).toBe(3.5);
    expect(result.shots[2].durationSeconds).toBe(2);
    expect(result.shots[2].characters).toEqual([]);
    expect(result.characterNames).toEqual(["林夏", "周屿"]);
    expect(result.whiteModelNames).toEqual(["天台对峙"]);
    expect(result.warnings).toEqual([]);
  });

  it("解析标题/字段块格式（镜号 + 景别/画面/台词 + 场次标题）", () => {
    const md = [
      "# 分镜表：雨中的告别",
      "",
      "## 第一场 旧车站",
      "",
      "### 镜头 01：汽笛",
      "- 景别：全景",
      "- 运镜：缓慢横移",
      "- 时长：4 秒",
      "- **画面**：蒸汽弥漫的月台，林夏提着旧皮箱。",
      "- 人物：林夏（主角）、周屿",
      "- 提示词：复古胶片，蒸汽火车",
      "",
      "### 镜头 02 特写 - 手握车票",
      "画面：林夏的手攥紧发皱的车票。",
      "景别：特写",
      "时长：3.5s",
      "台词：林夏：我走了。",
      "",
      "## 第二场 车厢",
      "### Shot 3 — 窗边",
      "**景别**：近景",
      "**画面**：周屿望着窗外倒退的灯火。",
      "**人物**：周屿",
      "**时长**：2"
    ].join("\n");
    const result = parseStoryboardMarkdown(md);
    expect(result.format).toBe("headings");
    expect(result.title).toBe("雨中的告别");
    expect(result.shots).toHaveLength(3);
    expect(result.shots[0]).toMatchObject({
      shotNumber: "01",
      scene: "第一场 旧车站",
      title: "汽笛",
      shotSize: "全景",
      cameraMove: "缓慢横移",
      durationSeconds: 4,
      characters: ["林夏", "周屿"],
      prompt: "复古胶片，蒸汽火车"
    });
    expect(result.shots[0].description).toContain("蒸汽弥漫的月台");
    expect(result.shots[1].shotNumber).toBe("02");
    expect(result.shots[1].title).toBe("特写 - 手握车票");
    expect(result.shots[1].scene).toBe("第一场 旧车站");
    expect(result.shots[1].durationSeconds).toBe(3.5);
    expect(result.shots[1].dialogue).toContain("我走了");
    expect(result.shots[2].shotNumber).toBe("3");
    expect(result.shots[2].scene).toBe("第二场 车厢");
    expect(result.shots[2].title).toBe("窗边");
    expect(result.shots[2].durationSeconds).toBe(2);
  });

  it("兼容无 # 的字段块并自动生成镜号", () => {
    const md = [
      "镜号：A-01",
      "景别：中景",
      "画面：林夏推开沉重的铁门，雨水顺着衣角滴落。",
      "人物：林夏",
      "时长：6s",
      "---",
      "镜号：A-02",
      "景别：特写",
      "画面：门后一片漆黑，只有远处的绿灯在闪。",
      "时长：3s"
    ].join("\n");
    const result = parseStoryboardMarkdown(md);
    expect(result.shots).toHaveLength(2);
    expect(result.shots[0]).toMatchObject({ shotNumber: "A-01", shotSize: "中景", durationSeconds: 6 });
    expect(result.shots[1]).toMatchObject({ shotNumber: "A-02", shotSize: "特写", durationSeconds: 3 });
    expect(result.shots[1].description).toContain("门后一片漆黑");
  });

  it("纯编号 H2 分镜标题的回退解析", () => {
    const md = [
      "# 分镜脚本",
      "## 1. 开场",
      "画面：城市苏醒的航拍镜头。",
      "景别：远景",
      "时长：4",
      "## 2. 人物",
      "画面：林夏走进咖啡馆。",
      "人物：林夏",
      "时长：3"
    ].join("\n");
    const result = parseStoryboardMarkdown(md);
    expect(result.format).toBe("numbered-headings");
    expect(result.shots).toHaveLength(2);
    expect(result.shots[0].shotNumber).toBe("1");
    expect(result.shots[1].title).toBe("人物");
  });

  it("无法识别时返回空结果与可操作 warning，而不是编造镜头", () => {
    const result = parseStoryboardMarkdown("# 项目说明\n\n这是一段普通项目说明，没有镜头表。");
    expect(result.shots).toEqual([]);
    expect(result.format).toBe("empty");
    expect(result.warnings[0]).toContain("未识别到分镜结构");
  });

  it("忽略人物设定/白模汇总表，不把它们当成分镜", () => {
    const md = [
      "# 分镜表",
      "| 镜号 | 画面描述 | 人物 |",
      "| --- | --- | --- |",
      "| 1 | 空镜 | |",
      "",
      "## 人物设定",
      "| 角色 | 定位 | 外貌与服装 |",
      "| --- | --- | --- |",
      "| 林夏 | 主角 | 米色风衣 |",
      "## 白模设计",
      "| 白模 | 场景/构图 | 机位 |",
      "| --- | --- | --- |",
      "| 天台对峙 | 雨夜天台 | 中景 |"
    ].join("\n");
    const result = parseStoryboardMarkdown(md);
    expect(result.shots).toHaveLength(1);
    expect(result.shots[0].description).toBe("空镜");
  });
});

describe("storyboard round-trip / export", () => {
  it("Markdown 导出后再解析，镜头与人物引用保持一致", () => {
    const shots = normalizeStoryboardShots([
      createEmptyStoryboardShot({
        id: "shot-1",
        shotNumber: "01",
        scene: "1",
        title: "雨夜开场",
        shotSize: "远景",
        cameraMove: "推镜",
        durationSeconds: 5,
        description: "雨夜天台，霓虹倒影 | 林夏走入画面",
        dialogue: "林夏：终于到了。",
        characters: ["林夏", "周屿"],
        characterIds: ["char-lin", "char-zhou"],
        whiteModelName: "天台对峙",
        whiteModelId: "wm-1",
        prompt: "电影感雨夜，缓慢推近",
        notes: "第一条\n保留换行"
      }),
      createEmptyStoryboardShot({
        id: "shot-2",
        shotNumber: "02",
        shotSize: "特写",
        durationSeconds: 3.5,
        description: "雨水滴落",
        characters: ["林夏"],
        characterIds: ["char-lin"]
      })
    ]);
    const md = storyboardToMarkdown({
      title: "雨夜追踪",
      description: "对峙",
      shots,
      characters: [character(), characterZhou()],
      whiteModels: [whiteModel()]
    });
    const parsed = parseStoryboardMarkdown(md);
    expect(parsed.title).toBe("雨夜追踪");
    expect(parsed.shots).toHaveLength(2);
    expect(parsed.shots[0]).toMatchObject({
      shotNumber: "01",
      shotSize: "远景",
      cameraMove: "推镜",
      durationSeconds: 5,
      characters: ["林夏", "周屿"],
      whiteModelName: "天台对峙",
      prompt: "电影感雨夜，缓慢推近"
    });
    expect(parsed.shots[0].description).toBe("雨夜天台，霓虹倒影 | 林夏走入画面");
    expect(parsed.shots[0].notes).toContain("第一条");
    expect(parsed.shots[0].notes).toContain("保留换行");
    expect(parsed.shots[1].characters).toEqual(["林夏"]);
    expect(storyboardTotalDuration(parsed.shots)).toBe(8.5);
  });

  it("JSON 导出携带被引用的人物与白模快照，并可校验", () => {
    const shots = normalizeStoryboardShots([
      createEmptyStoryboardShot({
        id: "shot-1",
        characters: ["林夏"],
        characterIds: ["char-lin"],
        whiteModelId: "wm-1",
        whiteModelName: "天台对峙"
      })
    ]);
    const payload = serializeStoryboardExport({
      title: "雨夜追踪",
      shots,
      characters: [character(), characterZhou()],
      whiteModels: [whiteModel()],
      exportedAt: "2026-12-20T00:00:00.000Z"
    });
    expect(payload.format).toBe("novaflow.storyboard");
    expect(payload.characters.map((item) => item.name)).toEqual(["林夏", "周屿"]);
    expect(payload.characters[0].sourceId).toBe("char-lin");
    expect(payload.whiteModels).toHaveLength(1);
    expect(StoryboardExportSchema.parse(payload).storyboard.shots).toHaveLength(1);
  });

  it("镜头提示词自动补全不会丢失已有提示词", () => {
    const shot = createEmptyStoryboardShot({
      shotSize: "中景",
      cameraMove: "推镜",
      description: "林夏在左侧，周屿在右侧",
      characters: ["林夏", "周屿"],
      characterIds: ["char-lin", "char-zhou"]
    });
    const prompt = buildStoryboardShotPrompt(shot, [character(), characterZhou()], whiteModel());
    expect(prompt).toContain("中景，推镜");
    expect(prompt).toContain("林夏、周屿");
    expect(prompt).toContain("天台对峙");
    expect(buildStoryboardShotPrompt({ ...shot, prompt: "自定义提示词" }, [character()], whiteModel())).toBe("自定义提示词");
  });
});

describe("character / white-model prompt block", () => {
  it("注入人物设定、关系、白模机位、站位与相对位置", () => {
    const block = buildCharacterPromptBlock({
      characters: [character(), characterZhou()],
      whiteModel: whiteModel()
    });
    expect(block).toContain("【人物设定");
    expect(block).toContain("「林夏」（主角）");
    expect(block).toContain("米黄色风衣");
    expect(block).toContain("【人物关系");
    expect(block).toContain("「林夏」 → 「周屿」：搭档：彼此信任");
    expect(block).toContain("【白模站位与空间关系");
    expect(block).toContain("中景 · 平视；视场角 FOV 50°");
    expect(block).toContain("林夏：画面左侧 · 前景");
    expect(block).toContain("周屿：画面右侧 · 中景");
    expect(block).toContain("林夏 位于左侧，与周屿 左侧");
    expect(block).toContain("相距约");
  });

  it("未选择人物/白模时提示词块为空，旧工作流行为不变", () => {
    expect(buildCharacterPromptBlock({ characters: [] })).toBe("");
    expect(buildCharacterPromptBlock({ characters: [], whiteModel: null })).toBe("");
  });

  it("参考图策略：连线图片优先，其次白模、人物；可显式指定/关闭", () => {
    expect(
      chooseReferenceAsset({
        connectedAssetId: "connected",
        characters: [character()],
        whiteModel: whiteModel()
      })
    ).toEqual({ source: "connected", assetId: "connected" });
    expect(
      chooseReferenceAsset({
        characters: [character()],
        whiteModel: whiteModel()
      })
    ).toEqual({ source: "whiteModel", assetId: "asset-wm-cover" });
    expect(chooseReferenceAsset({ characters: [character()] })).toEqual({
      source: "character",
      assetId: "asset-lin-cover"
    });
    expect(
      chooseReferenceAsset({
        source: "character",
        connectedAssetId: "connected",
        characters: [character()],
        whiteModel: whiteModel()
      })
    ).toEqual({ source: "character", assetId: "asset-lin-cover" });
    expect(
      chooseReferenceAsset({
        source: "none",
        connectedAssetId: "connected",
        characters: [character()],
        whiteModel: whiteModel()
      })
    ).toEqual({ source: "none", assetId: null });
  });
});
