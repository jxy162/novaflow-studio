import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminUser } from "@/lib/api-auth";
import { env } from "@/lib/env";
import { assertMutationOrigin, jsonError } from "@/lib/http";
import {
  disableMcp,
  enableMcp,
  getMcpDesktopState,
  rotateMcpToken
} from "@/lib/agent/mcp-settings";
import { closeAllMcpSessions } from "@/lib/agent/mcp-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store, max-age=0" };

function settingsOrigin(request: Request): string {
  const configured = env().PUBLIC_APP_URL?.trim();
  if (configured) return configured;
  return new URL(request.url).origin;
}

/** Desktop-only local MCP settings (admin only). Web mode always 404s. */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    if (!env().NOVAFLOW_DESKTOP) return NextResponse.json({ error: "Not found" }, { status: 404 });
    await requireAdminUser();
    const state = await getMcpDesktopState({ origin: settingsOrigin(request) });
    return NextResponse.json(state, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return jsonError(error);
  }
}

const actionSchema = z.object({
  action: z.enum(["enable", "disable", "rotate"])
});

/**
 * Enable / disable / rotate the local MCP token. Returns the same JSON shape as
 * GET so clients can re-render the connection config from one response.
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    if (!env().NOVAFLOW_DESKTOP) return NextResponse.json({ error: "Not found" }, { status: 404 });
    assertMutationOrigin(request);
    await requireAdminUser();
    const { action } = actionSchema.parse(await request.json());
    if (action === "enable") {
      await enableMcp();
    } else if (action === "disable") {
      await disableMcp();
      await closeAllMcpSessions().catch(() => undefined);
    } else {
      await rotateMcpToken();
      await closeAllMcpSessions().catch(() => undefined);
    }
    const state = await getMcpDesktopState({ origin: settingsOrigin(request) });
    return NextResponse.json(state, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return jsonError(error);
  }
}
