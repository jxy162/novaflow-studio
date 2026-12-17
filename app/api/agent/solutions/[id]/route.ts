import { NextResponse } from "next/server";
import { z } from "zod";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";
import { updateAgentSolutionStatus } from "@/lib/agent/web-agent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

const updateSolutionStatusSchema = z.object({
  status: z.enum(["applied", "dismissed"])
});

export async function PATCH(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const { id } = await context.params;
    const body = updateSolutionStatusSchema.parse(await request.json());
    const solution = await updateAgentSolutionStatus(user, id, body.status);
    return NextResponse.json({ solution });
  } catch (error) {
    return jsonError(error);
  }
}
