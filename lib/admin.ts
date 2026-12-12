import { query } from "./db";

export type AdminQueueRun = {
  id: string;
  username: string;
  workflow_name: string;
  status: string;
  progress: number;
  current_node_id: string | null;
  created_at: string;
  started_at: string | null;
  total_tokens: string | number;
  queued_seconds: string | number;
};

export type AdminHistoryRun = {
  id: string;
  username: string;
  workflow_name: string;
  status: string;
  progress: number;
  total_tokens: string | number;
  prompt_tokens: string | number;
  completion_tokens: string | number;
  token_source: string;
  created_at: string;
  finished_at: string | null;
};

export type AdminUser = {
  id: string;
  username: string;
  email: string | null;
  name: string;
  role: "admin" | "user";
  is_active: boolean;
  token_limit: string | number;
  created_at: string;
  last_login_at: string | null;
  workflows: number;
  runs: number;
  assets: number;
  tokens: string | number;
  month_tokens: string | number;
  active_runs: number;
};

export async function getAdminSnapshot() {
  const [stats, queue, history, heatmap, topUsers] = await Promise.all([
    query<{
      users: number;
      active_users: number;
      workflows: number;
      runs_today: number;
      queued: number;
      running: number;
      total_tokens: string;
      month_tokens: string;
      succeeded: number;
      finished: number;
    }>(
      `SELECT
         (SELECT count(*)::int FROM users) AS users,
         (SELECT count(*)::int FROM users WHERE is_active = true) AS active_users,
         (SELECT count(*)::int FROM workflows) AS workflows,
         (SELECT count(*)::int FROM runs WHERE created_at >= current_date) AS runs_today,
         (SELECT count(*)::int FROM runs WHERE status = 'queued') AS queued,
         (SELECT count(*)::int FROM runs WHERE status = 'running') AS running,
         (SELECT COALESCE(sum(total_tokens), 0)::text FROM runs) AS total_tokens,
         (SELECT COALESCE(sum(total_tokens), 0)::text FROM runs WHERE created_at >= date_trunc('month', now())) AS month_tokens,
         (SELECT count(*)::int FROM runs WHERE status = 'succeeded' AND created_at >= now() - interval '30 days') AS succeeded,
         (SELECT count(*)::int FROM runs WHERE status IN ('succeeded','failed','cancelled') AND created_at >= now() - interval '30 days') AS finished`
    ),
    query<AdminQueueRun>(
      `SELECT r.id, COALESCE(u.username, 'deleted-user') AS username, r.workflow_name, r.status,
              r.progress, r.current_node_id, r.created_at, r.started_at, r.total_tokens,
              EXTRACT(EPOCH FROM (now() - r.created_at))::int AS queued_seconds
         FROM runs r LEFT JOIN users u ON u.id = r.created_by
        WHERE r.status IN ('queued','running')
        ORDER BY CASE WHEN r.status = 'running' THEN 0 ELSE 1 END, r.created_at ASC
        LIMIT 50`
    ),
    query<AdminHistoryRun>(
      `SELECT r.id, COALESCE(u.username, 'deleted-user') AS username, r.workflow_name, r.status,
              r.progress, r.total_tokens, r.prompt_tokens, r.completion_tokens, r.token_source,
              r.created_at, r.finished_at
         FROM runs r LEFT JOIN users u ON u.id = r.created_by
        ORDER BY r.created_at DESC LIMIT 30`
    ),
    query<{ date: string; runs: number; tokens: string }>(
      `SELECT to_char(day, 'YYYY-MM-DD') AS date,
              count(r.id)::int AS runs,
              COALESCE(sum(r.total_tokens), 0)::text AS tokens
         FROM generate_series(current_date - 364, current_date, interval '1 day') day
         LEFT JOIN runs r ON r.created_at >= day AND r.created_at < day + interval '1 day'
        GROUP BY day
        ORDER BY day`
    ),
    query<{ id: string; username: string; role: string; runs: number; tokens: string }>(
      `SELECT u.id, u.username, u.role, count(r.id)::int AS runs,
              COALESCE(sum(r.total_tokens), 0)::text AS tokens
         FROM users u LEFT JOIN runs r ON r.created_by = u.id AND r.created_at >= now() - interval '30 days'
        GROUP BY u.id
        ORDER BY COALESCE(sum(r.total_tokens), 0) DESC, count(r.id) DESC
        LIMIT 6`
    )
  ]);
  return {
    stats: stats.rows[0],
    queue: queue.rows,
    history: history.rows,
    heatmap: heatmap.rows,
    topUsers: topUsers.rows
  };
}

export async function getAdminUsers(search = "") {
  const needle = search.trim();
  const result = await query<AdminUser>(
    `SELECT u.id, u.username, u.email, u.name, u.role, u.is_active, u.token_limit,
            u.created_at, u.last_login_at,
            (SELECT count(*)::int FROM workflows w WHERE w.created_by = u.id) AS workflows,
            (SELECT count(*)::int FROM runs r WHERE r.created_by = u.id) AS runs,
            (SELECT count(*)::int FROM assets a WHERE a.owner_id = u.id) AS assets,
            (SELECT COALESCE(sum(r.total_tokens), 0)::text FROM runs r WHERE r.created_by = u.id) AS tokens,
            (SELECT COALESCE(sum(r.total_tokens), 0)::text FROM runs r WHERE r.created_by = u.id AND r.created_at >= date_trunc('month', now())) AS month_tokens,
            (SELECT count(*)::int FROM runs r WHERE r.created_by = u.id AND r.status IN ('queued','running')) AS active_runs
       FROM users u
      WHERE ($1 = '' OR u.username ILIKE '%' || $1 || '%' OR u.email ILIKE '%' || $1 || '%' OR u.name ILIKE '%' || $1 || '%')
      ORDER BY CASE WHEN u.role = 'admin' THEN 0 ELSE 1 END, u.created_at DESC`,
    [needle]
  );
  return result.rows;
}
