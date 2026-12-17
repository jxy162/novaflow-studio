import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { jsonError } from "@/lib/http";
import { listAgentLlmProfilesPublic } from "@/lib/agent/llm-config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireApiUser();
    const profiles = await listAgentLlmProfilesPublic();
    const enabled = profiles.filter((profile) => profile.isEnabled);
    const selected = enabled.find((profile) => profile.isDefault) ?? enabled[0];
    if (!selected) return NextResponse.json({ available: false });
    return NextResponse.json({
      available: true,
      defaultProfile: {
        id: selected.id,
        name: selected.name,
        provider: selected.provider,
        model: selected.model,
        supportsVision: selected.config?.supportsVision !== false
      }
    });
  } catch (error) {
    return jsonError(error);
  }
}
