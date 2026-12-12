import { query } from "@/lib/db";
import { redirect } from "next/navigation";
import { requirePageUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { AccountClient } from "./account-client";

export const metadata = { title: "账户设置" };
export const dynamic = "force-dynamic";

export default async function AccountPage() {
  if (env().NOVAFLOW_DESKTOP) redirect("/");
  const user = await requirePageUser();
  const [summary, runs] = await Promise.all([
    query<{
      workflows: number;
      runs: number;
      assets: number;
      used: string;
      month_used: string;
      token_limit: string;
      succeeded: number;
      finished: number;
      created_at: string;
      last_login_at: string | null;
    }>(
      `SELECT
         (SELECT count(*)::int FROM workflows WHERE created_by = u.id) AS workflows,
         (SELECT count(*)::int FROM runs WHERE created_by = u.id) AS runs,
         (SELECT count(*)::int FROM assets WHERE owner_id = u.id) AS assets,
         (SELECT COALESCE(sum(total_tokens), 0)::text FROM runs WHERE created_by = u.id) AS used,
         (SELECT COALESCE(sum(total_tokens), 0)::text FROM runs WHERE created_by = u.id AND created_at >= date_trunc('month', now())) AS month_used,
         u.token_limit::text AS token_limit,
         (SELECT count(*)::int FROM runs WHERE created_by = u.id AND status = 'succeeded') AS succeeded,
         (SELECT count(*)::int FROM runs WHERE created_by = u.id AND status IN ('succeeded','failed','cancelled')) AS finished,
         u.created_at,
         u.last_login_at
       FROM users u WHERE u.id = $1`,
      [user.id]
    ),
    query<{
      id: string;
      workflow_name: string;
      status: string;
      total_tokens: string;
      token_source: string;
      created_at: string;
    }>(
      `SELECT id, workflow_name, status, total_tokens, token_source, created_at
         FROM runs WHERE created_by = $1 ORDER BY created_at DESC LIMIT 12`,
      [user.id]
    )
  ]);
  return <AccountClient user={user} summary={summary.rows[0]} runs={runs.rows} />;
}
