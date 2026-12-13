import { NextResponse } from "next/server";
import { z } from "zod";
import { query, withTransaction } from "@/lib/db";
import { assertWorkflowAccess } from "@/lib/api-auth";
import { apiUser, assertMutationOrigin, HttpError, jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    const user = await apiUser();
    const { id } = await context.params;
    const access = await assertWorkflowAccess(id, user);
    const [teams, collaborators] = await Promise.all([
      query(
        `SELECT t.id, t.name, COALESCE(tm.role, CASE WHEN t.owner_id = $1 THEN 'owner' ELSE 'member' END) AS role
           FROM teams t LEFT JOIN team_members tm ON tm.team_id = t.id AND tm.user_id = $1
          WHERE tm.user_id = $1 OR $2::boolean = true
          ORDER BY t.name`,
        [user.id, user.role === "admin"]
      ),
      query(
        `SELECT u.id, u.username, u.name, wc.role
           FROM workflow_collaborators wc JOIN users u ON u.id = wc.user_id
          WHERE wc.workflow_id = $1
          ORDER BY u.username`,
        [id]
      )
    ]);
    return NextResponse.json({
      workflow: { id: access.id, teamId: access.team_id, canEdit: access.canEdit },
      teams: teams.rows,
      collaborators: collaborators.rows
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PUT(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const { id } = await context.params;
    await assertWorkflowAccess(id, user, { write: true });
    const body = z
      .object({
        teamId: z.string().uuid().nullable().optional(),
        collaborators: z
          .array(z.object({ username: z.string().trim().min(1).max(80), role: z.enum(["editor", "viewer"]).default("editor") }))
          .max(100)
          .default([])
      })
      .parse(await request.json());

    if (body.teamId) {
      const team = await query(
        "SELECT 1 FROM team_members WHERE team_id = $1 AND user_id = $2",
        [body.teamId, user.id]
      );
      if (!team.rowCount && user.role !== "admin") throw new HttpError(403, "You are not a member of this team");
    }

    await withTransaction(async (client) => {
      await client.query("UPDATE workflows SET team_id = $2, updated_at = now() WHERE id = $1", [id, body.teamId || null]);
      await client.query("DELETE FROM workflow_collaborators WHERE workflow_id = $1", [id]);
      for (const item of body.collaborators) {
        const found = await client.query<{ id: string }>(
          "SELECT id FROM users WHERE lower(username) = lower($1) AND is_active = true",
          [item.username]
        );
        const target = found.rows[0];
        if (!target) throw new HttpError(404, `User not found: ${item.username}`);
        if (target.id === user.id) continue;
        await client.query(
          "INSERT INTO workflow_collaborators (workflow_id, user_id, role) VALUES ($1,$2,$3) ON CONFLICT (workflow_id,user_id) DO UPDATE SET role = EXCLUDED.role",
          [id, target.id, item.role]
        );
      }
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}