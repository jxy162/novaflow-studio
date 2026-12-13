import { NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";
import { assertTeamAccess, getTeam, updateTeam } from "@/lib/teams";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    const user = await apiUser();
    const { id } = await context.params;
    return NextResponse.json({ team: await getTeam(id, user) });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const { id } = await context.params;
    await assertTeamAccess(id, user, { manage: true });
    const body = z
      .object({ name: z.string().trim().min(1).max(80).optional(), description: z.string().trim().max(500).optional() })
      .parse(await request.json());
    await updateTeam(id, body);
    return NextResponse.json({ team: await getTeam(id, user) });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const { id } = await context.params;
    const access = await assertTeamAccess(id, user, { manage: true });
    if (user.role !== "admin" && access.role !== "owner") {
      return NextResponse.json({ error: "Only the team owner can delete this team" }, { status: 403 });
    }
    await query("DELETE FROM teams WHERE id = $1", [id]);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}