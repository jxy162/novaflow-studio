import { NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db";
import { apiUser, assertMutationOrigin, HttpError, jsonError } from "@/lib/http";
import { withStorageMutationAccess } from "@/lib/storage-lock";
import { createWorkflowGraph, type WorkflowTemplate } from "@/lib/workflow";
import { writeWorkflowSnapshot } from "@/lib/workflow-files";

export const runtime = "nodejs";

export async function GET() {
  try {
    const user = await apiUser();
    const result = await query(
      `SELECT w.*, owner.username AS owner_username, t.name AS team_name,
              (SELECT count(*) FROM runs r WHERE r.workflow_id = w.id)::int AS run_count,
              (SELECT max(r.created_at) FROM runs r WHERE r.workflow_id = w.id) AS last_run_at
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
    return NextResponse.json({ workflows: result.rows });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    return await withStorageMutationAccess(async () => {
    const user = await apiUser();
    const body = z
      .object({
        name: z.string().trim().min(1).max(100),
        description: z.string().max(500).default(""),
        template: z.enum(["blank", "text-to-video", "image-to-video", "image-generation", "multi-shot", "camera-move"]).default("blank"),
        teamId: z.string().uuid().nullable().optional()
      })
      .parse(await request.json());
    if (body.teamId) {
      const team = await query("SELECT 1 FROM team_members WHERE team_id = $1 AND user_id = $2", [body.teamId, user.id]);
      if (!team.rowCount && user.role !== "admin") throw new HttpError(403, "You are not a member of this team");
    }
    const graph = createWorkflowGraph(body.template as WorkflowTemplate);
    const result = await query(
      `INSERT INTO workflows (name, description, graph, created_by, team_id)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [body.name, body.description, JSON.stringify(graph), user.id, body.teamId || null]
    );
    const workflow = result.rows[0];
    const filePath = await writeWorkflowSnapshot({
      id: workflow.id,
      name: workflow.name,
      description: workflow.description,
      graph: workflow.graph,
      version: workflow.version,
      createdBy: workflow.created_by,
      updatedBy: user.id,
      updatedAt: workflow.updated_at
    }).catch((error) => {
      console.warn("[workflow-snapshot]", error);
      return null;
    });
    if (filePath) await query("UPDATE workflows SET file_path = $2 WHERE id = $1", [workflow.id, filePath]).catch(() => undefined);
    return NextResponse.json({ workflow }, { status: 201 });
    });
  } catch (error) {
    return jsonError(error);
  }
}
