/**
 * NovaFlow Studio MCP stdio bridge.
 *
 * Some MCP clients only speak stdio. This process is launched by such a client
 * (with ELECTRON_RUN_AS_NODE=1 and the NovaFlow executable as the command) and
 * transparently forwards the MCP protocol to the already-running desktop app's
 * Streamable HTTP endpoint:
 *
 *   stdin/stdout (MCP stdio)  <->  Client + StreamableHTTPClientTransport
 *                                   -> NOVAFLOW_MCP_URL (Authorization: Bearer ...)
 *
 * It advertises the upstream server's name/version/capabilities/instructions,
 * forwards every request method generically (tools, resources, prompts,
 * completion, logging, ...), forwards notifications, progress and
 * cancellation. stdout is reserved for MCP JSON-RPC; diagnostics go to stderr.
 */
import process from "node:process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ResultSchema } from "@modelcontextprotocol/sdk/types.js";
import type { ServerCapabilities } from "@modelcontextprotocol/sdk/types.js";
import packageJson from "../package.json";

const BRIDGE_VERSION: string = packageJson.version || "1.6.8";
const FALLBACK_SERVER_INFO = { name: "novaflow-studio", version: BRIDGE_VERSION };
const UPSTREAM_REQUEST_TIMEOUT_MS = 30 * 60_000;
// Matches the HTTP endpoint's request body cap so large `dataUrl` asset imports
// are not rejected earlier by the stdio framing layer.
const STDIO_MAX_BUFFER_BYTES = 128 * 1024 * 1024;
const LOG_PREFIX = "[novaflow-mcp]";

function logError(message: string, error?: unknown): void {
  let detail = "";
  if (error !== undefined) {
    detail = error instanceof Error ? error.stack || error.message : String(error);
  }
  // stderr only: stdout is the MCP JSON-RPC channel.
  process.stderr.write(`${LOG_PREFIX} ${message}${detail ? `: ${detail}` : ""}\n`);
}

async function main(): Promise<void> {
  const url = process.env.NOVAFLOW_MCP_URL?.trim();
  const token = process.env.NOVAFLOW_MCP_TOKEN?.trim();
  if (!url || !token) {
    logError("缺少环境变量 NOVAFLOW_MCP_URL 或 NOVAFLOW_MCP_TOKEN；请从 NovaFlow Studio 的 MCP 设置复制配置");
    process.exit(1);
  }
  let serverUrl: URL;
  try {
    serverUrl = new URL(url);
  } catch {
    logError("无效的 NOVAFLOW_MCP_URL");
    process.exit(1);
  }
  if (serverUrl.protocol !== "http:" && serverUrl.protocol !== "https:") {
    logError("NOVAFLOW_MCP_URL 必须使用 http 或 https");
    process.exit(1);
  }

  let client: Client | undefined;
  let httpTransport: StreamableHTTPClientTransport | undefined;
  let downstream: Server | undefined;
  let downstreamReady = false;
  let shuttingDown = false;
  const pendingNotifications: Array<Parameters<Server["notification"]>[0]> = [];

  const shutdown = async (code: number): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      await downstream?.close();
    } catch {}
    try {
      // Best effort: tell the desktop server to drop this Streamable HTTP
      // session so repeated bridge launches do not leak sessions.
      if (httpTransport?.sessionId) {
        await Promise.race([
          httpTransport.terminateSession(),
          new Promise((resolve) => setTimeout(resolve, 1500))
        ]);
      }
    } catch {}
    try {
      await client?.close();
    } catch {}
    process.exit(code);
  };

  process.on("uncaughtException", (error) => {
    logError("uncaught exception", error);
    void shutdown(1);
  });
  process.on("unhandledRejection", (reason) => {
    logError("unhandled rejection", reason);
    void shutdown(1);
  });
  process.stdout.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EPIPE") {
      void shutdown(0);
      return;
    }
    logError("stdout error", error);
  });

  const forwardUpstreamNotification = async (notification: unknown): Promise<void> => {
    const typed = notification as Parameters<Server["notification"]>[0];
    if (!downstream || !downstreamReady) {
      pendingNotifications.push(typed);
      return;
    }
    try {
      await downstream.notification(typed);
    } catch (error) {
      logError("转发上游 MCP 通知失败", error);
    }
  };

  client = new Client(
    { name: "novaflow-studio-mcp-bridge", version: BRIDGE_VERSION },
    { capabilities: {} }
  );
  // Set on the instance (not a constructor option): Protocol forwards
  // notifications without a dedicated handler here.
  client.fallbackNotificationHandler = async (notification) => {
    await forwardUpstreamNotification(notification);
  };
  client.onerror = (error) => {
    logError("上游 MCP 连接错误", error);
  };
  client.onclose = () => {
    logError("上游 MCP 连接已关闭");
    void shutdown(1);
  };

  httpTransport = new StreamableHTTPClientTransport(serverUrl, {
    requestInit: {
      headers: { Authorization: `Bearer ${token}` }
    }
  });

  try {
    await client.connect(httpTransport);
  } catch (error) {
    logError(`无法连接 NovaFlow 本地 MCP 服务 (${serverUrl.origin}${serverUrl.pathname})`, error);
    try {
      await httpTransport.close();
    } catch {}
    process.exit(1);
  }

  const upstreamInfo = client.getServerVersion();
  const serverInfo =
    upstreamInfo && upstreamInfo.name && upstreamInfo.version
      ? upstreamInfo
      : FALLBACK_SERVER_INFO;
  const capabilities: ServerCapabilities = {
    ...(client.getServerCapabilities() ?? { tools: {} })
  };
  const instructions = client.getInstructions();

  downstream = new Server(serverInfo, {
    capabilities,
    ...(instructions ? { instructions } : {})
  });
  // Generic pass-through: every request method the SDK does not handle itself
  // (tools/*, resources/*, prompts/*, completion/*, logging/*, ...) is
  // forwarded to the upstream desktop server.
  downstream.fallbackRequestHandler = async (request, extra) => {
    const params = request.params as
      | { _meta?: { progressToken?: string | number }; [key: string]: unknown }
      | undefined;
    const downstreamProgressToken = params?._meta?.progressToken;
    const options: Parameters<Client["request"]>[2] = {
      signal: extra.signal,
      timeout: UPSTREAM_REQUEST_TIMEOUT_MS
    };
    if (downstreamProgressToken !== undefined) {
      options.onprogress = (progress) => {
        // Re-map the upstream progress token to the one the stdio client
        // supplied, then forward the notification.
        void extra
          .sendNotification({
            method: "notifications/progress",
            params: { ...progress, progressToken: downstreamProgressToken }
          })
          .catch((error) => logError("转发进度通知失败", error));
      };
    }
    return await client!.request(
      { method: request.method, params: request.params } as Parameters<Client["request"]>[0],
      ResultSchema,
      options
    );
  };
  downstream.onerror = (error) => {
    logError("stdio 下游 MCP 服务错误", error);
  };
  downstream.onclose = () => {
    void shutdown(0);
  };

  try {
    await downstream.connect(
      new StdioServerTransport(process.stdin, process.stdout, {
        maxBufferSize: STDIO_MAX_BUFFER_BYTES
      })
    );
  } catch (error) {
    logError("无法启动 stdio MCP 服务", error);
    await shutdown(1);
  }
  downstreamReady = true;
  for (const notification of pendingNotifications.splice(0)) {
    try {
      await downstream.notification(notification);
    } catch (error) {
      logError("转发排队的上游通知失败", error);
    }
  }

  const onStdinClosed = () => {
    void shutdown(0);
  };
  process.stdin.once("end", onStdinClosed);
  process.stdin.once("close", onStdinClosed);
  process.once("SIGINT", () => void shutdown(0));
  process.once("SIGTERM", () => void shutdown(0));
  if (process.stdin.readableEnded) onStdinClosed();
}

main().catch((error) => {
  logError("stdio MCP 桥接启动失败", error);
  process.exit(1);
});
