import { query } from "@/lib/db";
import { requirePageUser } from "@/lib/auth";
import { RunsClient } from "./runs-client";
import type { Run } from "./runs-client";

export const metadata = { title: "运行记录" };
export const dynamic = "force-dynamic";

export default async function RunsPage({ searchParams }: { searchParams: Promise<{ run?: string }> }) {
  const user = await requirePageUser();
  const params = await searchParams;
  const result = await query<Run>(
    `SELECT r.*,
            (SELECT count(*)::int FROM assets a WHERE a.run_id = r.id) AS asset_count
       FROM runs r
      WHERE $2::boolean = true
         OR r.created_by = $1
         OR EXISTS (
           SELECT 1 FROM workflows w
            WHERE w.id = r.workflow_id
              AND (
                EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = w.team_id AND tm.user_id = $1)
                OR EXISTS (SELECT 1 FROM workflow_collaborators wc WHERE wc.workflow_id = w.id AND wc.user_id = $1)
              )
         )
      ORDER BY r.created_at DESC LIMIT 100`,
    [user.id, user.role === "admin"]
  );
  return <RunsClient initialRuns={result.rows} initialRunId={params.run || null} />;
}