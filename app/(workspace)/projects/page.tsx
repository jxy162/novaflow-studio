import { query } from "@/lib/db";
import { requirePageUser } from "@/lib/auth";
import { ProjectsClient } from "./projects-client";
import type { Project } from "./projects-client";

export const metadata = { title: "项目" };
export const dynamic = "force-dynamic";

export default async function ProjectsPage({
  searchParams
}: {
  searchParams: Promise<{ create?: string }>;
}) {
  const user = await requirePageUser();
  const params = await searchParams;
  const result = await query<Project>(
    `SELECT w.*,
            (SELECT count(*)::int FROM runs r WHERE r.workflow_id = w.id) AS run_count,
            (SELECT count(*)::int FROM runs r WHERE r.workflow_id = w.id AND r.status = 'succeeded') AS success_count,
            (SELECT max(r.created_at) FROM runs r WHERE r.workflow_id = w.id) AS last_run_at
       FROM workflows w
      WHERE w.created_by = $1
      ORDER BY w.updated_at DESC`,
    [user.id]
  );
  return <ProjectsClient initialWorkflows={result.rows} openCreate={params.create === "1"} />;
}


