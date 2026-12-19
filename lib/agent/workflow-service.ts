import { unlink } from "node:fs/promises";
import { assertWorkflowAccess } from "@/lib/api-auth";
import { query } from "@/lib/db";
import { HttpError } from "@/lib/http";
import type { SessionUser } from "@/lib/auth";
import { createWorkflowGraph, GraphSchema, type WorkflowTemplate } from "@/lib/workflow";
import { writeWorkflowSnapshot } from "@/lib/workflow-files";
import type { WorkflowGraph } from "@/lib/types";

export type AgentWorkflowRecord = {
  id: string;
  name: string;
  description: string;
  graph: WorkflowGraph;
  version: number;
  created_by: string | null;
  team_id: string | null;
  updated_by: string | null;
  updated_at: string;
  file_path: string | null;
};

export function serializeAgentWorkflow(row: AgentWorkflowRecord) {
  return {
    id: row.id,
    name: row.name,
    description: row.description || "",
    version: row.version,
    graph: row.graph,
    updatedAt: row.updated_at,
    filePath: row.file_path || null
  };
}

async function fetchWorkflowRow(id: string): Promise<AgentWorkflowRecord> {
  const result = await query<AgentWorkflowRecord>("SELECT * FROM workflows WHERE id = $1", [id]);
  if (!result.rows[0]) throw new HttpError(404, "工作流不存在");
  return result.rows[0];
}

export async function getAgentWorkflow(actor: SessionUser, id: string, write = false) {
  await assertWorkflowAccess(id, actor, { write });
  const row = await fetchWorkflowRow(id);
  return serializeAgentWorkflow({ ...row, graph: GraphSchema.parse(row.graph) as WorkflowGraph });
}

export async function listAgentWorkflows(actor: SessionUser, options: { limit?: number; query?: string } = {}) {
  const limit = Math.min(100, Math.max(1, Number(options.limit || 50)));
  const search = (options.query || "").trim();
  const result = await query<{
    id: string;
    name: string;
    description: string;
    version: number;
    updated_at: string;
    created_by: string | null;
    run_count: number;
    last_run_at: string | null;
  }>(
    `SELECT w.id, w.name, w.description, w.version, w.updated_at, w.created_by,
            (SELECT count(*) FROM runs r WHERE r.workflow_id = w.id)::int AS run_count,
            (SELECT max(r.created_at) FROM runs r WHERE r.workflow_id = w.id) AS last_run_at
       FROM workflows w
      WHERE ($2::boolean = true
             OR w.created_by = $1
             OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = w.team_id AND tm.user_id = $1)
             OR EXISTS (SELECT 1 FROM workflow_collaborators wc WHERE wc.workflow_id = w.id AND wc.user_id = $1))
        AND ($3::text = '' OR w.name ILIKE '%' || $3 || '%' OR w.description ILIKE '%' || $3 || '%')
      ORDER BY w.updated_at DESC
      LIMIT $4`,
    [actor.id, actor.role === "admin", search, limit]
  );
  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description || "",
    version: row.version,
    updatedAt: row.updated_at,
    runCount: Number(row.run_count || 0),
    lastRunAt: row.last_run_at
  }));
}

export async function createAgentWorkflow(
  actor: SessionUser,
  input: {
    name: string;
    description?: string;
    template?: WorkflowTemplate;
    graph?: WorkflowGraph;
    teamId?: string | null;
  }
) {
  const name = input.name.trim();
  if (!name) throw new HttpError(400, "工作流名称不能为空");
  const graph = GraphSchema.parse(input.graph || createWorkflowGraph(input.template || "blank")) as WorkflowGraph;
  const result = await query<AgentWorkflowRecord>(
    `INSERT INTO workflows (name, description, graph, created_by, team_id)
     VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [name, (input.description || "").slice(0, 500), JSON.stringify(graph), actor.id, input.teamId || null]
  );
  const workflow = result.rows[0];
  const filePath = await writeWorkflowSnapshot({
    id: workflow.id,
    name: workflow.name,
    description: workflow.description,
    graph,
    version: workflow.version,
    teamId: workflow.team_id,
    createdBy: workflow.created_by,
    updatedBy: actor.id,
    updatedAt: workflow.updated_at
  }).catch((error) => {
    console.warn("[agent-workflow-snapshot]", error);
    return null;
  });
  if (filePath) {
    await query("UPDATE workflows SET file_path = $2 WHERE id = $1", [workflow.id, filePath]).catch(() => undefined);
    workflow.file_path = filePath;
  }
  return serializeAgentWorkflow({ ...workflow, graph, description: workflow.description || "", file_path: workflow.file_path || null });
}

export async function updateAgentWorkflow(
  actor: SessionUser,
  input: {
    workflowId: string;
    baseVersion?: number;
    name?: string;
    description?: string;
    graph?: WorkflowGraph;
  }
) {
  const access = await assertWorkflowAccess(input.workflowId, actor, { write: true });
  if (input.graph !== undefined) {
    if (input.baseVersion === undefined) throw new HttpError(400, "修改工作流结构时必须提供 baseVersion");
    if (input.baseVersion !== access.version) {
      throw new HttpError(409, `工作流已被其他窗口修改，当前版本为 ${access.version}，请重新读取后再修改`);
    }
  } else if (input.baseVersion !== undefined && input.baseVersion !== access.version) {
    throw new HttpError(409, `工作流已被其他窗口修改，当前版本为 ${access.version}`);
  }
  const graph = input.graph === undefined ? undefined : (GraphSchema.parse(input.graph) as WorkflowGraph);
  if (input.name !== undefined && !input.name.trim()) throw new HttpError(400, "工作流名称不能为空");
  const result = await query<AgentWorkflowRecord>(
    `UPDATE workflows
        SET name = COALESCE($2, name),
            description = COALESCE($3, description),
            graph = COALESCE($4, graph),
            version = version + 1,
            updated_at = now(),
            updated_by = $5
      WHERE id = $1
      RETURNING *`,
    [
      input.workflowId,
      input.name?.trim() ?? null,
      input.description === undefined ? null : input.description.slice(0, 500),
      graph ? JSON.stringify(graph) : null,
      actor.id
    ]
  );
  const workflow = result.rows[0];
  if (!workflow) throw new HttpError(404, "工作流不存在");
  const filePath = await writeWorkflowSnapshot({
    id: workflow.id,
    name: workflow.name,
    description: workflow.description,
    graph: GraphSchema.parse(workflow.graph) as WorkflowGraph,
    version: workflow.version,
    teamId: workflow.team_id,
    createdBy: workflow.created_by,
    updatedBy: actor.id,
    updatedAt: workflow.updated_at
  }).catch((error) => {
    console.warn("[agent-workflow-snapshot]", error);
    return null;
  });
  if (filePath) {
    await query("UPDATE workflows SET file_path = $2 WHERE id = $1", [workflow.id, filePath]).catch(() => undefined);
    workflow.file_path = filePath;
  }
  return serializeAgentWorkflow({
    ...workflow,
    graph: GraphSchema.parse(workflow.graph) as WorkflowGraph,
    description: workflow.description || "",
    file_path: workflow.file_path || null
  });
}

export async function deleteAgentWorkflow(actor: SessionUser, id: string) {
  const access = await assertWorkflowAccess(id, actor, { write: true });
  if (actor.role !== "admin" && access.created_by !== actor.id) {
    throw new HttpError(403, "Only the workflow owner can delete it");
  }
  const file = await query<{ file_path: string | null }>("SELECT file_path FROM workflows WHERE id = $1", [id]);
  await query("DELETE FROM workflows WHERE id = $1", [id]);
  if (file.rows[0]?.file_path) await unlink(file.rows[0].file_path).catch(() => undefined);
  return { ok: true as const };
}
