import { NextResponse } from "next/server";
import { apiUser, jsonError } from "@/lib/http";
import { exportStoryboard } from "@/lib/storyboard-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  try {
    const user = await apiUser();
    const { id } = await context.params;
    const url = new URL(request.url);
    const format = url.searchParams.get("format") === "json" ? "json" : "md";
    const exported = await exportStoryboard(user, id, format);
    return new NextResponse(exported.content, {
      status: 200,
      headers: {
        "Content-Type": exported.contentType,
        "Content-Disposition": `attachment; filename="storyboard.${format}"; filename*=UTF-8''${encodeURIComponent(exported.filename)}`,
        "Cache-Control": "no-store"
      }
    });
  } catch (error) {
    return jsonError(error);
  }
}
