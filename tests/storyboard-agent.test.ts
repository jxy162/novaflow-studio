import { beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeStoryboardShots } from "@/lib/storyboard";
import { enhanceStoryboardPrompts } from "@/lib/agent/storyboard-agent";

const mocks = vi.hoisted(() => ({ profile: vi.fn(), invoke: vi.fn() }));
vi.mock("@/lib/agent/llm-config", () => ({ getAgentLlmProfileRuntime: mocks.profile }));
vi.mock("@/lib/agent/llm", () => ({
  agentModelConfig: () => ({}),
  createAgentChatModel: () => ({ invoke: mocks.invoke })
}));

type Batch = Array<{ id: string; shotNumber: string; currentPrompt: string; narration: string }>;
const base = { requirement: "", characters: [], whiteModels: [] };

function storyboard(count: number, length = 10) {
  return {
    title: "候车室",
    description: "",
    shots: normalizeStoryboardShots(Array.from({ length: count }, (_, i) => ({
      id: "id-" + i, description: "雨".repeat(length), narration: "末班车", prompt: i % 2 ? "" : "原文"
    })))
  };
}

function batch(messages: { content: string }[]): Batch {
  const text = messages[1].content;
  expect(text.length).toBeLessThanOrEqual(40_000);
  return JSON.parse(text.split("【分镜表 JSON】\n")[1]).shots;
}

function answer(shots: Batch) {
  return {
    content: JSON.stringify({ prompts: Object.fromEntries(shots.map((shot) => [shot.id, "增强 " + shot.shotNumber])) }),
    usage_metadata: { input_tokens: 10, output_tokens: 15, total_tokens: 25 }
  };
}

beforeEach(() => {
  mocks.profile.mockReset().mockResolvedValue({ id: "model", model: "mock", provider: "openai-compatible" });
  mocks.invoke.mockReset().mockImplementation(async (messages) => answer(batch(messages)));
});

describe("storyboard prompt generation", () => {
  it("仅补空白时不发送已有提示词，关闭增强或没有空白时跳过模型查询", async () => {
    await enhanceStoryboardPrompts({ ...base, storyboard: storyboard(3), promptMode: "local" });
    await enhanceStoryboardPrompts({ ...base, storyboard: storyboard(1), promptMode: "missing" });
    expect(mocks.profile).not.toHaveBeenCalled();
    const result = await enhanceStoryboardPrompts({ ...base, storyboard: storyboard(4), promptMode: "missing" });
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    const sent = batch(mocks.invoke.mock.calls[0][0]);
    expect(sent.map((shot) => shot.id)).toEqual(["id-1", "id-3"]);
    expect(sent[0].narration).toBe("末班车");
    expect([...result.prompts.keys()]).toEqual(["id-1", "id-3"]);
  });

  it("大表按完整镜头拆分且限制并发，所有批次的用量合并", async () => {
    const board = storyboard(80, 3999);
    for (const shot of board.shots) shot.prompt = "旧".repeat(3900);
    let active = 0;
    let peak = 0;
    mocks.invoke.mockImplementation(async (messages) => {
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      return answer(batch(messages));
    });
    const result = await enhanceStoryboardPrompts({ ...base, storyboard: board, promptMode: "rewrite" });
    expect(result.warnings).toEqual([]);
    expect(peak).toBe(2);
    expect(result.prompts.size).toBe(80);
    expect(result.prompts.get("id-79")).toBe("增强 80");
    const calls = mocks.invoke.mock.calls;
    expect(calls.length).toBeGreaterThan(10);
    expect(calls.flatMap(([messages]) => batch(messages).map((shot) => shot.id))).toEqual(board.shots.map((shot) => shot.id));
    expect(result.usage).toEqual({ inputTokens: calls.length * 10, outputTokens: calls.length * 15, totalTokens: calls.length * 25 });
  });

  it("部分结果、跨批 ID、格式错误与网络失败互不影响", async () => {
    mocks.invoke
      .mockResolvedValueOnce({ content: JSON.stringify({ prompts: { "id-0": "保留", "id-1": 42, "id-2": " ", "id-9": "越界" } }) })
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ content: "not-json", usage_metadata: { total_tokens: 7 } });
    const result = await enhanceStoryboardPrompts({ ...base, storyboard: storyboard(25), promptMode: "rewrite" });
    expect([...result.prompts.entries()]).toEqual([["id-0", "保留"], ["id-24", "增强 25"]]);
    expect(result.warnings.join("")).toContain("23 镜");
    expect(result.warnings.join("")).toContain("返回内容不完整");
    expect(result.usage.totalTokens).toBe(32);
  });

  it("没有默认模型时允许回退，显式指定的错误配置仍向调用方报错", async () => {
    mocks.profile.mockRejectedValue(new Error("missing"));
    const input = { ...base, storyboard: storyboard(2), promptMode: "rewrite" as const };
    const result = await enhanceStoryboardPrompts(input);
    expect(result.warnings[0]).toContain("本地模板");
    await expect(enhanceStoryboardPrompts({ ...input, profileId: "chosen" })).rejects.toThrow("missing");
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
});
