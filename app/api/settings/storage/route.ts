import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminUser } from "@/lib/api-auth";
import { assertMutationOrigin, jsonError } from "@/lib/http";
import { getStorageSettings, saveStorageSettings } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdminUser();
    return NextResponse.json({ settings: await getStorageSettings(true) });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    assertMutationOrigin(request);
    await requireAdminUser();
    const body = z
      .object({
        mediaRoot: z.string().trim().max(1000).optional(),
        workflowDir: z.string().trim().max(1000).optional(),
        generatedDir: z.string().trim().max(1000).optional()
      })
      .parse(await request.json());
    const settings = await saveStorageSettings(body);
    return NextResponse.json({ settings });
  } catch (error) {
    return jsonError(error);
  }
}