import { NextResponse } from "next/server";
import { requireAdminUser } from "@/lib/api-auth";
import { getDesktopStorageOverview } from "@/lib/desktop-storage";
import { env } from "@/lib/env";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    if (!env().NOVAFLOW_DESKTOP) return NextResponse.json({ error: "Not found" }, { status: 404 });
    await requireAdminUser();
    return NextResponse.json(await getDesktopStorageOverview());
  } catch (error) {
    return jsonError(error);
  }
}
