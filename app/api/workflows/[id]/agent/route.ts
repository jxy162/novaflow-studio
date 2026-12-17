import { NextResponse } from "next/server";
import { z } from "zod";
import { assertWorkflowAccess } from "@/lib/api-auth";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";
import {
  generateAgentProposals,
  getAgentConversationDetail,
  getAgentConversationList
} from "@/lib/agent/web-agent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Self-hosted Node can spend minutes in the planning agent (multiple LLM/tool steps). */
export const maxDuration = 300;

type Context = { params: Promise<{ id: string }> };

const generateProposalsSchema = z.object({
  requirement: z.string().trim().min(1).max(4000),
  graph: z.unknown().optional(),
  version: z.number().int().positive().optional(),
  conversationId: z.string().trim().min(1).max(100).optional(),
  assetIds: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
  profileId: z.string().trim().min(1).max(100).optional()
});

export async function GET(request: Request, context: Context) {
  try {
    const user = await apiUser();
    const { id } = await context.params;
    // Conversation list/detail is read-only: any user who can read the workflow.
    await assertWorkflowAccess(id, user);

    const url = new URL(request.url);
    const conversationId = url.searchParams.get("conversationId")?.trim();
    if (conversationId) {
      return NextResponse.json(await getAgentConversationDetail(user, id, conversationId));
    }
    return NextResponse.json({ conversations: await getAgentConversationList(user, id) });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const { id } = await context.params;
    const body = generateProposalsSchema.parse(await request.json());
    // `generateAgentProposals` performs the write-access check, version check,
    // read-only agent run and transactional persistence.
    const result = await generateAgentProposals({
      actor: user,
      workflowId: id,
      requirement: body.requirement,
      graph: body.graph,
      version: body.version,
      conversationId: body.conversationId,
      assetIds: body.assetIds,
      profileId: body.profileId
    });
    // `assistantMessage` is the canonical field; `message` is kept as a
    // compatibility alias for clients (e.g. the studio agent panel) that read
    // the new assistant message from `data.message`.
    return NextResponse.json({ ...result, message: result.assistantMessage });
  } catch (error) {
    return jsonError(error);
  }
}
