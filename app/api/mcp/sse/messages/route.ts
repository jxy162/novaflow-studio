import { authorizeMcpHttpRequest } from "@/lib/agent/mcp-auth";
import { handleMcpSsePost } from "@/lib/agent/mcp-http";
import { createNovaFlowMcpServer } from "@/lib/agent/mcp-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Legacy MCP SSE message endpoint: POST /api/mcp/sse/messages?sessionId=...
 * Responses are delivered asynchronously over the SSE stream (HTTP 202).
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const auth = await authorizeMcpHttpRequest(request);
    if (!auth.ok) return auth.response;
    return await handleMcpSsePost(request, {
      createServer: () => createNovaFlowMcpServer()
    });
  } catch (error) {
    console.error("[mcp] SSE message failed", error instanceof Error ? error.message : error);
    return Response.json(
      { error: "MCP SSE message failed" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
