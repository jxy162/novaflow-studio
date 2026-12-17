import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminUser } from "@/lib/api-auth";
import { assertMutationOrigin, jsonError } from "@/lib/http";
import { deleteAgentLlmProfile, updateAgentLlmProfile } from "@/lib/agent/llm-config";
import { AGENT_LLM_PROVIDER_KINDS } from "@/lib/agent/providers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

const llmConfigSchema = z
  .object({
    temperature: z.number().min(0).max(2).optional(),
    supportsVision: z.boolean().optional(),
    supportsAudio: z.boolean().optional()
  })
  .passthrough();

const baseUrlSchema = z
  .union([z.string().trim().max(500), z.null()])
  .transform((value) => value ?? "")
  .optional();

const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  provider: z.enum(AGENT_LLM_PROVIDER_KINDS).optional(),
  baseUrl: baseUrlSchema,
  model: z.string().trim().min(1).max(200).optional(),
  apiKey: z.string().max(2000).optional(),
  clearApiKey: z.boolean().optional(),
  config: llmConfigSchema.optional(),
  isEnabled: z.boolean().optional(),
  isDefault: z.boolean().optional()
});

export async function PATCH(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    await requireAdminUser();
    const { id } = await context.params;
    const body = updateProfileSchema.parse(await request.json());
    const profile = await updateAgentLlmProfile(id, body);
    return NextResponse.json({ profile });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    await requireAdminUser();
    const { id } = await context.params;
    const result = await deleteAgentLlmProfile(id);
    return NextResponse.json(result);
  } catch (error) {
    return jsonError(error);
  }
}
