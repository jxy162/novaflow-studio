import { NextResponse } from "next/server";
import { z } from "zod";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";
import { createTeam, listTeams } from "@/lib/teams";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await apiUser();
    return NextResponse.json({ teams: await listTeams(user) });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const body = z
      .object({
        name: z.string().trim().min(1).max(80),
        description: z.string().trim().max(500).default("")
      })
      .parse(await request.json());
    const id = await createTeam(user, body.name, body.description);
    return NextResponse.json({ team: (await listTeams(user)).find((item) => item.id === id) }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}