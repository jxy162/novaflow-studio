import { query } from "@/lib/db";
import { requirePageUser } from "@/lib/auth";
import { listStoryboards } from "@/lib/storyboard-service";
import type { StoryboardDto } from "@/lib/storyboard";
import { StoryboardsClient } from "./storyboards-client";

export const metadata = { title: "分镜表" };
export const dynamic = "force-dynamic";

export default async function StoryboardsPage() {
  const user = await requirePageUser();
  const storyboards = await listStoryboards(user, { limit: 200 });
  const workflows = await query<{ id: string; name: string }>(
    `SELECT w.id, w.name
       FROM workflows w
      WHERE $2::boolean = true
         OR w.created_by = $1
         OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = w.team_id AND tm.user_id = $1)
         OR EXISTS (SELECT 1 FROM workflow_collaborators wc WHERE wc.workflow_id = w.id AND wc.user_id = $1)
      ORDER BY w.updated_at DESC LIMIT 200`,
    [user.id, user.role === "admin"]
  );
  return <StoryboardsClient initialStoryboards={storyboards as StoryboardDto[]} workflows={workflows.rows} />;
}
