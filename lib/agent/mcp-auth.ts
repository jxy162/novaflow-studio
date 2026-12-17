import { createHash, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";
import { getMcpSettings } from "./mcp-settings";

export const MCP_NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0"
} as const;

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1"]);

/** Plain JSON error response used by the MCP HTTP endpoints (no stack traces). */
export function mcpHttpError(
  status: number,
  message: string,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...MCP_NO_STORE_HEADERS,
      ...headers
    }
  });
}

/** Extracts credentials from `Authorization: Bearer ...` and `?token=...`. */
export function extractMcpTokenCandidates(request: Request): string[] {
  const candidates: string[] = [];
  const authorization = request.headers.get("authorization");
  if (authorization) {
    const match = /^Bearer[ \t]+(.+)$/i.exec(authorization.trim());
    const token = match?.[1]?.trim();
    if (token) candidates.push(token);
  }
  try {
    const queryToken = new URL(request.url).searchParams.get("token");
    if (queryToken) candidates.push(queryToken);
  } catch {
    // Ignore malformed URLs; the request is rejected unless a header token works.
  }
  return candidates;
}

/** Constant-time token comparison (hashing equalizes the compared lengths). */
export function mcpTokensEqual(candidate: string, expected: string): boolean {
  if (!candidate || !expected) return false;
  const left = createHash("sha256").update(candidate, "utf8").digest();
  const right = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(left, right) && candidate.length === expected.length;
}

export function isLocalMcpHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return LOCAL_HOSTNAMES.has(normalized);
}

function hostnameFromHostHeader(host: string): string | null {
  try {
    const parsed = new URL(`http://${host}`);
    return parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Defense in depth on top of the loopback bind: only accept requests whose Host
 * (and, when present, Origin) points at the local machine. This blocks DNS
 * rebinding from a remote web page even if it somehow learned the token.
 */
export function isLocalMcpRequest(request: Request): boolean {
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return false;
  }
  const hostHeader = request.headers.get("host")?.trim() || url.host;
  const hostname = hostnameFromHostHeader(hostHeader) ?? url.hostname.toLowerCase();
  if (!isLocalMcpHostname(hostname)) return false;

  const origin = request.headers.get("origin");
  if (origin) {
    if (origin === "null") return false;
    let originUrl: URL;
    try {
      originUrl = new URL(origin);
    } catch {
      return false;
    }
    if (!isLocalMcpHostname(originUrl.hostname)) return false;
    // Browser callers must be same-origin with the endpoint they call.
    if (originUrl.host.toLowerCase() !== hostHeader.toLowerCase()) return false;
  }
  return true;
}

export type McpAuthorization =
  | { ok: true; token: string }
  | { ok: false; response: Response };

/**
 * Gate for every `/api/mcp*` handler. Desktop-only: web builds always 404.
 * Disabled or unconfigured MCP also 404s; a wrong/missing token 401s. No user
 * cookie is needed (the desktop admin is implicit and the bearer token is the
 * only credential).
 */
export async function authorizeMcpHttpRequest(request: Request): Promise<McpAuthorization> {
  if (!env().NOVAFLOW_DESKTOP) {
    return { ok: false, response: mcpHttpError(404, "Not found") };
  }
  let settings;
  try {
    settings = await getMcpSettings();
  } catch {
    // Fail closed: a settings read failure must never open the endpoint.
    return { ok: false, response: mcpHttpError(404, "Not found") };
  }
  if (!settings.enabled || !settings.token) {
    return { ok: false, response: mcpHttpError(404, "Not found") };
  }
  if (!isLocalMcpRequest(request)) {
    return { ok: false, response: mcpHttpError(403, "Forbidden") };
  }
  const candidates = extractMcpTokenCandidates(request);
  const authorized = candidates.some((candidate) => mcpTokensEqual(candidate, settings.token));
  if (!authorized) {
    return {
      ok: false,
      response: mcpHttpError(401, "Unauthorized: invalid or missing MCP token", {
        "WWW-Authenticate": 'Bearer realm="novaflow-mcp"'
      })
    };
  }
  return { ok: true, token: settings.token };
}
