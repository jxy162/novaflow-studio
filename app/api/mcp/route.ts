import { authorizeMcpHttpRequest } from "@/lib/agent/mcp-auth";
import { handleStreamableMcpRequest } from "@/lib/agent/mcp-http";
import { createNovaFlowMcpServer } from "@/lib/agent/mcp-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(request: Request): Promise<Response> {
  try {
    const auth = await authorizeMcpHttpRequest(request);
    if (!auth.ok) return auth.response;
    return await handleStreamableMcpRequest(request, {
      createServer: () => createNovaFlowMcpServer()
    });
  } catch (error) {
    console.error("[mcp] streamable HTTP request failed", error instanceof Error ? error.message : error);
    return Response.json(
      { error: "MCP request failed" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function GET(request: Request): Promise<Response> {
  return handle(request);
}

export async function POST(request: Request): Promise<Response> {
  return handle(request);
}

export async function DELETE(request: Request): Promise<Response> {
  return handle(request);
}
