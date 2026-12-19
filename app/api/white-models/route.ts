import { NextResponse } from "next/server";
import { apiUser, assertMutationOrigin, jsonError } from "@/lib/http";
import { createWhiteModel, listWhiteModels } from "@/lib/character-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const user = await apiUser();
    const url = new URL(request.url);
    const limit = Number(url.searchParams.get("limit") || 200);
    return NextResponse.json({ whiteModels: await listWhiteModels(user, Number.isFinite(limit) ? limit : 200) });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    const user = await apiUser();
    const whiteModel = await createWhiteModel(user, await request.json());
    return NextResponse.json({ whiteModel }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
