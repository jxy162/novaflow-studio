import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminUser } from "@/lib/api-auth";
import { assertMutationOrigin, jsonError } from "@/lib/http";
import { createAgentLlmProfile, listAgentLlmProfilesPublic } from "@/lib/agent/llm-config";
import { AGENT_LLM_PRESETS, AGENT_LLM_PROVIDER_KINDS } from "@/lib/agent/providers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

const createProfileSchema = z.object({
  name: z.string().trim().min(1).max(100),
  provider: z.enum(AGENT_LLM_PROVIDER_KINDS),
  baseUrl: baseUrlSchema,
  model: z.string().trim().min(1).max(200),
  apiKey: z.string().max(2000).optional(),
  config: llmConfigSchema.optional(),
  isEnabled: z.boolean().optional(),
  isDefault: z.boolean().optional()
});

export async function GET() {
  try {
    await requireAdminUser();
    const profiles = await listAgentLlmProfilesPublic();
    return NextResponse.json({ profiles, presets: AGENT_LLM_PRESETS });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    const user = await requireAdminUser();
    const body = createProfileSchema.parse(await request.json());
    const profile = await createAgentLlmProfile(
      {
        name: body.name,
        provider: body.provider,
        baseUrl: body.baseUrl ?? "",
        model: body.model,
        apiKey: body.apiKey,
        config: body.config,
        isEnabled: body.isEnabled,
        isDefault: body.isDefault
      },
      user.id
    );
    return NextResponse.json({ profile }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
