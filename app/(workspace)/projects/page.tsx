import { query } from "@/lib/db";
import { requirePageUser } from "@/lib/auth";
import { ProjectsClient } from "./projects-client";
import type { Project } from "./projects-client";

export const metadata = { title: "项目" };
export const dynamic = "force-dynamic";

export default async function ProjectsPage({
  searchParams
}: {
  searchParams: Promise<{ create?: string; import?: string }>;
}) {
  const user = await requirePageUser();
  const params = await searchParams;
  const result = await query<Project>(
    `SELECT w.*, owner.username AS owner_username, t.name AS team_name,
            (SELECT count(*)::int FROM runs r WHERE r.workflow_id = w.id) AS run_count,
            (SELECT count(*)::int FROM runs r WHERE r.workflow_id = w.id AND r.status = 'succeeded') AS success_count,
            (SELECT max(r.created_at) FROM runs r WHERE r.workflow_id = w.id) AS last_run_at,
            (SELECT count(*)::int FROM workflow_collaborators wc WHERE wc.workflow_id = w.id) AS collaborator_count,
            CASE
              WHEN $2::boolean = true OR w.created_by = $1 THEN true
              WHEN EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = w.team_id AND tm.user_id = $1) THEN true
              WHEN EXISTS (SELECT 1 FROM workflow_collaborators wc WHERE wc.workflow_id = w.id AND wc.user_id = $1 AND wc.role = 'editor') THEN true
              ELSE false
            END AS can_edit
       FROM workflows w
       LEFT JOIN users owner ON owner.id = w.created_by
       LEFT JOIN teams t ON t.id = w.team_id
      WHERE $2::boolean = true
         OR w.created_by = $1
         OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = w.team_id AND tm.user_id = $1)
         OR EXISTS (SELECT 1 FROM workflow_collaborators wc WHERE wc.workflow_id = w.id AND wc.user_id = $1)
      ORDER BY w.updated_at DESC`,
    [user.id, user.role === "admin"]
  );
  const teams = await query<{ id: string; name: string }>(
    "SELECT t.id, t.name FROM teams t JOIN team_members tm ON tm.team_id = t.id WHERE tm.user_id = $1 ORDER BY t.name",
    [user.id]
  );
  return (
    <ProjectsClient
      initialWorkflows={result.rows}
      teams={teams.rows}
      openCreate={params.create === "1"}
      openImport={params.import === "1"}
    />
  );
}
