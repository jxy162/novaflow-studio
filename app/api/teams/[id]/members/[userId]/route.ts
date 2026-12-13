import { NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";
import { assertTeamAccess, getTeam, removeTeamMember } from "@/lib/teams";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; userId: string }> };

export async function PATCH(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const { id, userId } = await context.params;
    await assertTeamAccess(id, user, { manage: true });
    const body = z.object({ role: z.enum(["admin", "member"]) }).parse(await request.json());
    const current = await query<{ role: string }>("SELECT role FROM team_members WHERE team_id = $1 AND user_id = $2", [id, userId]);
    if (current.rows[0]?.role === "owner") {
      return NextResponse.json({ error: "Cannot change the team owner role" }, { status: 400 });
    }
    await query("UPDATE team_members SET role = $3 WHERE team_id = $1 AND user_id = $2", [id, userId, body.role]);
    await query("UPDATE teams SET updated_at = now() WHERE id = $1", [id]);
    return NextResponse.json({ team: await getTeam(id, user) });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const { id, userId } = await context.params;
    await assertTeamAccess(id, user, { manage: true });
    await removeTeamMember(id, userId);
    return NextResponse.json({ team: await getTeam(id, user) });
  } catch (error) {
    return jsonError(error);
  }
}