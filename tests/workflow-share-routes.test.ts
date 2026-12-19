import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  apiUser: vi.fn(),
  assertWorkflowAccess: vi.fn(),
  assertAssetAccess: vi.fn(),
  query: vi.fn(),
  createAgentWorkflow: vi.fn(),
  withStorageMutationAccess: vi.fn()
}));

vi.mock("@/lib/http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/http")>();
  return { ...actual, apiUser: mocks.apiUser };
});

vi.mock("@/lib/api-auth", () => ({
  assertWorkflowAccess: mocks.assertWorkflowAccess,
  assertAssetAccess: mocks.assertAssetAccess
}));

vi.mock("@/lib/db", () => ({ query: mocks.query }));

vi.mock("@/lib/agent/workflow-service", () => ({
  createAgentWorkflow: mocks.createAgentWorkflow
}));

vi.mock("@/lib/storage-lock", () => ({
  withStorageMutationAccess: mocks.withStorageMutationAccess
}));

import { GET as exportWorkflow } from "@/app/api/workflows/[id]/export/route";
import { POST as importWorkflow } from "@/app/api/workflows/import/route";
import type { SessionUser } from "@/lib/auth";
import { HttpError } from "@/lib/http";
import type { WorkflowGraph } from "@/lib/types";
import { createWorkflowGraph, GraphSchema } from "@/lib/workflow";
import {
  createWorkflowExport,
  MAX_WORKFLOW_IMPORT_REQUEST_BYTES,
  WORKFLOW_SHARE_FORMAT,
  WORKFLOW_SHARE_FORMAT_VERSION,
  WORKFLOW_SHARE_GENERATOR,
  workflowShareFileName,
  type WorkflowShareExport
} from "@/lib/workflow-sharing";

const user: SessionUser = {
  id: "user-1",
  username: "tester",
  email: null,
  name: "Tester",
  role: "user"
};

const admin: SessionUser = { ...user, id: "admin-1", username: "admin", role: "admin" };
const TEAM_ID = "11111111-1111-4111-8111-111111111111";
const WORKFLOW_ID = "22222222-2222-4222-8222-222222222222";
const FIXED_EXPORTED_AT = "2026-12-19T09:30:00.000Z";

function graphWithAssetReferences(): WorkflowGraph {
  return {
    nodes: [
      {
        id: "image-1",
        type: "imageInput",
        position: { x: 0, y: 0 },
        data: {
          label: "参考图",
          config: { assetId: "asset-b", url: "" }
        }
      },
      {
        id: "stitch-1",
        type: "stitch",
        position: { x: 300, y: 0 },
        data: {
          label: "拼接",
          config: { musicAssetId: "asset-a", musicVolume: 0.35 }
        }
      },
      {
        id: "video-1",
        type: "videoInput",
        position: { x: 0, y: 200 },
        data: {
          label: "额外视频",
          config: { assetId: "asset-c", url: "" }
        }
      }
    ],
    edges: []
  };
}

const EXPORT_ASSETS = [
  {
    id: "asset-a",
    name: "背景音乐.mp3",
    kind: "audio",
    mime_type: "audio/mpeg",
    width: null,
    height: null,
    duration_seconds: "12.5",
    size_bytes: "4096"
  },
  {
    id: "asset-b",
    name: "参考图.png",
    kind: "image",
    mime_type: "image/png",
    width: 1024,
    height: 768,
    duration_seconds: null,
    size_bytes: 2048
  }
];

function shareDocument(overrides: Partial<WorkflowShareExport> = {}): WorkflowShareExport {
  return {
    ...createWorkflowExport({
      name: "新品发布 · 雨夜",
      description: "导出描述",
      version: 5,
      graph: graphWithAssetReferences(),
      assets: [
        {
          id: "asset-a",
          name: "背景音乐.mp3",
          kind: "audio",
          mimeType: "audio/mpeg",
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
          sizeBytes: 2048
        }
      ],
      exportedAt: FIXED_EXPORTED_AT
    }),
    ...overrides
  };
}

function jsonRequest(path: string, method: string, body: unknown, origin = "http://localhost:3000") {
  return new Request(`http://localhost:3000${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      origin
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

function workflowContext(id = WORKFLOW_ID) {
  return { params: Promise.resolve({ id }) };
}

function mockStoredWorkflow(overrides: Partial<{ name: string; description: string; graph: unknown; version: number }> = {}) {
  const row = {
    name: "新品发布 · 雨夜",
    description: "导出描述",
    graph: graphWithAssetReferences(),
    version: 5,
    ...overrides
  };
  mocks.query.mockImplementation(async (sql: string) => {
    if (sql.includes("FROM workflows")) return { rows: [row], rowCount: 1 };
    if (sql.includes("FROM assets")) return { rows: EXPORT_ASSETS, rowCount: EXPORT_ASSETS.length };
    return { rows: [], rowCount: 0 };
  });
  return row;
}

function mockImportQuery(membership: boolean) {
  mocks.query.mockImplementation(async (sql: string) => {
    if (sql.includes("team_members")) {
      return { rows: membership ? [{ exists: 1 }] : [], rowCount: membership ? 1 : 0 };
    }
    return { rows: [], rowCount: 0 };
  });
}

const createdWorkflow = (graph: WorkflowGraph, overrides: Partial<{ name: string; description: string }> = {}) => ({
  id: "33333333-3333-4333-8333-333333333333",
  name: "导入后的工作流",
  description: "导入描述",
  version: 1,
  graph,
  updatedAt: "2026-12-19T10:00:00.000Z",
  filePath: null,
  ...overrides
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.apiUser.mockResolvedValue(user);
  mocks.assertWorkflowAccess.mockResolvedValue({ id: WORKFLOW_ID, version: 5, canEdit: true });
  mocks.assertAssetAccess.mockResolvedValue({ id: "asset" });
  mocks.withStorageMutationAccess.mockImplementation(async (fn: () => Promise<unknown>) => fn());
  mocks.createAgentWorkflow.mockImplementation(async (_actor: SessionUser, input: { graph: WorkflowGraph; name: string; description: string }) =>
    createdWorkflow(input.graph, { name: input.name, description: input.description })
  );
});

describe("GET /api/workflows/[id]/export", () => {
  it("returns a downloadable metadata-only novaflow.workflow document", async () => {
    const row = mockStoredWorkflow();
    const response = await exportWorkflow(
      new Request(`http://localhost:3000/api/workflows/${WORKFLOW_ID}/export`),
      workflowContext()
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-store");
    const disposition = response.headers.get("content-disposition") || "";
    expect(disposition.startsWith("attachment; filename*=UTF-8''")).toBe(true);
    expect(decodeURIComponent(disposition.slice("attachment; filename*=UTF-8''".length))).toBe(
      workflowShareFileName(row.name)
    );

    const body = await response.json();
    expect(Object.keys(body)).toEqual([
      "format",
      "formatVersion",
      "exportedAt",
      "generator",
      "workflow",
      "referencedAssetIds",
      "assets"
    ]);
    expect(body.format).toBe(WORKFLOW_SHARE_FORMAT);
    expect(body.formatVersion).toBe(WORKFLOW_SHARE_FORMAT_VERSION);
    expect(body.generator).toBe(WORKFLOW_SHARE_GENERATOR);
    expect(Number.isNaN(Date.parse(body.exportedAt))).toBe(false);
    expect(body.workflow).toEqual({
      name: row.name,
      description: row.description,
      version: 5,
      graph: GraphSchema.parse(row.graph)
    });
    expect(body.referencedAssetIds).toEqual(["asset-a", "asset-b", "asset-c"]);
    expect(body.assets).toEqual([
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
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain("storage_path");
    expect(serialized).not.toContain("storage_root");
    expect(serialized).not.toContain("storagePath");
    expect(serialized).not.toContain("thumbnail");
    expect(serialized).not.toContain("http://");

    expect(mocks.apiUser).toHaveBeenCalledOnce();
    expect(mocks.assertWorkflowAccess).toHaveBeenCalledWith(WORKFLOW_ID, user);
    expect(mocks.withStorageMutationAccess).not.toHaveBeenCalled();
    expect(mocks.createAgentWorkflow).not.toHaveBeenCalled();

    const workflowQuery = mocks.query.mock.calls.find(([sql]) => String(sql).includes("FROM workflows"));
    expect(workflowQuery).toBeTruthy();
    expect(workflowQuery?.[1]).toEqual([WORKFLOW_ID]);
    const assetQuery = mocks.query.mock.calls.find(([sql]) => String(sql).includes("FROM assets"));
    expect(assetQuery).toBeTruthy();
    expect(assetQuery?.[1]).toEqual([["asset-a", "asset-b", "asset-c"]]);
    expect(String(assetQuery?.[0])).not.toMatch(/storage_path|storage_root|thumbnail_path|storagePath|\burl\b/i);
  });

  it("skips the asset query when the graph has no asset references", async () => {
    mockStoredWorkflow({ graph: createWorkflowGraph("text-to-video"), name: "No Assets" });
    const response = await exportWorkflow(
      new Request(`http://localhost:3000/api/workflows/${WORKFLOW_ID}/export`),
      workflowContext()
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.referencedAssetIds).toEqual([]);
    expect(body.assets).toEqual([]);
    expect(mocks.query.mock.calls.some(([sql]) => String(sql).includes("FROM assets"))).toBe(false);
  });

  it("requires authentication and read access before querying the workflow", async () => {
    mocks.apiUser.mockRejectedValueOnce(new HttpError(401, "Authentication required"));
    let response = await exportWorkflow(
      new Request(`http://localhost:3000/api/workflows/${WORKFLOW_ID}/export`),
      workflowContext()
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Authentication required" });
    expect(mocks.assertWorkflowAccess).not.toHaveBeenCalled();
    expect(mocks.query).not.toHaveBeenCalled();

    mocks.assertWorkflowAccess.mockRejectedValueOnce(new HttpError(404, "Workflow not found"));
    response = await exportWorkflow(
      new Request(`http://localhost:3000/api/workflows/${WORKFLOW_ID}/export`),
      workflowContext()
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Workflow not found" });
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("returns 404 if the workflow disappears between the access check and read", async () => {
    mocks.query.mockResolvedValue({ rows: [], rowCount: 0 });
    const response = await exportWorkflow(
      new Request(`http://localhost:3000/api/workflows/${WORKFLOW_ID}/export`),
      workflowContext()
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "工作流不存在" });
  });
});

describe("POST /api/workflows/import", () => {
  const path = "/api/workflows/import";

  it("imports a wrapped payload with name/description overrides and a team the actor belongs to", async () => {
    mockImportQuery(true);
    const doc = shareDocument();
    const response = await importWorkflow(
      jsonRequest(path, "POST", {
        payload: doc,
        name: "  重命名的工作流  ",
        description: "  导入后的描述  ",
        teamId: TEAM_ID
      })
    );

    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.workflow).toMatchObject({
      id: "33333333-3333-4333-8333-333333333333",
      name: "重命名的工作流",
      description: "导入后的描述",
      version: 1,
      updatedAt: "2026-12-19T10:00:00.000Z",
      graph: GraphSchema.parse(doc.workflow.graph)
    });
    expect(body.warnings).toEqual([]);
    expect(body.preview).toMatchObject({
      name: "新品发布 · 雨夜",
      description: "导出描述",
      nodeCount: 3,
      edgeCount: 0,
      version: 5,
      exportedAt: FIXED_EXPORTED_AT,
      assetReferences: ["asset-a", "asset-b", "asset-c"],
      legacy: false
    });
    expect(body.preview.assetManifest).toEqual([
      { id: "asset-a", name: "背景音乐.mp3", kind: "audio" },
      { id: "asset-b", name: "参考图.png", kind: "image" }
    ]);

    expect(mocks.withStorageMutationAccess).toHaveBeenCalledOnce();
    expect(mocks.apiUser).toHaveBeenCalledOnce();
    expect(mocks.assertAssetAccess).toHaveBeenCalledTimes(3);
    expect(mocks.assertAssetAccess.mock.calls.map(([id]) => id).sort()).toEqual([
      "asset-a",
      "asset-b",
      "asset-c"
    ]);
    expect(mocks.query).toHaveBeenCalledWith(
      "SELECT 1 FROM team_members WHERE team_id = $1 AND user_id = $2",
      [TEAM_ID, user.id]
    );
    expect(mocks.createAgentWorkflow).toHaveBeenCalledWith(user, {
      name: "重命名的工作流",
      description: "导入后的描述",
      graph: GraphSchema.parse(doc.workflow.graph),
      teamId: TEAM_ID
    });
  });

  it("accepts the export document directly as the request body", async () => {
    const doc = shareDocument();
    const response = await importWorkflow(jsonRequest(path, "POST", doc));

    expect(response.status).toBe(201);
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.createAgentWorkflow).toHaveBeenCalledWith(user, {
      name: doc.workflow.name,
      description: doc.workflow.description,
      graph: GraphSchema.parse(doc.workflow.graph),
      teamId: null
    });
    expect(mocks.assertAssetAccess).toHaveBeenCalledTimes(3);
  });

  it("accepts payload as a JSON string, which is how pasted share text is submitted", async () => {
    const doc = shareDocument();
    const response = await importWorkflow(
      jsonRequest(path, "POST", { payload: JSON.stringify(doc) })
    );
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.workflow.name).toBe(doc.workflow.name);
    expect(body.preview.legacy).toBe(false);
    expect(mocks.createAgentWorkflow).toHaveBeenCalledOnce();
  });

  it("accepts a legacy { name, version, graph } payload and marks it in preview", async () => {
    const graph = graphWithAssetReferences();
    const legacy = { name: "旧版分享", version: 3, graph };
    const response = await importWorkflow(jsonRequest(path, "POST", { payload: legacy }));
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.preview.legacy).toBe(true);
    expect(body.workflow.name).toBe("旧版分享");
    expect(body.warnings.some((warning: string) => warning.includes("旧版"))).toBe(true);
    expect(mocks.createAgentWorkflow).toHaveBeenCalledWith(
      user,
      expect.objectContaining({ name: "旧版分享", description: "", teamId: null })
    );
  });

  it("creates the workflow but reports unavailable asset ids as non-fatal warnings", async () => {
    const doc = shareDocument();
    mocks.assertAssetAccess.mockImplementation(async (assetId: string) => {
      if (assetId === "asset-b" || assetId === "asset-c") {
        throw new HttpError(404, "Asset not found");
      }
      return { id: assetId };
    });

    const response = await importWorkflow(jsonRequest(path, "POST", { payload: doc }));
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.warnings).toHaveLength(2);
    expect(body.warnings.join("\n")).toContain("asset-b");
    expect(body.warnings.join("\n")).toContain("asset-c");
    expect(body.warnings.join("\n")).not.toContain("asset-a");
    // Never expose asset names or reasons from another user's library.
    expect(body.warnings.join("\n")).not.toContain("参考图.png");
    expect(body.warnings.join("\n")).not.toContain("背景音乐.mp3");
    expect(body.warnings.join("\n")).toContain("不存在或当前账号无权访问");
    expect(mocks.createAgentWorkflow).toHaveBeenCalledOnce();
    expect(body.workflow.id).toBe("33333333-3333-4333-8333-333333333333");
  });

  it("rejects missing/invalid file payloads with 400 and a string[] details list before side effects", async () => {
    const invalid = await importWorkflow(
      jsonRequest(path, "POST", {
        payload: { ...shareDocument(), formatVersion: 9 }
      })
    );
    expect(invalid.status).toBe(400);
    const invalidBody = await invalid.json();
    expect(invalidBody.error).toBe("导入文件校验失败");
    expect(Array.isArray(invalidBody.details)).toBe(true);
    expect(invalidBody.details.join("\n")).toContain("9");
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.assertAssetAccess).not.toHaveBeenCalled();
    expect(mocks.createAgentWorkflow).not.toHaveBeenCalled();

    const missing = await importWorkflow(jsonRequest(path, "POST", { payload: null }));
    expect(missing.status).toBe(400);
    const missingBody = await missing.json();
    expect(missingBody.error).toBe("导入文件校验失败");
    expect(missingBody.details[0]).toContain("导入内容");

    const badPasted = await importWorkflow(
      jsonRequest(path, "POST", { payload: '{"format": "novaflow.workflow",' })
    );
    expect(badPasted.status).toBe(400);
    const badBody = await badPasted.json();
    expect(badBody.error).toBe("导入文件校验失败");
    expect(badBody.details.join("\n")).toContain("JSON 解析失败");
    expect(mocks.createAgentWorkflow).not.toHaveBeenCalled();
  });

  it("rejects invalid name/description/teamId overrides with 400 details", async () => {
    const response = await importWorkflow(
      jsonRequest(path, "POST", {
        payload: shareDocument(),
        name: "x".repeat(101),
        description: "y".repeat(501),
        teamId: "not-a-uuid"
      })
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toBe("导入选项校验失败");
    expect(body.details).toHaveLength(3);
    expect(body.details.join("\n")).toContain("name");
    expect(body.details.join("\n")).toContain("description");
    expect(body.details.join("\n")).toContain("teamId");
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.assertAssetAccess).not.toHaveBeenCalled();
    expect(mocks.createAgentWorkflow).not.toHaveBeenCalled();
  });

  it("rejects a team the actor does not belong to, but lets admins use any team", async () => {
    mockImportQuery(false);
    let response = await importWorkflow(
      jsonRequest(path, "POST", { payload: shareDocument(), teamId: TEAM_ID })
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: "你不是所选团队的成员",
      details: ["teamId：无权使用所选团队。"]
    });
    expect(mocks.assertAssetAccess).not.toHaveBeenCalled();
    expect(mocks.createAgentWorkflow).not.toHaveBeenCalled();

    mocks.apiUser.mockResolvedValue(admin);
    mockImportQuery(false);
    response = await importWorkflow(
      jsonRequest(path, "POST", { payload: shareDocument(), teamId: TEAM_ID })
    );
    expect(response.status).toBe(201);
    expect(mocks.createAgentWorkflow).toHaveBeenCalledWith(
      admin,
      expect.objectContaining({ teamId: TEAM_ID })
    );
  });

  it("rejects cross-origin requests before auth, storage lock or side effects", async () => {
    const response = await importWorkflow(
      jsonRequest(path, "POST", { payload: shareDocument() }, "http://evil.example")
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Cross-origin request rejected" });
    expect(mocks.withStorageMutationAccess).not.toHaveBeenCalled();
    expect(mocks.apiUser).not.toHaveBeenCalled();
    expect(mocks.createAgentWorkflow).not.toHaveBeenCalled();
  });

  it("returns 400 for malformed request JSON and non-object request bodies", async () => {
    const malformedRequest = new Request(`http://localhost:3000${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000" },
      body: '{"payload":'
    });
    let response = await importWorkflow(malformedRequest);
    expect(response.status).toBe(400);
    let body = await response.json();
    expect(body.error).toBe("导入请求不是有效的 JSON");
    expect(Array.isArray(body.details)).toBe(true);
    expect(mocks.createAgentWorkflow).not.toHaveBeenCalled();

    response = await importWorkflow(jsonRequest(path, "POST", ["not", "an", "object"]));
    expect(response.status).toBe(400);
    body = await response.json();
    expect(body.error).toBe("导入请求无效");
    expect(body.details.join("\n")).toContain("请求体");
    expect(mocks.createAgentWorkflow).not.toHaveBeenCalled();
  });

  it("rejects oversized request bodies with 413 and a details list", async () => {
    const huge = JSON.stringify({
      payload: "x".repeat(MAX_WORKFLOW_IMPORT_REQUEST_BYTES)
    });
    const response = await importWorkflow(jsonRequest(path, "POST", huge));
    expect(response.status).toBe(413);
    const body = await response.json();
    expect(body.error).toBe("导入请求体过大");
    expect(Array.isArray(body.details)).toBe(true);
    expect(body.details.join("\n")).toContain("上限");
    expect(mocks.createAgentWorkflow).not.toHaveBeenCalled();
  });

  it("returns 401 when unauthenticated and propagates creation errors", async () => {
    mocks.apiUser.mockRejectedValueOnce(new HttpError(401, "Authentication required"));
    let response = await importWorkflow(jsonRequest(path, "POST", shareDocument()));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Authentication required" });
    expect(mocks.createAgentWorkflow).not.toHaveBeenCalled();

    mocks.createAgentWorkflow.mockRejectedValueOnce(new HttpError(409, "存储位置正在迁移，请稍后再试"));
    response = await importWorkflow(jsonRequest(path, "POST", shareDocument()));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "存储位置正在迁移，请稍后再试" });
  });
});
