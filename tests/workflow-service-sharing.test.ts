import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  writeWorkflowSnapshot: vi.fn()
}));

vi.mock("@/lib/db", () => ({ query: mocks.query }));

vi.mock("@/lib/workflow-files", () => ({
  writeWorkflowSnapshot: mocks.writeWorkflowSnapshot
}));

import { createAgentWorkflow } from "@/lib/agent/workflow-service";
import type { SessionUser } from "@/lib/auth";
import { createWorkflowGraph } from "@/lib/workflow";

const actor: SessionUser = {
  id: "user-1",
  username: "tester",
  email: null,
  name: "Tester",
  role: "user"
};
const TEAM_ID = "11111111-1111-4111-8111-111111111111";

function mockInsertWith(teamId: string | null) {
  mocks.query.mockImplementation(async (sql: string, params: unknown[]) => {
    if (sql.includes("INSERT INTO workflows")) {
      return {
        rows: [
          {
            id: "wf-created",
            name: params[0],
            description: params[1],
            graph: JSON.parse(String(params[2])),
            version: 1,
            created_by: params[3],
            team_id: params[4],
            updated_by: null,
            updated_at: "2026-12-19T10:00:00.000Z",
            file_path: null
          }
        ],
        rowCount: 1
      };
    }
    if (sql.includes("UPDATE workflows SET file_path")) {
      return { rows: [], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  mocks.writeWorkflowSnapshot.mockResolvedValue(teamId ? "/snapshots/wf-created.json" : null);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("createAgentWorkflow teamId support", () => {
  it("inserts team_id, forwards it to the snapshot writer and returns the created workflow", async () => {
    mockInsertWith(TEAM_ID);
    const graph = createWorkflowGraph("text-to-video");
    const workflow = await createAgentWorkflow(actor, {
      name: "  团队工作流  ",
      description: "描述",
      graph,
      teamId: TEAM_ID
    });

    const insertCall = mocks.query.mock.calls.find(([sql]) => String(sql).includes("INSERT INTO workflows"));
    expect(insertCall).toBeTruthy();
    expect(String(insertCall?.[0])).toContain("team_id");
    expect(insertCall?.[1]).toEqual(["团队工作流", "描述", JSON.stringify(graph), actor.id, TEAM_ID]);
    expect(mocks.writeWorkflowSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "wf-created",
        name: "团队工作流",
        graph,
        version: 1,
        teamId: TEAM_ID,
        createdBy: actor.id,
        updatedBy: actor.id
      })
    );
    expect(workflow).toMatchObject({
      id: "wf-created",
      name: "团队工作流",
      description: "描述",
      version: 1,
      filePath: "/snapshots/wf-created.json"
    });
  });

  it("keeps older callers without teamId working and inserts NULL", async () => {
    mockInsertWith(null);
    const workflow = await createAgentWorkflow(actor, { name: "个人工作流" });

    const insertCall = mocks.query.mock.calls.find(([sql]) => String(sql).includes("INSERT INTO workflows"));
    expect(insertCall?.[1]?.[4]).toBeNull();
    expect(mocks.writeWorkflowSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ teamId: null, name: "个人工作流" })
    );
    expect(workflow).toMatchObject({
      id: "wf-created",
      name: "个人工作流",
      description: "",
      version: 1,
      filePath: null
    });
  });
});
