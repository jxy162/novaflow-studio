import { NextResponse } from "next/server";
import { destroySession } from "@/lib/auth";
import { assertMutationOrigin, jsonError } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    await destroySession();
    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
