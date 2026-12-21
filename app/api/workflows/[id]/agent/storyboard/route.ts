import { NextResponse } from "next/server";
import { z } from "zod";
import { assertMutationOrigin, apiUser, jsonError } from "@/lib/http";
import { convertStoryboardToWorkflow } from "@/lib/agent/storyboard-agent";
import { STORYBOARD_PROMPT_MODES } from "@/lib/storyboard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** AI prompt enhancement may call an LLM; keep a buffer under the route limit. */
export const maxDuration = 300;

type Context = { params: Promise<{ id: string }> };

const convertSchema = z
  .object({
    storyboardId: z.string().trim().min(1).max(100).optional(),
    storyboardMarkdown: z.string().max(500_000).optional(),
    requirement: z.string().trim().max(4000).optional(),
    promptMode: z.enum(STORYBOARD_PROMPT_MODES).optional(),
    graph: z.unknown().optional(),
    version: z.number().int().positive().optional(),
    conversationId: z.string().trim().min(1).max(100).optional(),
    profileId: z.string().trim().min(1).max(100).optional()
  })
  .refine((value) => Boolean(value.storyboardId || value.storyboardMarkdown?.trim()), {
    message: "请提供分镜表或分镜 Markdown 内容",
    path: ["storyboardId"]
  });

export async function POST(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const { id } = await context.params;
    const body = convertSchema.parse(await request.json());
    const result = await convertStoryboardToWorkflow({
      actor: user,
      workflowId: id,
      storyboardId: body.storyboardId,
      storyboardMarkdown: body.storyboardMarkdown,
      requirement: body.requirement,
      promptMode: body.promptMode,
      graph: body.graph,
      version: body.version,
      conversationId: body.conversationId,
      profileId: body.profileId
    });
    if (new URL(request.url).searchParams.get("view") === "compact") {
      // Each solution already contains the graph and draft. Send each only once to Studio.
      return NextResponse.json({
        conversation: result.conversation,
        userMessage: result.userMessage,
        message: result.assistantMessage
      });
    }
    return NextResponse.json({ ...result, message: result.assistantMessage });
  } catch (error) {
    return jsonError(error);
  }
}
