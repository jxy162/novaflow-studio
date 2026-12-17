import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminUser } from "@/lib/api-auth";
import { migrateDesktopStorage } from "@/lib/desktop-storage";
import { env } from "@/lib/env";
import { assertMutationOrigin, jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    if (!env().NOVAFLOW_DESKTOP) return NextResponse.json({ error: "Not found" }, { status: 404 });
    assertMutationOrigin(request);
    await requireAdminUser();
    const body = z
      .object({
        assetRoot: z.string().trim().min(1).max(1000),
        workflowDir: z.string().trim().min(1).max(1000)
      })
      .parse(await request.json());
    return NextResponse.json(await migrateDesktopStorage(body));
  } catch (error) {
    return jsonError(error);
  }
}
