import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  apiUser: vi.fn(),
  assertWorkflowAccess: vi.fn(),
  generateAgentProposals: vi.fn(),
  convertStoryboardToWorkflow: vi.fn(),
  getAgentConversationList: vi.fn(),
  getAgentConversationDetail: vi.fn(),
  updateAgentSolutionStatus: vi.fn()
}));

vi.mock("@/lib/http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/http")>();
  return { ...actual, apiUser: mocks.apiUser };
});

vi.mock("@/lib/api-auth", () => ({
  assertWorkflowAccess: mocks.assertWorkflowAccess
}));

vi.mock("@/lib/agent/web-agent", () => ({
  generateAgentProposals: mocks.generateAgentProposals,
  getAgentConversationList: mocks.getAgentConversationList,
  getAgentConversationDetail: mocks.getAgentConversationDetail,
  updateAgentSolutionStatus: mocks.updateAgentSolutionStatus
}));

vi.mock("@/lib/agent/storyboard-agent", () => ({
  convertStoryboardToWorkflow: mocks.convertStoryboardToWorkflow
}));

import { HttpError } from "@/lib/http";
import { GET as getAgent, POST as generateProposals } from "@/app/api/workflows/[id]/agent/route";
import { POST as convertStoryboard } from "@/app/api/workflows/[id]/agent/storyboard/route";
import { PATCH as patchSolution } from "@/app/api/agent/solutions/[id]/route";

const user = { id: "user-1", username: "user", email: null, name: "User", role: "user" as const };
const workflowContext = { params: Promise.resolve({ id: "wf-1" }) };
const solutionContext = { params: Promise.resolve({ id: "sol-1" }) };

const conversation = {
  id: "conv-1",
  workflowId: "wf-1",
  userId: "user-1",
  title: "需求标题",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  messageCount: 2,
  solutionCount: 2
};
const detail = { conversation, messages: [{ id: "msg-1", role: "user", content: "需求", solutions: [] }] };
const generationResult = {
  conversation,
  userMessage: { id: "msg-1", role: "user", content: "需求", solutions: [] },
  assistantMessage: { id: "msg-2", role: "assistant", content: "回复", solutions: [] },
  solutions: [{ id: "sol-1", title: "方案" }],
  model: { profileId: "p-1", name: "DeepSeek", provider: "openai-compatible", model: "deepseek-chat", supportsVision: false, supportsAudio: false },
  baseVersion: 3
};
const solution = { id: "sol-1", status: "applied" };

function jsonRequest(path: string, method: string, body?: unknown, origin = "http://localhost:3000") {
  return new Request(`http://localhost:3000${path}`, {
    method,
    headers: { "content-type": "application/json", origin },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.apiUser.mockResolvedValue(user);
  mocks.assertWorkflowAccess.mockResolvedValue({ id: "wf-1", version: 3, canEdit: true });
  mocks.generateAgentProposals.mockResolvedValue(generationResult);
  mocks.getAgentConversationList.mockResolvedValue([conversation]);
  mocks.getAgentConversationDetail.mockResolvedValue(detail);
  mocks.updateAgentSolutionStatus.mockResolvedValue(solution);
});

describe("GET /api/workflows/[id]/agent", () => {
  it("returns the caller's conversation list after a read access check", async () => {
    const response = await getAgent(new Request("http://localhost:3000/api/workflows/wf-1/agent"), workflowContext);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ conversations: [conversation] });
    expect(mocks.apiUser).toHaveBeenCalledOnce();
    expect(mocks.assertWorkflowAccess).toHaveBeenCalledWith("wf-1", user);
    expect(mocks.getAgentConversationList).toHaveBeenCalledWith(user, "wf-1");
    expect(mocks.getAgentConversationDetail).not.toHaveBeenCalled();
  });

  it("returns a conversation detail when ?conversationId= is provided", async () => {
    const response = await getAgent(
      new Request("http://localhost:3000/api/workflows/wf-1/agent?conversationId=conv-1"),
      workflowContext
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(detail);
    expect(mocks.getAgentConversationDetail).toHaveBeenCalledWith(user, "wf-1", "conv-1");
    expect(mocks.getAgentConversationList).not.toHaveBeenCalled();
  });

  it("passes 401/404 failures through jsonError without hitting the service", async () => {
    mocks.apiUser.mockRejectedValueOnce(new HttpError(401, "Authentication required"));
    let response = await getAgent(new Request("http://localhost:3000/api/workflows/wf-1/agent"), workflowContext);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Authentication required" });
    expect(mocks.getAgentConversationList).not.toHaveBeenCalled();

    mocks.assertWorkflowAccess.mockRejectedValueOnce(new HttpError(404, "Workflow not found"));
    response = await getAgent(new Request("http://localhost:3000/api/workflows/wf-1/agent"), workflowContext);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Workflow not found" });
  });
});

describe("POST /api/workflows/[id]/agent", () => {
  const body = {
    requirement: " 做一个 15 秒的产品展示视频 ",
    graph: { nodes: [], edges: [] },
    version: 3,
    conversationId: "conv-1",
    assetIds: ["asset-1"],
    profileId: "profile-1"
  };

  it("parses the body and delegates to generateAgentProposals", async () => {
    const response = await generateProposals(
      jsonRequest("/api/workflows/wf-1/agent", "POST", body),
      workflowContext
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ...generationResult, message: generationResult.assistantMessage });
    expect(mocks.generateAgentProposals).toHaveBeenCalledWith({
      actor: user,
      workflowId: "wf-1",
      requirement: "做一个 15 秒的产品展示视频",
      graph: { nodes: [], edges: [] },
      version: 3,
      conversationId: "conv-1",
      assetIds: ["asset-1"],
      profileId: "profile-1"
    });
  });

  it("accepts a minimal body (requirement only) and passes optional fields as undefined", async () => {
    const response = await generateProposals(
      jsonRequest("/api/workflows/wf-1/agent", "POST", { requirement: "生成一个视频" }),
      workflowContext
    );
    expect(response.status).toBe(200);
    expect(mocks.generateAgentProposals).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: user,
        workflowId: "wf-1",
        requirement: "生成一个视频",
        graph: undefined,
        version: undefined,
        conversationId: undefined,
        assetIds: undefined,
        profileId: undefined
      })
    );
  });

  it("rejects cross-origin requests before auth or generation", async () => {
    const response = await generateProposals(
      jsonRequest("/api/workflows/wf-1/agent", "POST", body, "http://evil.example"),
      workflowContext
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Cross-origin request rejected" });
    expect(mocks.apiUser).not.toHaveBeenCalled();
    expect(mocks.generateAgentProposals).not.toHaveBeenCalled();
  });

  it("returns 400 for invalid payloads without calling the service", async () => {
    for (const invalid of [
      {},
      { requirement: "   " },
      { requirement: "x".repeat(4001) },
      { requirement: "ok", version: 0 },
      { requirement: "ok", version: 1.5 },
      { requirement: "ok", conversationId: "" },
      { requirement: "ok", assetIds: Array.from({ length: 21 }, (_, index) => `asset-${index}`) }
    ]) {
      const response = await generateProposals(
        jsonRequest("/api/workflows/wf-1/agent", "POST", invalid),
        workflowContext
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: "Invalid request" });
    }
    expect(mocks.generateAgentProposals).not.toHaveBeenCalled();
  });

  it("returns 401 when unauthenticated", async () => {
    mocks.apiUser.mockRejectedValueOnce(new HttpError(401, "Authentication required"));
    const response = await generateProposals(
      jsonRequest("/api/workflows/wf-1/agent", "POST", body),
      workflowContext
    );
    expect(response.status).toBe(401);
    expect(mocks.generateAgentProposals).not.toHaveBeenCalled();
  });

  it("passes service 409 conflicts (with details) and 403 write-access failures through", async () => {
    mocks.generateAgentProposals.mockRejectedValueOnce(
      new HttpError(409, "工作流已被其他窗口修改（当前版本 v4），请刷新后再试", { currentVersion: 4 })
    );
    let response = await generateProposals(
      jsonRequest("/api/workflows/wf-1/agent", "POST", body),
      workflowContext
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "工作流已被其他窗口修改（当前版本 v4），请刷新后再试",
      details: { currentVersion: 4 }
    });

    mocks.generateAgentProposals.mockRejectedValueOnce(new HttpError(403, "You do not have permission to edit this workflow"));
    response = await generateProposals(jsonRequest("/api/workflows/wf-1/agent", "POST", body), workflowContext);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "You do not have permission to edit this workflow" });
  });
});

describe("POST /api/workflows/[id]/agent/storyboard", () => {
  const path = "/api/workflows/wf-1/agent/storyboard";
  it("keeps the original response by default and sends a single graph to Studio", async () => {
    const result = {
      ...generationResult,
      assistantMessage: { ...generationResult.assistantMessage, solutions: generationResult.solutions }
    };
    mocks.convertStoryboardToWorkflow.mockResolvedValue(result);
    const body = { storyboardId: "sb-1", promptMode: "missing", version: 3 };
    const full = await convertStoryboard(jsonRequest(path, "POST", body), workflowContext);
    expect(await full.json()).toEqual({ ...result, message: result.assistantMessage });
    const compact = await convertStoryboard(jsonRequest(path + "?view=compact", "POST", body), workflowContext);
    expect(await compact.json()).toEqual({ conversation, userMessage: result.userMessage, message: result.assistantMessage });
    expect(mocks.convertStoryboardToWorkflow).toHaveBeenCalledWith(expect.objectContaining({ ...body, actor: user, workflowId: "wf-1" }));
  });

  it("rejects unknown prompt modes before calling the model", async () => {
    const response = await convertStoryboard(jsonRequest(path, "POST", { storyboardId: "sb-1", promptMode: "auto" }), workflowContext);
    expect(response.status).toBe(400);
    expect(mocks.convertStoryboardToWorkflow).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/agent/solutions/[id]", () => {
  it("applies a solution status change for the current user", async () => {
    const response = await patchSolution(
      jsonRequest("/api/agent/solutions/sol-1", "PATCH", { status: "applied" }),
      solutionContext
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ solution });
    expect(mocks.apiUser).toHaveBeenCalledOnce();
    expect(mocks.updateAgentSolutionStatus).toHaveBeenCalledWith(user, "sol-1", "applied");
  });

  it("accepts dismissed", async () => {
    mocks.updateAgentSolutionStatus.mockResolvedValueOnce({ ...solution, status: "dismissed" });
    const response = await patchSolution(
      jsonRequest("/api/agent/solutions/sol-1", "PATCH", { status: "dismissed" }),
      solutionContext
    );
    expect(response.status).toBe(200);
    expect(mocks.updateAgentSolutionStatus).toHaveBeenCalledWith(user, "sol-1", "dismissed");
  });

  it("rejects invalid statuses and unknown payload shapes before calling the service", async () => {
    for (const invalid of [{ status: "proposed" }, { status: "deleted" }, {}, { status: 1 }]) {
      const response = await patchSolution(
        jsonRequest("/api/agent/solutions/sol-1", "PATCH", invalid),
        solutionContext
      );
      expect(response.status).toBe(400);
    }
    expect(mocks.updateAgentSolutionStatus).not.toHaveBeenCalled();
  });

  it("rejects cross-origin requests before auth", async () => {
    const response = await patchSolution(
      jsonRequest("/api/agent/solutions/sol-1", "PATCH", { status: "applied" }, "http://evil.example"),
      solutionContext
    );
    expect(response.status).toBe(403);
    expect(mocks.apiUser).not.toHaveBeenCalled();
    expect(mocks.updateAgentSolutionStatus).not.toHaveBeenCalled();
  });

  it("passes 401/403/404 failures through", async () => {
    mocks.apiUser.mockRejectedValueOnce(new HttpError(401, "Authentication required"));
    let response = await patchSolution(
      jsonRequest("/api/agent/solutions/sol-1", "PATCH", { status: "applied" }),
      solutionContext
    );
    expect(response.status).toBe(401);

    mocks.updateAgentSolutionStatus.mockRejectedValueOnce(new HttpError(403, "You do not have permission to edit this workflow"));
    response = await patchSolution(
      jsonRequest("/api/agent/solutions/sol-1", "PATCH", { status: "applied" }),
      solutionContext
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "You do not have permission to edit this workflow" });

    mocks.updateAgentSolutionStatus.mockRejectedValueOnce(new HttpError(404, "方案不存在或无权访问"));
    response = await patchSolution(
      jsonRequest("/api/agent/solutions/sol-1", "PATCH", { status: "dismissed" }),
      solutionContext
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "方案不存在或无权访问" });
  });
});
