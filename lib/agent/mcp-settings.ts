import { randomBytes } from "node:crypto";
import { query } from "@/lib/db";
import { env } from "@/lib/env";

export const MCP_SETTINGS_KEY = "mcp";
export const MCP_STREAMABLE_PATH = "/api/mcp";
export const MCP_SSE_PATH = "/api/mcp/sse";
export const MCP_SSE_MESSAGES_PATH = "/api/mcp/sse/messages";

export type McpSettings = {
  enabled: boolean;
  token: string;
};

export type McpTransportKind = "streamable-http" | "sse" | "stdio";

export type McpHttpConnection = {
  /** Endpoint URL without credentials (use `headers` for authentication). */
  url: string;
  /** Same endpoint with `?token=...`, for clients that cannot set headers. */
  urlWithToken: string | null;
  headers: Record<string, string>;
};

export type McpStdioConnection = {
  command: string;
  args: string[];
  env: {
    ELECTRON_RUN_AS_NODE: "1";
    NOVAFLOW_MCP_URL: string;
    NOVAFLOW_MCP_TOKEN: string;
  };
};

export type McpConnectionConfig = {
  streamableHttp: McpHttpConnection;
  sse: McpHttpConnection;
  stdio: McpStdioConnection | null;
};

/** Serialized by `GET /api/desktop/mcp` and returned by its POST actions. */
export type McpDesktopState = {
  enabled: boolean;
  token: string;
  hasToken: boolean;
  connection: McpConnectionConfig;
  transports: McpTransportKind[];
};

export const DEFAULT_MCP_SETTINGS: McpSettings = Object.freeze({ enabled: false, token: "" });

/** 256 bits of entropy, URL/header safe. */
export function generateMcpToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * Normalizes the JSON stored under app_settings.key = "mcp".
 * Missing or malformed values fall back to the safe default (disabled).
 * An enabled flag without a token is treated as disabled so HTTP routes never
 * authenticate against an empty token.
 */
export function normalizeMcpSettings(value: unknown): McpSettings {
  let record: Record<string, unknown> = {};
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        record = parsed as Record<string, unknown>;
      }
    } catch {
      record = {};
    }
  } else if (value && typeof value === "object" && !Array.isArray(value)) {
    record = value as Record<string, unknown>;
  }
  const token = typeof record.token === "string" ? record.token.trim() : "";
  return {
    enabled: record.enabled === true && token.length > 0,
    token
  };
}

export function normalizeMcpOrigin(origin: string): string {
  const trimmed = (origin || "").trim();
  return trimmed.replace(/\/+$/, "");
}

export type BuildMcpConnectionConfigInput = {
  origin: string;
  token: string;
  desktopExecutable?: string | null;
  stdioScript?: string | null;
};

/**
 * Pure connection-config builder shared by the desktop settings API and tests.
 */
export function buildMcpConnectionConfig(input: BuildMcpConnectionConfigInput): McpConnectionConfig {
  const origin = normalizeMcpOrigin(input.origin) || "http://127.0.0.1:3000";
  const token = (input.token || "").trim();
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  const httpConnection = (path: string): McpHttpConnection => {
    const url = `${origin}${path}`;
    return {
      url,
      urlWithToken: token ? `${url}?token=${encodeURIComponent(token)}` : null,
      headers: { ...headers }
    };
  };
  const streamableHttp = httpConnection(MCP_STREAMABLE_PATH);
  const sse = httpConnection(MCP_SSE_PATH);
  const executable = (input.desktopExecutable || "").trim();
  const stdioScript = (input.stdioScript || "").trim();
  const stdio: McpStdioConnection | null =
    executable && stdioScript
      ? {
          command: executable,
          args: [stdioScript],
          env: {
            ELECTRON_RUN_AS_NODE: "1",
            NOVAFLOW_MCP_URL: streamableHttp.url,
            NOVAFLOW_MCP_TOKEN: token
          }
        }
      : null;
  return { streamableHttp, sse, stdio };
}

export async function getMcpSettings(): Promise<McpSettings> {
  const result = await query<{ value: unknown }>(
    "SELECT value FROM app_settings WHERE key = $1",
    [MCP_SETTINGS_KEY]
  );
  if (!result.rows[0]) return { ...DEFAULT_MCP_SETTINGS };
  return normalizeMcpSettings(result.rows[0].value);
}

export async function saveMcpSettings(settings: McpSettings): Promise<McpSettings> {
  const normalized = normalizeMcpSettings(settings);
  await query(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES ($1, $2::jsonb, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [MCP_SETTINGS_KEY, JSON.stringify(normalized)]
  );
  return normalized;
}

async function mutateMcpSettings(mutator: (current: McpSettings) => McpSettings): Promise<McpSettings> {
  const current = await getMcpSettings();
  return saveMcpSettings(mutator(current));
}

/** Enables the local MCP server; keeps an existing token or generates a new one. */
export async function enableMcp(): Promise<McpSettings> {
  return mutateMcpSettings((current) => ({
    enabled: true,
    token: current.token || generateMcpToken()
  }));
}

/** Disables the HTTP MCP endpoints while keeping the token for a later re-enable. */
export async function disableMcp(): Promise<McpSettings> {
  return mutateMcpSettings((current) => ({ enabled: false, token: current.token }));
}

/** Replaces the token, preserving the current enabled/disabled state. */
export async function rotateMcpToken(): Promise<McpSettings> {
  return mutateMcpSettings((current) => ({ enabled: current.enabled, token: generateMcpToken() }));
}

/**
 * Connection config derived from the current environment. `origin` should be
 * the desktop app URL (PUBLIC_APP_URL) so copied configs stay stable.
 */
export function getMcpConnectionConfig(
  settings: McpSettings,
  options: { origin?: string } = {}
): McpConnectionConfig {
  const current = env();
  return buildMcpConnectionConfig({
    origin: options.origin || current.PUBLIC_APP_URL,
    token: settings.token,
    desktopExecutable: current.NOVAFLOW_DESKTOP_EXECUTABLE,
    stdioScript: current.NOVAFLOW_DESKTOP_MCP_STDIO
  });
}

export async function getMcpDesktopState(options: { origin?: string } = {}): Promise<McpDesktopState> {
  const settings = await getMcpSettings();
  const connection = getMcpConnectionConfig(settings, options);
  const transports: McpTransportKind[] = ["streamable-http", "sse"];
  if (connection.stdio) transports.push("stdio");
  return {
    enabled: settings.enabled,
    token: settings.token,
    hasToken: settings.token.length > 0,
    connection,
    transports
  };
}
