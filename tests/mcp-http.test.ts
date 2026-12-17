import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import {
  closeAllMcpSessions,
  handleMcpSseGet,
  handleMcpSsePost,
  handleStreamableMcpRequest
} from "@/lib/agent/mcp-http";
import {
  createTestMcpServer,
  newSessions,
  startTestHttpServer,
  textContent,
  waitFor
} from "./helpers/mcp-test-server";

describe("MCP Streamable HTTP handler", () => {
  it("supports stateful SDK sessions: initialize, tools/list, tools/call, resources/read and DELETE", async () => {
    const sessions = newSessions();
    const httpServer = await startTestHttpServer((request) =>
      handleStreamableMcpRequest(request, { sessions, createServer: createTestMcpServer })
    );
    const transport = new StreamableHTTPClientTransport(new URL(`${httpServer.url}/api/mcp`));
    const client = new Client({ name: "vitest-streamable", version: "1.0.0" });
    try {
      await client.connect(transport);
      expect(transport.sessionId).toBeTruthy();
      expect(sessions.streamable.size).toBe(1);

      const listed = await client.listTools();
      expect(listed.tools.map((tool) => tool.name)).toEqual(["echo_test", "explode_test"]);

      const called = await client.callTool({
        name: "echo_test",
        arguments: { message: "over streamable http" }
      });
      expect(called.isError).toBeFalsy();
      expect(JSON.parse(textContent(called))).toEqual({ message: "over streamable http" });

      const failed = await client.callTool({ name: "explode_test", arguments: {} });
      expect(failed.isError).toBe(true);
      expect(textContent(failed)).toContain("boom over http");

      const catalog = await client.readResource({ uri: "novaflow://node-catalog" });
      expect(catalog.contents[0]).toMatchObject({ mimeType: "application/json" });

      // Non-initialize POSTs without a session id are rejected as JSON-RPC errors.
      const missingSession = await fetch(`${httpServer.url}/api/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream"
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })
      });
      expect(missingSession.status).toBe(400);
      expect(((await missingSession.json()) as { error: { code: number } }).error.code).toBe(-32000);

      // Unknown sessions are 404.
      const bogus = await fetch(`${httpServer.url}/api/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-session-id": "does-not-exist"
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })
      });
      expect(bogus.status).toBe(404);

      // Explicit session termination removes the server-side session.
      await transport.terminateSession();
      await waitFor(() => sessions.streamable.size === 0);
    } finally {
      await client.close().catch(() => undefined);
      await closeAllMcpSessions(sessions);
      await httpServer.close();
    }
  }, 30_000);
});

describe("MCP legacy SSE handler", () => {
  it("supports SDK SSEClientTransport with a query-only token (endpoint event carries token)", async () => {
    const token = "sse-test-token";
    const sessions = newSessions();
    const httpServer = await startTestHttpServer(async (request) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/mcp/sse" && request.method === "GET") {
        return handleMcpSseGet(request, {
          sessions,
          createServer: createTestMcpServer,
          sseToken: token,
          sseKeepAliveMs: 0
        });
      }
      if (url.pathname === "/api/mcp/sse/messages" && request.method === "POST") {
        // Emulates auth: only the token echoed in the endpoint event can pass.
        const queryToken = url.searchParams.get("token");
        const header = request.headers.get("authorization");
        if (queryToken !== token && header !== `Bearer ${token}`) {
          return Response.json({ error: "Unauthorized" }, { status: 401 });
        }
        return handleMcpSsePost(request, { sessions, createServer: createTestMcpServer });
      }
      return new Response("Not found", { status: 404 });
    });
    const transport = new SSEClientTransport(new URL(`${httpServer.url}/api/mcp/sse?token=${token}`));
    const client = new Client({ name: "vitest-sse", version: "1.0.0" });
    try {
      await client.connect(transport);
      await waitFor(() => sessions.sse.size === 1);

      const listed = await client.listTools();
      expect(listed.tools.map((tool) => tool.name)).toEqual(["echo_test", "explode_test"]);

      const called = await client.callTool({
        name: "echo_test",
        arguments: { message: "over legacy sse" }
      });
      expect(called.isError).toBeFalsy();
      expect(JSON.parse(textContent(called))).toEqual({ message: "over legacy sse" });

      const failed = await client.callTool({ name: "explode_test", arguments: {} });
      expect(failed.isError).toBe(true);
      expect(textContent(failed)).toContain("boom over http");

      const catalog = await client.readResource({ uri: "novaflow://node-catalog" });
      expect(catalog.contents[0]).toMatchObject({ mimeType: "application/json" });
    } finally {
      await client.close().catch(() => undefined);
      await closeAllMcpSessions(sessions);
      await waitFor(() => sessions.sse.size === 0);
      await httpServer.close();
    }
  }, 30_000);

  it("streams the endpoint event and cleans up when the SSE client aborts", async () => {
    const token = "abort-test-token";
    const sessions = newSessions();
    const httpServer = await startTestHttpServer(async (request) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/mcp/sse" && request.method === "GET") {
        return handleMcpSseGet(request, {
          sessions,
          createServer: createTestMcpServer,
          sseToken: token,
          sseKeepAliveMs: 0
        });
      }
      return new Response("Not found", { status: 404 });
    });
    const controller = new AbortController();
    try {
      const response = await fetch(`${httpServer.url}/api/mcp/sse?token=${token}`, {
        headers: { accept: "text/event-stream" },
        signal: controller.signal
      });
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/event-stream");
      const reader = response.body!.getReader();
      const first = await reader.read();
      const text = new TextDecoder().decode(first.value);
      expect(text).toContain("event: endpoint");
      expect(text).toContain("data: /api/mcp/sse/messages?sessionId=");
      expect(text).toContain(`token=${token}`);
      await waitFor(() => sessions.sse.size === 1);

      controller.abort();
      await reader.cancel().catch(() => undefined);
      await waitFor(() => sessions.sse.size === 0);
    } finally {
      controller.abort();
      await closeAllMcpSessions(sessions);
      await httpServer.close();
    }
  }, 20_000);

  it("rejects message POSTs without a session id or for unknown sessions", async () => {
    const sessions = newSessions();
    const httpServer = await startTestHttpServer((request) =>
      handleMcpSsePost(request, { sessions, createServer: createTestMcpServer })
    );
    try {
      const missing = await fetch(`${httpServer.url}/api/mcp/sse/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}"
      });
      expect(missing.status).toBe(400);
      const unknown = await fetch(`${httpServer.url}/api/mcp/sse/messages?sessionId=nope`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}"
      });
      expect(unknown.status).toBe(404);
    } finally {
      await httpServer.close();
    }
  }, 20_000);
});
