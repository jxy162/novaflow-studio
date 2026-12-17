import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  DEFAULT_SSE_ENDPOINT,
  DEFAULT_SSE_KEEPALIVE_MS,
  WebSSEServerTransport
} from "./mcp-sse-transport";

/**
 * Upper bound for an MCP POST body. Large enough for a base64 `dataUrl` import
 * of the default 64 MB upload limit; local + bearer-token protected only.
 */
export const MCP_MAX_REQUEST_BYTES = 128 * 1024 * 1024;

export type StreamableMcpSession = {
  transport: WebStandardStreamableHTTPServerTransport;
  server: McpServer;
};

export type McpHttpSessions = {
  streamable: Map<string, StreamableMcpSession>;
  sse: Map<string, WebSSEServerTransport>;
};

// Store on globalThis so sessions survive Next.js dev HMR / route re-evaluation.
declare global {
  // eslint-disable-next-line no-var
  var __novaflowMcpHttpSessions: McpHttpSessions | undefined;
}

export function getMcpHttpSessions(): McpHttpSessions {
  if (!globalThis.__novaflowMcpHttpSessions) {
    globalThis.__novaflowMcpHttpSessions = {
      streamable: new Map<string, StreamableMcpSession>(),
      sse: new Map<string, WebSSEServerTransport>()
    };
  }
  return globalThis.__novaflowMcpHttpSessions;
}

export type McpHttpHandlerOptions = {
  /** Factory for the MCP server behind each new session. */
  createServer: () => Promise<McpServer>;
  /** Override the session registry (tests); defaults to the process-wide one. */
  sessions?: McpHttpSessions;
  /** Max POST body bytes; defaults to MCP_MAX_REQUEST_BYTES. */
  maxRequestBodySize?: number;
  /** Path echoed in the legacy SSE `endpoint` event. */
  sseEndpoint?: string;
  /** Token appended to the legacy SSE endpoint event (query-auth POSTs). */
  sseToken?: string;
  /** Legacy SSE keepalive interval; <= 0 disables it. */
  sseKeepAliveMs?: number;
  /** Close the SSE transport when the GET Request signal aborts. Defaults to true. */
  closeOnRequestAbort?: boolean;
};

function jsonRpcError(
  status: number,
  code: number,
  message: string,
  headers: Record<string, string> = {}
): Response {
  return new Response(
    JSON.stringify({ jsonrpc: "2.0", error: { code, message }, id: null }),
    {
      status,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        ...headers
      }
    }
  );
}

export async function readMcpJsonBody(
  request: Request,
  maxBytes: number = MCP_MAX_REQUEST_BYTES
): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { ok: false, response: jsonRpcError(413, -32000, "Payload Too Large") };
  }
  let text: string;
  try {
    text = await request.text();
  } catch {
    return { ok: false, response: jsonRpcError(400, -32700, "Parse error: unable to read request body") };
  }
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    return { ok: false, response: jsonRpcError(413, -32000, "Payload Too Large") };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, response: jsonRpcError(400, -32700, "Parse error: invalid JSON") };
  }
}

/** Whether a parsed POST body contains an `initialize` request. */
export function isMcpInitializePayload(value: unknown): boolean {
  const messages = Array.isArray(value) ? value : [value];
  return messages.some((message) => {
    if (!message || typeof message !== "object") return false;
    const record = message as { method?: unknown; id?: unknown };
    return record.method === "initialize" && record.id !== undefined && record.id !== null;
  });
}

async function disposeStreamableSession(
  sessionId: string | undefined,
  transport: WebStandardStreamableHTTPServerTransport,
  server: McpServer,
  sessions: McpHttpSessions
): Promise<void> {
  if (sessionId) sessions.streamable.delete(sessionId);
  await Promise.allSettled([transport.close(), server.close()]);
}

/**
 * Handles GET/POST/DELETE for the Streamable HTTP MCP endpoint. Stateful:
 * an `initialize` POST creates a transport + McpServer keyed by
 * `mcp-session-id`; later requests and DELETE are routed to that session.
 * Authentication is the caller's (route's) responsibility.
 */
export async function handleStreamableMcpRequest(
  request: Request,
  options: McpHttpHandlerOptions
): Promise<Response> {
  const sessions = options.sessions ?? getMcpHttpSessions();
  const maxRequestBodySize = options.maxRequestBodySize ?? MCP_MAX_REQUEST_BYTES;
  const method = request.method.toUpperCase();
  const sessionIdHeader = request.headers.get("mcp-session-id")?.trim();

  if (method === "GET" || method === "DELETE") {
    if (!sessionIdHeader) {
      return jsonRpcError(400, -32000, "Bad Request: Mcp-Session-Id header is required");
    }
    const session = sessions.streamable.get(sessionIdHeader);
    if (!session) return jsonRpcError(404, -32001, "Session not found");
    return session.transport.handleRequest(request);
  }

  if (method !== "POST") {
    return jsonRpcError(405, -32000, "Method not allowed", { Allow: "GET, POST, DELETE" });
  }

  if (sessionIdHeader) {
    const session = sessions.streamable.get(sessionIdHeader);
    if (!session) return jsonRpcError(404, -32001, "Session not found");
    return session.transport.handleRequest(request);
  }

  // No session header: the only valid request is a new `initialize`. Parse the
  // body once so the transport can consume it as `parsedBody`.
  const body = await readMcpJsonBody(request, maxRequestBodySize);
  if (!body.ok) return body.response;
  if (!isMcpInitializePayload(body.value)) {
    return jsonRpcError(400, -32000, "Bad Request: Mcp-Session-Id header is required");
  }

  let server: McpServer;
  try {
    server = await options.createServer();
  } catch (error) {
    console.error("[mcp] failed to create server", error instanceof Error ? error.message : error);
    return jsonRpcError(500, -32603, "Internal error: failed to create MCP server");
  }

  let sessionId: string | undefined;
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
    onsessioninitialized: (id) => {
      sessionId = id;
      sessions.streamable.set(id, { transport, server });
    },
    onsessionclosed: (id) => {
      sessions.streamable.delete(id);
    },
    maxRequestBodySize
  });
  // Set before connect so Protocol.connect wraps (instead of replaces) it.
  transport.onclose = () => {
    if (sessionId) sessions.streamable.delete(sessionId);
  };

  try {
    await server.connect(transport);
    const response = await transport.handleRequest(request, { parsedBody: body.value });
    if (!sessionId) {
      // Initialization did not complete (bad Accept/Content-Type, invalid
      // initialize, ...). The session was never registered: release resources.
      await disposeStreamableSession(undefined, transport, server, sessions);
    }
    return response;
  } catch (error) {
    await disposeStreamableSession(sessionId, transport, server, sessions);
    throw error;
  }
}

/**
 * Opens a legacy SSE stream: creates the Web SSE transport, wires an McpServer
 * to it, registers the session, and returns the streaming response. The
 * endpoint event carries the session id (and, when provided, the token).
 */
export async function handleMcpSseGet(
  request: Request,
  options: McpHttpHandlerOptions
): Promise<Response> {
  const sessions = options.sessions ?? getMcpHttpSessions();
  const transport = new WebSSEServerTransport({
    endpoint: options.sseEndpoint || DEFAULT_SSE_ENDPOINT,
    token: options.sseToken,
    keepAliveMs: options.sseKeepAliveMs ?? DEFAULT_SSE_KEEPALIVE_MS
  });
  const sessionId = transport.sessionId;
  transport.onclose = () => {
    if (sessions.sse.get(sessionId) === transport) sessions.sse.delete(sessionId);
  };
  sessions.sse.set(sessionId, transport);

  let server: McpServer | undefined;
  try {
    server = await options.createServer();
    await server.connect(transport);
  } catch (error) {
    sessions.sse.delete(sessionId);
    await Promise.allSettled([transport.close(), server?.close()]);
    throw error;
  }

  if (options.closeOnRequestAbort !== false) {
    const abort = () => {
      void transport.close().catch(() => undefined);
    };
    if (request.signal.aborted) abort();
    else request.signal.addEventListener("abort", abort, { once: true });
  }
  return transport.createResponse();
}

/**
 * Handles a legacy SSE client POST: `?sessionId=...` selects the open stream,
 * then the JSON-RPC message is dispatched through the transport (which sends
 * any response back over the SSE stream). Returns 202 Accepted.
 */
export async function handleMcpSsePost(
  request: Request,
  options: McpHttpHandlerOptions
): Promise<Response> {
  let sessionId: string | null = null;
  try {
    sessionId = new URL(request.url).searchParams.get("sessionId");
  } catch {
    sessionId = null;
  }
  if (!sessionId) {
    return jsonRpcError(400, -32000, "Bad Request: sessionId query parameter is required");
  }
  const sessions = options.sessions ?? getMcpHttpSessions();
  const transport = sessions.sse.get(sessionId);
  if (!transport || transport.closed) {
    if (transport) sessions.sse.delete(sessionId);
    return jsonRpcError(404, -32001, "Session not found");
  }
  const contentType = (request.headers.get("content-type") || "").toLowerCase();
  if (!contentType.includes("application/json")) {
    return jsonRpcError(415, -32000, "Unsupported Media Type: Content-Type must be application/json");
  }
  const body = await readMcpJsonBody(request, options.maxRequestBodySize);
  if (!body.ok) return body.response;
  try {
    await transport.handleMessage(body.value);
  } catch {
    return jsonRpcError(400, -32700, "Invalid message");
  }
  return new Response("Accepted", {
    status: 202,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }
  });
}

/** Closes every streamable and SSE session (used on disable/rotate and tests). */
export async function closeAllMcpSessions(
  sessions: McpHttpSessions = getMcpHttpSessions()
): Promise<void> {
  const tasks: Array<Promise<unknown>> = [];
  for (const [id, session] of [...sessions.streamable]) {
    sessions.streamable.delete(id);
    tasks.push(session.transport.close().catch(() => undefined));
    tasks.push(session.server.close().catch(() => undefined));
  }
  for (const [id, transport] of [...sessions.sse]) {
    sessions.sse.delete(id);
    tasks.push(transport.close().catch(() => undefined));
  }
  await Promise.allSettled(tasks);
}
