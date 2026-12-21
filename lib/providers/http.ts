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
    : await lookup(host, { all: true, verbatim: true }).catch(() => []);
  if (!addresses.length) throw new Error(`Could not resolve provider host: ${host}`);
  if (addresses.some((entry) => isPrivateIp(entry.address))) {
    throw new Error("Private network egress is disabled");
  }
  return url;
}

export async function providerFetch(url: string, init: RequestInit = {}, timeoutMs = 120_000) {
  await assertSafeOutboundUrl(url);
  const headers = new Headers(init.headers);
  if (process.env.NOVAFLOW_DEBUG_PROVIDER === "1") {
    console.log(JSON.stringify({
      debug: "provider-fetch",
      url,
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

/** Retry transient polling/result GET failures without ever repeating task creation. */
export async function providerFetchWithRetry(
  url: string,
  init: RequestInit = {},
  timeoutMs = 120_000,
  maxRetries = 3
) {
  const method = String(init.method || "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") return providerFetch(url, init, timeoutMs);
  for (let attempt = 0; ; attempt += 1) {
    const response = await providerFetch(url, init, timeoutMs);
    if (![429, 500, 502, 503, 504].includes(response.status) || attempt >= maxRetries) return response;
    const retryAfter = response.headers.get("retry-after");
    await response.body?.cancel().catch(() => undefined);
    const retryAfterMs = parseRetryAfterMs(retryAfter);
    const backoffMs = Math.min(8_000, 500 * 2 ** attempt);
    await abortableSleep(Math.min(30_000, Math.max(backoffMs, retryAfterMs)), init.signal ?? undefined);
  }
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
