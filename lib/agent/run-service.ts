import { setTimeout as delay } from "node:timers/promises";
import { assertRunAccess, assertWorkflowAccess } from "@/lib/api-auth";
import { serializeAsset } from "@/lib/assets";
import { query } from "@/lib/db";
import { HttpError } from "@/lib/http";
import type { SessionUser } from "@/lib/auth";
import type { AssetRecord } from "@/lib/types";

export type AgentRunRecord = {
  id: string;
  workflow_id: string;
  workflow_name: string;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  progress: number;
  current_node_id: string | null;
  input: Record<string, unknown>;
  output: unknown;
  error: string | null;
  cancel_requested: boolean;
  created_by: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
};

export function serializeAgentRun(run: AgentRunRecord) {
  return {
    id: run.id,
    workflowId: run.workflow_id,
    workflowName: run.workflow_name,
    status: run.status,
    progress: run.progress,
    currentNodeId: run.current_node_id,
    input: run.input || {},
    output: run.output ?? null,
    error: run.error,
    cancelRequested: Boolean(run.cancel_requested),
    createdAt: run.created_at,
    startedAt: run.started_at,
    finishedAt: run.finished_at
  };
}

export async function startAgentRun(actor: SessionUser, workflowId: string, input: Record<string, unknown> = {}) {
  const access = await assertWorkflowAccess(workflowId, actor, { write: true });
  const usage = await query<{ used: string; token_limit: string }>(
    `SELECT COALESCE((SELECT sum(total_tokens) FROM runs WHERE created_by = $1), 0)::text AS used,
            token_limit::text AS token_limit
       FROM users WHERE id = $1`,
    [actor.id]
  );
  const tokenLimit = Number(usage.rows[0]?.token_limit || 0);
  const usedTokens = Number(usage.rows[0]?.used || 0);
  if (tokenLimit > 0 && usedTokens >= tokenLimit) {
    throw new HttpError(429, "Token 配额已用尽，请联系管理员调整配额");
  }
  const queued = await query<{ count: number }>(
    "SELECT count(*)::int AS count FROM runs WHERE workflow_id = $1 AND status IN ('queued','running')",
    [workflowId]
  );
  if ((queued.rows[0]?.count || 0) >= 10) {
    throw new HttpError(429, "该工作流排队任务过多，请等待现有任务完成");
  }
  const run = await query<AgentRunRecord>(
    `INSERT INTO runs (workflow_id, workflow_name, input, created_by)
     VALUES ($1,$2,$3,$4) RETURNING *`,
    [workflowId, access.name, JSON.stringify(input || {}), actor.id]
  );
  await query("INSERT INTO run_events (run_id, level, message) VALUES ($1, 'info', '任务已进入队列')", [run.rows[0].id]);
  return serializeAgentRun(run.rows[0]);
}

export async function getAgentRun(actor: SessionUser, runId: string, options: { eventLimit?: number } = {}) {
  await assertRunAccess(runId, actor);
  const eventLimit = Math.min(500, Math.max(1, Number(options.eventLimit || 100)));
  const runResult = await query<AgentRunRecord>("SELECT * FROM runs WHERE id = $1", [runId]);
  const run = runResult.rows[0];
  if (!run) throw new HttpError(404, "运行记录不存在");
  const [events, assets] = await Promise.all([
    query<{
      id: string;
      level: string;
      node_id: string | null;
      message: string;
      created_at: string;
    }>(
      "SELECT id, level, node_id, message, created_at FROM run_events WHERE run_id = $1 ORDER BY id ASC LIMIT $2",
      [runId, eventLimit]
    ),
    query<AssetRecord>("SELECT * FROM assets WHERE run_id = $1 ORDER BY created_at ASC", [runId])
  ]);
  return {
    run: serializeAgentRun(run),
    events: events.rows.map((event) => ({
      id: String(event.id),
      level: event.level,
      nodeId: event.node_id,
      message: event.message,
      createdAt: event.created_at
    })),
    assets: assets.rows.map(serializeAsset)
  };
}

export async function listAgentRuns(actor: SessionUser, options: { workflowId?: string; limit?: number } = {}) {
  const limit = Math.min(100, Math.max(1, Number(options.limit || 20)));
  if (options.workflowId) await assertWorkflowAccess(options.workflowId, actor);
  const result = await query<AgentRunRecord>(
    `SELECT r.*
       FROM runs r
       LEFT JOIN workflows w ON w.id = r.workflow_id
      WHERE ($4::text IS NULL OR r.workflow_id = $4::uuid)
        AND ($2::boolean = true
             OR r.created_by = $1
             OR w.created_by = $1
             OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = w.team_id AND tm.user_id = $1)
             OR EXISTS (SELECT 1 FROM workflow_collaborators wc WHERE wc.workflow_id = w.id AND wc.user_id = $1))
      ORDER BY r.created_at DESC LIMIT $3`,
    [actor.id, actor.role === "admin", limit, options.workflowId || null]
  );
  return result.rows.map(serializeAgentRun);
}

export async function waitForAgentRun(
  actor: SessionUser,
  runId: string,
  options: { timeoutSeconds?: number; pollIntervalMs?: number } = {}
) {
  const timeoutMs = Math.min(60_000, Math.max(1_000, Number(options.timeoutSeconds || 25) * 1000));
  const pollMs = Math.min(5_000, Math.max(200, Number(options.pollIntervalMs || 800)));
  const started = Date.now();
  while (true) {
    const result = await getAgentRun(actor, runId, { eventLimit: 100 });
    if (["succeeded", "failed", "cancelled"].includes(result.run.status)) return { ...result, timedOut: false };
    if (Date.now() - started >= timeoutMs) return { ...result, timedOut: true };
    await delay(pollMs);
  }
}

export async function cancelAgentRun(actor: SessionUser, runId: string) {
  await assertRunAccess(runId, actor);
  const result = await query<AgentRunRecord>(
    `UPDATE runs
        SET cancel_requested = true,
            status = CASE WHEN status = 'queued' THEN 'cancelled' ELSE status END,
            finished_at = CASE WHEN status = 'queued' THEN now() ELSE finished_at END
      WHERE id = $1 AND status IN ('queued','running')
      RETURNING *`,
    [runId]
  );
  if (!result.rowCount) {
    const exists = await query("SELECT status FROM runs WHERE id = $1", [runId]);
    if (!exists.rowCount) throw new HttpError(404, "运行记录不存在");
    throw new HttpError(409, "任务已经结束，无法取消");
  }
  await query("INSERT INTO run_events (run_id, level, message) VALUES ($1, 'warning', '已请求取消任务')", [runId]);
  return serializeAgentRun(result.rows[0]);
}
