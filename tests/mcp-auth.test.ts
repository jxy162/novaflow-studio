import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  desktop: true,
  settings: { enabled: true, token: "expected-token" } as { enabled: boolean; token: string },
  fail: false
}));

vi.mock("@/lib/env", () => ({
  env: () => ({ NOVAFLOW_DESKTOP: mock.desktop, PUBLIC_APP_URL: "http://127.0.0.1:3210" })
}));

vi.mock("@/lib/agent/mcp-settings", () => ({
  getMcpSettings: async () => {
    if (mock.fail) throw new Error("database unavailable");
    return { ...mock.settings };
  }
}));

import { authorizeMcpHttpRequest } from "@/lib/agent/mcp-auth";

const request = (
  url = "http://127.0.0.1:3210/api/mcp",
  headers: Record<string, string> = {}
) => new Request(url, { headers });

describe("authorizeMcpHttpRequest", () => {
  beforeEach(() => {
    mock.desktop = true;
    mock.settings = { enabled: true, token: "expected-token" };
    mock.fail = false;
  });

  it("404s in Web mode even with a valid token", async () => {
    mock.desktop = false;
    const auth = await authorizeMcpHttpRequest(
      request(undefined, { authorization: "Bearer expected-token" })
    );
    expect(auth.ok).toBe(false);
    if (!auth.ok) expect(auth.response.status).toBe(404);
  });

  it("404s when MCP is disabled or has no token", async () => {
    mock.settings = { enabled: false, token: "expected-token" };
    let auth = await authorizeMcpHttpRequest(
      request(undefined, { authorization: "Bearer expected-token" })
    );
    expect(auth.ok).toBe(false);
    if (!auth.ok) expect(auth.response.status).toBe(404);

    mock.settings = { enabled: true, token: "" };
    auth = await authorizeMcpHttpRequest(
      request(undefined, { authorization: "Bearer expected-token" })
    );
    expect(auth.ok).toBe(false);
    if (!auth.ok) expect(auth.response.status).toBe(404);
  });

  it("fails closed when settings cannot be read", async () => {
    mock.fail = true;
    const auth = await authorizeMcpHttpRequest(
      request(undefined, { authorization: "Bearer expected-token" })
    );
    expect(auth.ok).toBe(false);
    if (!auth.ok) expect(auth.response.status).toBe(404);
  });

  it("401s for missing or wrong tokens", async () => {
    const missing = await authorizeMcpHttpRequest(request());
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.response.status).toBe(401);
      expect(missing.response.headers.get("www-authenticate")).toContain("Bearer");
    }

    const wrong = await authorizeMcpHttpRequest(
      request(undefined, { authorization: "Bearer wrong-token" })
    );
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect(wrong.response.status).toBe(401);

    const wrongQuery = await authorizeMcpHttpRequest(
      request("http://127.0.0.1:3210/api/mcp?token=wrong")
    );
    expect(wrongQuery.ok).toBe(false);
    if (!wrongQuery.ok) expect(wrongQuery.response.status).toBe(401);

    const wrongScheme = await authorizeMcpHttpRequest(
      request(undefined, { authorization: "Basic expected-token" })
    );
    expect(wrongScheme.ok).toBe(false);
  });

  it("accepts the bearer header or the query token", async () => {
    const header = await authorizeMcpHttpRequest(
      request(undefined, { authorization: "Bearer expected-token" })
    );
    expect(header).toEqual({ ok: true, token: "expected-token" });

    const query = await authorizeMcpHttpRequest(
      request("http://127.0.0.1:3210/api/mcp?token=expected-token")
    );
    expect(query).toEqual({ ok: true, token: "expected-token" });

    // A wrong header does not shadow a valid query token.
    const both = await authorizeMcpHttpRequest(
      request("http://127.0.0.1:3210/api/mcp?token=expected-token", {
        authorization: "Bearer wrong"
      })
    );
    expect(both.ok).toBe(true);
  });

  it("rejects non-local hosts/origins even with a valid token", async () => {
    const badHost = await authorizeMcpHttpRequest(
      request("http://127.0.0.1:3210/api/mcp", {
        host: "attacker.example",
        authorization: "Bearer expected-token"
      })
    );
    expect(badHost.ok).toBe(false);
    if (!badHost.ok) expect(badHost.response.status).toBe(403);

    const badOrigin = await authorizeMcpHttpRequest(
      request(undefined, {
        host: "127.0.0.1:3210",
        origin: "http://attacker.example",
        authorization: "Bearer expected-token"
      })
    );
    expect(badOrigin.ok).toBe(false);
    if (!badOrigin.ok) expect(badOrigin.response.status).toBe(403);
  });
});
