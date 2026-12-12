import { query } from "@/lib/db";
import { requirePageUser } from "@/lib/auth";
import { RunsClient } from "./runs-client";
import type { Run } from "./runs-client";

export const metadata = { title: "运行记录" };
export const dynamic = "force-dynamic";

export default async function RunsPage({ searchParams }: { searchParams: Promise<{ run?: string }> }) {
  await requirePageUser();
  const params = await searchParams;
  const result = await query<Run>(
    `SELECT r.*,
            (SELECT count(*)::int FROM assets a WHERE a.run_id = r.id) AS asset_count
       FROM runs r ORDER BY r.created_at DESC LIMIT 100`
  );
  return <RunsClient initialRuns={result.rows} initialRunId={params.run || null} />;
}


