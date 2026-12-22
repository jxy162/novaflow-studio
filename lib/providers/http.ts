import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { env } from "../env";

function isPrivateIp(value: string) {
  if (value === "::1" || value === "0:0:0:0:0:0:0:1") return true;
  if (value.startsWith("fc") || value.startsWith("fd") || value.startsWith("fe80")) return true;
  const parts = value.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) return false;
  const [a, b] = parts;
  return (
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a === 0
  );
}

export async function assertSafeOutboundUrl(value: string) {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Only HTTP(S) URLs are supported");
  if (env().ALLOW_PRIVATE_EGRESS) return url;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    throw new Error("Private network egress is disabled");
  }
  const addresses = isIP(host)
    ? [{ address: host }]
    : await lookup(host, { all: true, verbatim: true }).catch((cause) => {
        throw new Error(`Could not resolve provider host: ${host}`, { cause });
      });
  if (!addresses.length) throw new Error(`Could not resolve provider host: ${host}`);
  if (addresses.some((entry) => isPrivateIp(entry.address))) {
    throw new Error("Private network egress is disabled");
  }
  return url;
}

export async function providerFetch(url: string, init: RequestInit = {}, timeoutMs = 120_000) {
  init.signal?.throwIfAborted();
  await assertSafeOutboundUrl(url);
  init.signal?.throwIfAborted();
  const headers = new Headers(init.headers);
  if (process.env.NOVAFLOW_DEBUG_PROVIDER === "1") {
    console.log(JSON.stringify({
      debug: "provider-fetch",
      origin: new URL(url).origin,
      method: init.method || "GET",
      headerNames: [...headers.keys()],
      hasAuthorization: headers.has("authorization"),
      hasAsyncHeader: headers.has("x-dashscope-async")
    }));
  }
  headers.set("Accept", headers.get("Accept") || "application/json");
  headers.set("User-Agent", "NovaFlow-Studio/1.0");
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = init.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal;
  const response = await fetch(url, {
    ...init,
    headers,
    redirect: "follow",
    signal
  });
  return response;
}

const transientStatuses = new Set([408, 429, 500, 502, 503, 504]);
const transientCodes = new Set([
  "EAI_AGAIN", "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE", "ENETUNREACH", "EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET",
  "UND_ERR_RES_CONTENT_LENGTH_MISMATCH"
]);

function transientNetworkError(error: unknown) {
  let current = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth++) {
    // A timed-out response stream can throw AbortError even when fetch() returned OK.
    if (current.name === "TimeoutError" || current.name === "AbortError") return true;
    if (transientCodes.has((current as NodeJS.ErrnoException).code ?? "")) return true;
    current = current.cause;
  }
  return false;
}

type ReadOptions = {
  timeoutMs?: number | ((attempt: number) => number);
  maxRetries?: number;
  onRetry?: (reason: string, attempt: number, delayMs: number) => void | Promise<void>;
};

/** Only replay safe reads. The consumer must discard partial data before throwing. */
export async function readProviderResource<T>(
  url: string,
  init: RequestInit,
  consume: (response: Response) => Promise<T>,
  { timeoutMs = 120_000, maxRetries = 3, onRetry }: ReadOptions = {}
): Promise<T> {
  const method = String(init.method || "GET").toUpperCase();
  const limit = method === "GET" || method === "HEAD" ? maxRetries : 0;
  for (let attempt = 0; ; attempt += 1) {
    let response: Response | undefined;
    let reason: string;
    try {
      response = await providerFetch(url, init, typeof timeoutMs === "function" ? timeoutMs(attempt) : timeoutMs);
      if (attempt >= limit || !transientStatuses.has(response.status)) {
        return await consume(response);
      }
      reason = `HTTP ${response.status}`;
      await response.body?.cancel().catch(() => undefined);
    } catch (error) {
      await response?.body?.cancel().catch(() => undefined);
      init.signal?.throwIfAborted();
      if (attempt >= limit || (response && !response.ok) || !transientNetworkError(error)) throw error;
      reason = "连接中断或超时";
    }
    init.signal?.throwIfAborted();
    const retryAfter = parseRetryAfterMs(response?.headers.get("retry-after") ?? null);
    const backoff = Math.min(30_000, 1000 * 2 ** attempt);
    const jittered = Math.round(backoff * (0.5 + Math.random() * 0.5));
    const delay = Math.min(2_147_483_647, Math.max(jittered, retryAfter));
    await onRetry?.(reason, attempt + 1, delay);
    await abortableSleep(delay, init.signal ?? undefined);
  }
}

export function providerFetchWithRetry(url: string, init: RequestInit = {}, timeoutMs = 120_000, maxRetries = 3) {
  return readProviderResource(url, init, async (response) => response, { timeoutMs, maxRetries });
}

export function parseRetryAfterMs(header: string | null, now = Date.now()) {
  if (!header?.trim()) return 0;
  const seconds = Number(header);
  const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - now;
  return Number.isFinite(delay) ? Math.max(0, delay) : 0;
}

export function abortableSleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function readProviderJson(response: Response) {
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!response.ok) {
    const message =
      typeof body === "object" && body
        ? JSON.stringify(body).slice(0, 1200)
        : String(body || response.statusText).slice(0, 1200);
    throw new Error(`Provider returned HTTP ${response.status}: ${message}`);
  }
  return body;
}

export function getPath(value: unknown, path?: string): unknown {
  if (!path) return value;
  let current = value;
  for (const rawPart of path.split(".")) {
    if (!rawPart) continue;
    const parts = rawPart.match(/[^[\]]+|\[(\d+)\]/g) ?? [];
    for (const part of parts) {
      const key = part.startsWith("[") ? Number(part.slice(1, -1)) : part;
      if (current === null || current === undefined) return undefined;
      if (typeof key === "number") current = (current as unknown[])[key];
      else current = (current as Record<string, unknown>)[key];
    }
  }
  return current;
}

export function collectMediaUrls(value: unknown, depth = 0): string[] {
  if (depth > 8 || value === null || value === undefined) return [];
  if (typeof value === "string") {
    return /^https?:\/\/\S+\.(mp4|webm|mov|m4v|png|jpe?g|webp|gif|mp3|wav|m4a|aac)(\?|$)/i.test(value) ||
      /^https?:\/\/\S+/i.test(value) && /(video|image|audio|output|url)/i.test(value)
      ? [value]
      : [];
  }
  if (Array.isArray(value)) return value.flatMap((item) => collectMediaUrls(item, depth + 1));
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    const prioritized = entries.sort(([a], [b]) => {
      const score = (key: string) => (/video/i.test(key) ? 3 : /output|url/i.test(key) ? 2 : 0);
      return score(b) - score(a);
    });
    return prioritized.flatMap(([, item]) => collectMediaUrls(item, depth + 1));
  }
  return [];
}
