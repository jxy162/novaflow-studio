import { NextResponse } from "next/server";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";
import { createStoryboard, listStoryboards, listStoryboardSummaries } from "@/lib/storyboard-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const user = await apiUser();
    const url = new URL(request.url);
    const workflowId = url.searchParams.get("workflowId");
    const limit = Number(url.searchParams.get("limit") || 100);
    const list = url.searchParams.get("view") === "summary" ? listStoryboardSummaries : listStoryboards;
    const storyboards = await list(user, {
      workflowId,
      limit: Number.isFinite(limit) ? limit : 100
    });
    return NextResponse.json({ storyboards });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const storyboard = await createStoryboard(user, await request.json());
    return NextResponse.json({ storyboard }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
