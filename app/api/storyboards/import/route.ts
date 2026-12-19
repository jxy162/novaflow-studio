import { NextResponse } from "next/server";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";
import { importStoryboard } from "@/lib/storyboard-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const result = await importStoryboard(user, await request.json());
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
