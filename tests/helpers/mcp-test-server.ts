import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { z } from "zod";
import type { McpHttpSessions } from "@/lib/agent/mcp-http";
import { createNovaFlowMcpServer } from "@/lib/agent/mcp-server";
import type { AgentToolContext, AgentToolDefinition } from "@/lib/agent/tool-registry";
import type { SessionUser } from "@/lib/auth";

export const testActor: SessionUser = {
  id: "desktop-admin",
  username: "desktop",
  email: "desktop@novaflow.local",
  name: "Desktop Workspace",
  role: "admin"
};

export const fakeContext: AgentToolContext = {
  actor: testActor,
  isDesktop: true,
  allowLocalFilePaths: true
};

export const echoTool: AgentToolDefinition = {
  name: "echo_test",
  title: "Echo 测试",
  description: "Echoes the supplied message.",
  inputSchema: z.object({ message: z.string() }),
  effect: "read",
  async handler(input) {
    return { text: JSON.stringify(input), data: input };
  }
};

export const explodeTool: AgentToolDefinition = {
  name: "explode_test",
  title: "Explode 测试",
  description: "Throws an error.",
  inputSchema: z.object({}),
  effect: "write",
  async handler() {
    throw new Error("boom over http");
  }
};

export function createTestMcpServer() {
  return createNovaFlowMcpServer({
    tools: [echoTool, explodeTool],
    context: fakeContext,
    resources: { catalog: true, workflows: false, runs: false }
  });
}

export function newSessions(): McpHttpSessions {
  return { streamable: new Map(), sse: new Map() };
}

export async function waitFor(condition: () => boolean, timeoutMs = 5000): Promise<void> {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) throw new Error("condition was not met in time");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

export function textContent(result: unknown): string {
  const content = (result as { content?: unknown } | null | undefined)?.content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((block): block is { type: "text"; text: string } => {
      return Boolean(block) && (block as { type?: unknown }).type === "text";
    })
    .map((block) => block.text)
    .join("\n");
}

/**
 * Tiny adapter that exposes a Web-standard route-handler function over real
 * Node HTTP so SDK clients can exercise our transport code end to end. Mirrors
 * what Next.js does for a streaming route: request -> Request, Response -> res,
 * client disconnect -> response close + abort signal.
 */
export async function startTestHttpServer(handler: (request: Request) => Promise<Response>) {
  const server = createServer((req, res) => {
    void (async () => {
      try {
        const host = req.headers.host || "127.0.0.1";
        const url = `http://${host}${req.url || "/"}`;
        const headers = new Headers();
        for (const [key, value] of Object.entries(req.headers)) {
          if (Array.isArray(value)) {
            for (const item of value) headers.append(key, item);
          } else if (value !== undefined) {
            headers.set(key, value);
          }
        }
        let body: Uint8Array | undefined;
        if (req.method !== "GET" && req.method !== "HEAD") {
          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          if (chunks.length > 0) body = new Uint8Array(Buffer.concat(chunks));
        }
        const controller = new AbortController();
        res.on("close", () => {
          if (!res.writableFinished) controller.abort();
        });
        const init: RequestInit & { duplex?: "half" } = {
          method: req.method,
          headers,
          signal: controller.signal,
          ...(body ? { body: body as unknown as BodyInit, duplex: "half" as const } : {})
        };
        const response = await handler(new Request(url, init));
        const responseHeaders: Record<string, string> = {};
        response.headers.forEach((value, key) => {
          responseHeaders[key] = value;
        });
        res.writeHead(response.status, responseHeaders);
        if (!response.body) {
          res.end();
          return;
        }
        const reader = response.body.getReader();
        res.on("close", () => {
          void reader.cancel().catch(() => undefined);
        });
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value?.byteLength) res.write(Buffer.from(value));
          }
        } catch {
          // Client disconnected mid-stream.
        }
        if (!res.writableEnded) res.end();
      } catch (error) {
        if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain" });
        if (!res.writableEnded) res.end(error instanceof Error ? error.message : "test server error");
      }
    })();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    async close() {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  };
}
