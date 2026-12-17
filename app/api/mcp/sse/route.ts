import { authorizeMcpHttpRequest } from "@/lib/agent/mcp-auth";
import { handleMcpSseGet } from "@/lib/agent/mcp-http";
import { createNovaFlowMcpServer } from "@/lib/agent/mcp-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Legacy MCP SSE stream: GET /api/mcp/sse (token via Bearer header or ?token=). */
export async function GET(request: Request): Promise<Response> {
  try {
    const auth = await authorizeMcpHttpRequest(request);
    if (!auth.ok) return auth.response;
    return await handleMcpSseGet(request, {
      createServer: () => createNovaFlowMcpServer(),
      // Echo the token into the endpoint event so clients that only support a
      // ?token= URL can also authenticate their follow-up POSTs.
      sseToken: auth.token
    });
  } catch (error) {
    console.error("[mcp] SSE connection failed", error instanceof Error ? error.message : error);
    return Response.json(
      { error: "MCP SSE connection failed" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
