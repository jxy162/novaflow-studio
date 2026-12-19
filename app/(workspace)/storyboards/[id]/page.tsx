import { notFound } from "next/navigation";
import { query } from "@/lib/db";
import { requirePageUser } from "@/lib/auth";
import { listCharacters, listWhiteModels } from "@/lib/character-service";
import { getStoryboard } from "@/lib/storyboard-service";
import { StoryboardEditor } from "./storyboard-editor";

export const dynamic = "force-dynamic";

export default async function StoryboardEditorPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePageUser();
  const { id } = await params;
  const storyboard = await getStoryboard(user, id);
  if (!storyboard) notFound();
  const [characters, whiteModels, workflows] = await Promise.all([
    listCharacters(user),
    listWhiteModels(user),
    query<{ id: string; name: string }>(
      `SELECT w.id, w.name
         FROM workflows w
        WHERE $2::boolean = true
           OR w.created_by = $1
           OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = w.team_id AND tm.user_id = $1)
           OR EXISTS (SELECT 1 FROM workflow_collaborators wc WHERE wc.workflow_id = w.id AND wc.user_id = $1)
        ORDER BY w.updated_at DESC LIMIT 200`,
      [user.id, user.role === "admin"]
    )
  ]);
  return (
    <StoryboardEditor
      initialStoryboard={storyboard}
      characters={characters}
      whiteModels={whiteModels}
      workflows={workflows.rows}
    />
  );
}
