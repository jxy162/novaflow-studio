import { NextResponse } from "next/server";
import { getAdminSnapshot } from "@/lib/admin";
import { requireAdminUser } from "@/lib/api-auth";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdminUser();
    return NextResponse.json(await getAdminSnapshot());
  } catch (error) {
    return jsonError(error);
  }
}
