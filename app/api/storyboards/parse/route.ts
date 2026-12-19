import { NextResponse } from "next/server";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";
import { previewStoryboardImport } from "@/lib/storyboard-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const preview = await previewStoryboardImport(user, await request.json());
    return NextResponse.json({ preview });
  } catch (error) {
    return jsonError(error);
  }
}
