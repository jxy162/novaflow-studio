import { randomUUID } from "node:crypto";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import {
  JSONRPCMessageSchema,
  type JSONRPCMessage,
  type MessageExtraInfo
} from "@modelcontextprotocol/sdk/types.js";

export const DEFAULT_SSE_ENDPOINT = "/api/mcp/sse/messages";
export const DEFAULT_SSE_KEEPALIVE_MS = 15_000;

export type WebSSEServerTransportOptions = {
  /** Path (optionally with query) that clients POST JSON-RPC messages to. */
  endpoint?: string;
  /** Optional fixed session id; defaults to a random UUID. */
  sessionId?: string;
  /**
   * Token echoed into the `endpoint` event so clients configured with only a
   * `?token=` URL can authenticate their POSTs (the POST query accepts it).
   */
  token?: string | null;
  /** Comment-frame interval; <= 0 disables keepalive. Defaults to 15s. */
  keepAliveMs?: number;
};

/**
 * Minimal server transport for the legacy MCP SSE transport, implemented with
 * Web Standard Request/Response + ReadableStream so it can run inside a Next.js
 * App Router route handler (the SDK's SSEServerTransport requires a Node
 * ServerResponse and cannot be used here).
 *
 * Flow:
 *   GET  /api/mcp/sse           -> `createResponse()` (streams `event: endpoint`)
 *   POST /api/mcp/sse/messages  -> `handleMessage(body)` then HTTP 202
 *
 * Server -> client messages are written as `event: message` frames. Closing the
 * stream (client disconnect / abort / explicit close) is idempotent and invokes
 * `onclose`, which callers use to evict the session.
 */
export class WebSSEServerTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage, extra?: MessageExtraInfo) => void;

  private readonly _endpoint: string;
  private readonly _sessionId: string;
  private readonly _token: string | null;
  private readonly _keepAliveMs: number;
  private readonly _encoder = new TextEncoder();
  private readonly _stream: ReadableStream<Uint8Array>;
  private _controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  private _keepAliveTimer: ReturnType<typeof setInterval> | undefined;
  private _started = false;
  private _closed = false;

  constructor(options: WebSSEServerTransportOptions = {}) {
    this._endpoint = options.endpoint || DEFAULT_SSE_ENDPOINT;
    this._sessionId = options.sessionId || randomUUID();
    this._token = options.token || null;
    this._keepAliveMs = options.keepAliveMs ?? DEFAULT_SSE_KEEPALIVE_MS;
    this._stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        this._controller = controller;
      },
      cancel: () => {
        // Client went away; release the MCP server and session entry.
        void this.close();
      }
    });
  }

  get sessionId(): string {
    return this._sessionId;
  }

  get closed(): boolean {
    return this._closed;
  }

  endpointUrl(): string {
    const query = new URLSearchParams({ sessionId: this._sessionId });
    if (this._token) query.set("token", this._token);
    const separator = this._endpoint.includes("?") ? "&" : "?";
    return `${this._endpoint}${separator}${query.toString()}`;
  }

  /** Response to return from the initial GET request. Call after `start()`. */
  createResponse(): Response {
    return new Response(this._stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no"
      }
    });
  }

  async start(): Promise<void> {
    if (this._closed) throw new Error("SSE transport is closed");
    if (this._started) return;
    this._started = true;
    this._write(`event: endpoint\ndata: ${this.endpointUrl()}\n\n`);
    this._startKeepAlive();
  }

  /** Parses and dispatches one JSON-RPC message received from a POST body. */
  async handleMessage(message: unknown, extra?: MessageExtraInfo): Promise<void> {
    let parsed: JSONRPCMessage;
    try {
      parsed = JSONRPCMessageSchema.parse(message);
    } catch (error) {
      const wrapped = error instanceof Error ? error : new Error(String(error));
      this.onerror?.(wrapped);
      throw wrapped;
    }
    this.onmessage?.(parsed, extra);
  }

  async send(message: JSONRPCMessage): Promise<void> {
    this._write(`event: message\ndata: ${JSON.stringify(message)}\n\n`);
  }

  async close(): Promise<void> {
    if (this._closed) return;
    this._closed = true;
    if (this._keepAliveTimer) {
      clearInterval(this._keepAliveTimer);
      this._keepAliveTimer = undefined;
    }
    const controller = this._controller;
    this._controller = null;
    try {
      controller?.close();
    } catch {
      // Stream was already cancelled by the consumer.
    }
    this.onclose?.();
  }

  private _startKeepAlive(): void {
    if (this._keepAliveMs <= 0) return;
    const timer = setInterval(() => {
      try {
        this._write(": keepalive\n\n");
      } catch {
        void this.close();
      }
    }, this._keepAliveMs);
    const unref = (timer as unknown as { unref?: () => void }).unref;
    if (typeof unref === "function") unref.call(timer);
    this._keepAliveTimer = timer;
  }

  private _write(chunk: string): void {
    if (this._closed || !this._controller) throw new Error("SSE transport is not connected");
    this._controller.enqueue(this._encoder.encode(chunk));
  }
}
