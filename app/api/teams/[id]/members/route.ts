import { NextResponse } from "next/server";
import { z } from "zod";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";
import { addTeamMember, assertTeamAccess, getTeam } from "@/lib/teams";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const { id } = await context.params;
    await assertTeamAccess(id, user, { manage: true });
    const body = z
      .object({ username: z.string().trim().min(1).max(80), role: z.enum(["admin", "member"]).default("member") })
      .parse(await request.json());
    await addTeamMember(id, body.username, body.role);
    return NextResponse.json({ team: await getTeam(id, user) }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}