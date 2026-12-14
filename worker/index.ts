import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local", override: false });
loadEnv({ path: ".env", override: false });

import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { hostname, tmpdir } from "node:os";
import { query, withTransaction } from "../lib/db";
import { env } from "../lib/env";
import { ensureStorage } from "../lib/media";
import { CancelledError, executeRun } from "./engine";
import { migrateProviderConfigs } from "../lib/providers/migrate";
const workerId = `${hostname()}-${process.pid}-${randomUUID().slice(0, 8)}`;
const heartbeatFile = join(tmpdir(), "novaflow-worker.heartbeat");
let shuttingDown = false;

async function log(message: string, fields: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ time: new Date().toISOString(), workerId, message, ...fields }));
}

async function heartbeat() {
  while (!shuttingDown) {
    try {
      await query(
        `UPDATE runs
           SET heartbeat_at = now()
         WHERE worker_id = $1 AND status = 'running'`,
        [workerId]
      );
      const { writeFile: write } = await import("node:fs/promises");
      await write(heartbeatFile, String(Date.now()));
    } catch (error) {
      await log("heartbeat failed", { error: error instanceof Error ? error.message : String(error) });
    }
    await new Promise((resolve) => setTimeout(resolve, 10_000));
  }
}

async function recoverStaleRuns() {
  const result = await query<{ id: string }>(
    `UPDATE runs
        SET status = 'queued', progress = 0, worker_id = NULL, heartbeat_at = NULL,
            current_node_id = NULL
      WHERE status = 'running'
        AND (heartbeat_at IS NULL OR heartbeat_at < now() - interval '10 minutes')
      RETURNING id`
  );
  for (const row of result.rows) {
    await query(
      "INSERT INTO run_events (run_id, level, message) VALUES ($1, 'warning', $2)",
      [row.id, "检测到 Worker 中断，任务已重新排队"]
    );
  }
  if (result.rowCount) await log("recovered stale runs", { count: result.rowCount });
}

async function claimRun() {
  return withTransaction(async (client) => {
    const result = await client.query<{
      id: string;
      workflow_id: string;
      workflow_name: string;
      input: Record<string, unknown>;
      created_by: string | null;
    }>(
      `WITH candidate AS (
         SELECT id FROM runs
          WHERE status = 'queued' AND cancel_requested = false
          ORDER BY created_at
          FOR UPDATE SKIP LOCKED
          LIMIT 1
       )
       UPDATE runs
          SET status = 'running', started_at = now(), heartbeat_at = now(), worker_id = $1, progress = 1
        WHERE id = (SELECT id FROM candidate)
        RETURNING id, workflow_id, workflow_name, input, created_by`,
      [workerId]
    );
    return result.rows[0] || null;
  });
}

async function processLoop(index: number) {
  while (!shuttingDown) {
    try {
      const run = await claimRun();
      if (!run) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        continue;
      }
      await log("run started", { runId: run.id, lane: index });
      await query(
        "INSERT INTO run_events (run_id, level, message) VALUES ($1, 'info', $2)",
        [run.id, "任务已由 Worker 接管"]
      );
      try {
        await executeRun(run);
        await log("run succeeded", { runId: run.id, lane: index });
      } catch (error) {
        if (error instanceof CancelledError) {
          await query(
            `UPDATE runs SET status = 'cancelled', error = 'Cancelled by user',
                    current_node_id = NULL, finished_at = now() WHERE id = $1`,
            [run.id]
          );
          await query(
            "INSERT INTO run_events (run_id, level, message) VALUES ($1, 'warning', '任务已取消')",
            [run.id]
          );
          await log("run cancelled", { runId: run.id, lane: index });
        } else {
          const message = error instanceof Error ? error.message : String(error);
          await query(
            `UPDATE runs SET status = 'failed', error = $2, current_node_id = NULL, finished_at = now()
              WHERE id = $1`,
            [run.id, message.slice(0, 4000)]
          );
          await query(
            "INSERT INTO run_events (run_id, level, message) VALUES ($1, 'error', $2)",
            [run.id, `执行失败：${message.slice(0, 1800)}`]
          );
          await log("run failed", { runId: run.id, lane: index, error: message });
        }
      } finally {
        await query("UPDATE runs SET worker_id = NULL WHERE id = $1", [run.id]).catch(() => undefined);
      }
    } catch (error) {
      await log("worker loop error", { error: error instanceof Error ? error.message : String(error) });
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
}

async function main() {
  await migrateProviderConfigs().catch((error) =>
    console.error("[worker] provider config migration failed", error)
  );
  await ensureStorage();
  await log("worker booting", { concurrency: env().WORKER_CONCURRENCY });
  await recoverStaleRuns();
  await writeFile(heartbeatFile, String(Date.now()));
  void heartbeat();
  const loops = Array.from({ length: env().WORKER_CONCURRENCY }, (_, index) => processLoop(index));
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    void log("worker shutting down");
    setTimeout(() => process.exit(0), 15_000).unref();
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  await Promise.all(loops);
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});



