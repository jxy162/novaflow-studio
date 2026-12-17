import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  buildMcpConnectionConfig,
  generateMcpToken,
  normalizeMcpSettings
} from "@/lib/agent/mcp-settings";
import {
  extractMcpTokenCandidates,
  isLocalMcpRequest,
  mcpTokensEqual
} from "@/lib/agent/mcp-auth";
import {
  buildToolAnnotations,
  createNovaFlowMcpServer,
  formatAgentToolError,
  toCallToolResult
} from "@/lib/agent/mcp-server";
import type { AgentToolContext, AgentToolDefinition } from "@/lib/agent/tool-registry";
import type { SessionUser } from "@/lib/auth";

const actor: SessionUser = {
  id: "desktop-admin",
  username: "desktop",
  email: "desktop@novaflow.local",
  name: "Desktop Workspace",
  role: "admin"
};

const fakeContext: AgentToolContext = { actor, isDesktop: true, allowLocalFilePaths: true };

function makeTools(seen: { context?: AgentToolContext } = {}): AgentToolDefinition[] {
  return [
    {
      name: "echo_test",
      title: "Echo 测试",
      description: "Echoes the supplied message.",
      inputSchema: z.object({ message: z.string(), repeat: z.number().int().optional() }),
      effect: "read",
      async handler(input, context) {
        seen.context = context;
        return { text: JSON.stringify(input), data: input };
      }
    },
    {
      name: "media_test",
      title: "Media 测试",
      description: "Returns text, image and audio content blocks.",
      inputSchema: z.object({}),
      effect: "read",
      async handler() {
        return {
          text: "media-meta",
          data: { ok: true },
          images: [{ mimeType: "image/png", dataBase64: "aW1hZ2U=", label: "frame-1" }],
          audio: { mimeType: "audio/mpeg", dataBase64: "YXVkaW8=", label: "voice-1" }
        };
      }
    },
    {
      name: "explode_test",
      title: "Explode 测试",
      description: "Throws an error.",
      inputSchema: z.object({}),
      effect: "write",
      async handler() {
        throw new Error("boom from handler");
      }
    },
    {
      name: "soft_error_test",
      title: "Soft error 测试",
      description: "Returns isError without throwing.",
      inputSchema: z.object({}),
      effect: "read",
      async handler() {
        return { text: "soft failure", isError: true };
      }
    },
    {
      name: "delete_test",
      title: "Delete 测试",
      description: "Destructive write tool.",
      inputSchema: z.object({}),
      effect: "write",
      destructive: true,
      async handler() {
        return { text: "deleted" };
      }
    }
  ];
}

async function connectTestServer(options: Parameters<typeof createNovaFlowMcpServer>[0]) {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = await createNovaFlowMcpServer(options);
  await server.connect(serverTransport);
  const client = new Client({ name: "novaflow-vitest", version: "1.0.0" });
  await client.connect(clientTransport);
  return {
    client,
    server,
    async close() {
      await client.close();
      await server.close();
    }
  };
}

function textContent(result: unknown): string {
  const content = (result as { content?: unknown } | null | undefined)?.content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((block): block is { type: "text"; text: string } => {
      return Boolean(block) && (block as { type?: unknown }).type === "text";
    })
    .map((block) => block.text)
    .join("\n");
}

describe("mcp settings helpers", () => {
  it("generates 256-bit base64url tokens", () => {
    const token = generateMcpToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    expect(generateMcpToken()).not.toBe(token);
  });

  it("normalizes stored settings and defaults to disabled", () => {
    expect(normalizeMcpSettings(undefined)).toEqual({ enabled: false, token: "" });
    expect(normalizeMcpSettings(null)).toEqual({ enabled: false, token: "" });
    expect(normalizeMcpSettings({ enabled: true, token: "  abc  " })).toEqual({
      enabled: true,
      token: "abc"
    });
    expect(normalizeMcpSettings('{"enabled":true,"token":"stored"}')).toEqual({
      enabled: true,
      token: "stored"
    });
    // Corrupt / unsafe states never leave the endpoint enabled without a token.
    expect(normalizeMcpSettings({ enabled: true, token: "" })).toEqual({ enabled: false, token: "" });
    expect(normalizeMcpSettings({ enabled: "true", token: "abc" })).toEqual({
      enabled: false,
      token: "abc"
    });
    expect(normalizeMcpSettings({ enabled: false, token: "kept" })).toEqual({
      enabled: false,
      token: "kept"
    });
  });

  it("builds streamable HTTP, SSE and stdio connection configs", () => {
    const config = buildMcpConnectionConfig({
      origin: "http://127.0.0.1:3210/",
      token: "tok en",
      desktopExecutable: "C:\\Program Files\\NovaFlow Studio\\NovaFlow Studio.exe",
      stdioScript: "C:\\Program Files\\NovaFlow Studio\\resources\\runtime\\mcp\\stdio.cjs"
    });
    expect(config.streamableHttp).toEqual({
      url: "http://127.0.0.1:3210/api/mcp",
      urlWithToken: "http://127.0.0.1:3210/api/mcp?token=tok%20en",
      headers: { Authorization: "Bearer tok en" }
    });
    expect(config.sse).toEqual({
      url: "http://127.0.0.1:3210/api/mcp/sse",
      urlWithToken: "http://127.0.0.1:3210/api/mcp/sse?token=tok%20en",
      headers: { Authorization: "Bearer tok en" }
    });
    expect(config.stdio).toEqual({
      command: "C:\\Program Files\\NovaFlow Studio\\NovaFlow Studio.exe",
      args: ["C:\\Program Files\\NovaFlow Studio\\resources\\runtime\\mcp\\stdio.cjs"],
      env: {
        ELECTRON_RUN_AS_NODE: "1",
        NOVAFLOW_MCP_URL: "http://127.0.0.1:3210/api/mcp",
        NOVAFLOW_MCP_TOKEN: "tok en"
      }
    });
  });

  it("omits credentials and stdio when unavailable", () => {
    const noToken = buildMcpConnectionConfig({
      origin: "http://127.0.0.1:3210",
      token: "",
      desktopExecutable: "/opt/novaflow/NovaFlow Studio",
      stdioScript: "/opt/novaflow/runtime/mcp/stdio.cjs"
    });
    expect(noToken.streamableHttp.headers).toEqual({});
    expect(noToken.sse.headers).toEqual({});
    expect(noToken.streamableHttp.urlWithToken).toBeNull();
    expect(noToken.sse.urlWithToken).toBeNull();
    expect(noToken.stdio?.env.NOVAFLOW_MCP_TOKEN).toBe("");

    const noStdio = buildMcpConnectionConfig({ origin: "http://127.0.0.1:3210", token: "abc" });
    expect(noStdio.stdio).toBeNull();
    expect(noStdio.streamableHttp.headers).toEqual({ Authorization: "Bearer abc" });
  });

  it("keeps the two desktop stdio env fields through EnvSchema", async () => {
    const previous = { ...process.env };
    Object.assign(process.env, {
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://user:pass@127.0.0.1:5432/novaflow",
      AUTH_SECRET: "s".repeat(32),
      APP_ENCRYPTION_KEY: "k".repeat(32),
      NOVAFLOW_DESKTOP: "true",
      PUBLIC_APP_URL: "http://127.0.0.1:3999",
      NOVAFLOW_DESKTOP_EXECUTABLE: "C:\\NovaFlow Studio.exe",
      NOVAFLOW_DESKTOP_MCP_STDIO: "C:\\runtime\\mcp\\stdio.cjs"
    });
    try {
      // env() caches the parsed schema, so load a fresh module graph.
      vi.resetModules();
      const freshSettings = await import("@/lib/agent/mcp-settings");
      const config = freshSettings.getMcpConnectionConfig({ enabled: true, token: "env-token" });
      expect(config.streamableHttp.url).toBe("http://127.0.0.1:3999/api/mcp");
      expect(config.stdio).toEqual({
        command: "C:\\NovaFlow Studio.exe",
        args: ["C:\\runtime\\mcp\\stdio.cjs"],
        env: {
          ELECTRON_RUN_AS_NODE: "1",
          NOVAFLOW_MCP_URL: "http://127.0.0.1:3999/api/mcp",
          NOVAFLOW_MCP_TOKEN: "env-token"
        }
      });
    } finally {
      for (const key of Object.keys(process.env)) {
        if (!(key in previous)) delete process.env[key];
      }
      Object.assign(process.env, previous);
      vi.resetModules();
    }
  });
});

describe("mcp auth helpers", () => {
  const request = (url: string, headers: Record<string, string> = {}) =>
    new Request(url, { headers });

  it("extracts bearer and query tokens", () => {
    expect(
      extractMcpTokenCandidates(
        request("http://127.0.0.1:3210/api/mcp?token=query-token", {
          authorization: "Bearer header-token"
        })
      )
    ).toEqual(["header-token", "query-token"]);
    expect(
      extractMcpTokenCandidates(
        request("http://127.0.0.1:3210/api/mcp", { authorization: "bearer   spaced  " })
      )
    ).toEqual(["spaced"]);
    expect(
      extractMcpTokenCandidates(
        request("http://127.0.0.1:3210/api/mcp", { authorization: "Basic abc" })
      )
    ).toEqual([]);
    expect(extractMcpTokenCandidates(request("http://127.0.0.1:3210/api/mcp/sse"))).toEqual([]);
  });

  it("compares tokens without accepting empty or prefix values", () => {
    expect(mcpTokensEqual("abc", "abc")).toBe(true);
    expect(mcpTokensEqual("abc", "abd")).toBe(false);
    expect(mcpTokensEqual("abc", "abcd")).toBe(false);
    expect(mcpTokensEqual("", "")).toBe(false);
    expect(mcpTokensEqual("", "abc")).toBe(false);
  });

  it("only accepts loopback hosts and same-origin browser requests", () => {
    expect(isLocalMcpRequest(request("http://127.0.0.1:3210/api/mcp"))).toBe(true);
    expect(isLocalMcpRequest(request("http://localhost:3210/api/mcp"))).toBe(true);
    expect(isLocalMcpRequest(request("http://[::1]:3210/api/mcp"))).toBe(true);
    expect(isLocalMcpRequest(request("http://evil.example/api/mcp"))).toBe(false);
    // Spoofed Host header wins over the URL hostname.
    expect(
      isLocalMcpRequest(
        request("http://127.0.0.1:3210/api/mcp", { host: "attacker.example" })
      )
    ).toBe(false);
    // Same-origin local browser fetch is allowed.
    expect(
      isLocalMcpRequest(
        request("http://127.0.0.1:3210/api/mcp", {
          host: "127.0.0.1:3210",
          origin: "http://127.0.0.1:3210"
        })
      )
    ).toBe(true);
    // Cross-origin or remote Origin is rejected.
    expect(
      isLocalMcpRequest(
        request("http://127.0.0.1:3210/api/mcp", {
          host: "127.0.0.1:3210",
          origin: "http://evil.example"
        })
      )
    ).toBe(false);
    expect(
      isLocalMcpRequest(
        request("http://127.0.0.1:3210/api/mcp", {
          host: "127.0.0.1:3210",
          origin: "http://localhost:3210"
        })
      )
    ).toBe(false);
    expect(
      isLocalMcpRequest(
        request("http://127.0.0.1:3210/api/mcp", {
          host: "127.0.0.1:3210",
          origin: "null"
        })
      )
    ).toBe(false);
  });
});

describe("mcp server result mapping", () => {
  it("maps tool effects onto explicit MCP annotations", () => {
    const tools = makeTools();
    const read = buildToolAnnotations(tools[0]);
    expect(read).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    });
    const write = buildToolAnnotations(tools[2]);
    expect(write).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false
    });
    const destructive = buildToolAnnotations(tools[4]);
    expect(destructive).toMatchObject({ readOnlyHint: false, destructiveHint: true });
  });

  it("maps text, image and audio blocks and keeps errors stack-free", () => {
    const result = toCallToolResult({
      text: "meta",
      images: [{ mimeType: "image/png", dataBase64: "aW1hZ2U=", label: "frame-1" }],
      audio: { mimeType: "audio/mpeg", dataBase64: "YXVkaW8=", label: "voice-1" }
    });
    expect(result.isError).toBeUndefined();
    expect(result.content).toHaveLength(3);
    expect(result.content[0]).toEqual({ type: "text", text: "meta" });
    expect(result.content[1]).toMatchObject({
      type: "image",
      data: "aW1hZ2U=",
      mimeType: "image/png",
      _meta: { label: "frame-1" }
    });
    expect(result.content[2]).toMatchObject({
      type: "audio",
      data: "YXVkaW8=",
      mimeType: "audio/mpeg",
      _meta: { label: "voice-1" }
    });
    expect(toCallToolResult({ text: "", isError: true }).content).toEqual([
      { type: "text", text: "" }
    ]);

    const message = formatAgentToolError(new Error("plain failure"));
    expect(message).toBe("工具执行失败：plain failure");
    expect(message).not.toContain(" at ");
    expect(formatAgentToolError("str")).toContain("str");
  });
});

describe("mcp server protocol (in-memory transport)", () => {
  it("lists registered tools with schemas and annotations, and calls them with the actor context", async () => {
    const seen: { context?: AgentToolContext } = {};
    const { client, close } = await connectTestServer({
      tools: makeTools(seen),
      context: fakeContext,
      resources: false
    });
    try {
      const listed = await client.listTools();
      expect(listed.tools.map((tool) => tool.name)).toEqual([
        "echo_test",
        "media_test",
        "explode_test",
        "soft_error_test",
        "delete_test"
      ]);
      const echo = listed.tools.find((tool) => tool.name === "echo_test")!;
      expect(echo.title).toBe("Echo 测试");
      expect(echo.description).toBe("Echoes the supplied message.");
      expect(echo.inputSchema.required).toEqual(["message"]);
      expect(echo.inputSchema.properties?.message).toMatchObject({ type: "string" });
      expect(echo.annotations).toMatchObject({
        title: "Echo 测试",
        readOnlyHint: true,
        destructiveHint: false
      });
      const remove = listed.tools.find((tool) => tool.name === "delete_test")!;
      expect(remove.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });

      const result = await client.callTool({
        name: "echo_test",
        arguments: { message: "hello mcp", repeat: 2 }
      });
      expect(result.isError).toBeFalsy();
      expect(JSON.parse(textContent(result))).toEqual({ message: "hello mcp", repeat: 2 });
      expect(seen.context).toEqual(fakeContext);
      expect(seen.context?.actor.role).toBe("admin");
      expect(seen.context?.allowLocalFilePaths).toBe(true);

      // The registry's Zod schema is enforced by the MCP layer too.
      const invalid = await client.callTool({
        name: "echo_test",
        arguments: { message: 123 }
      });
      expect(invalid.isError).toBe(true);
    } finally {
      await close();
    }
  }, 20_000);

  it("returns image/audio content blocks and readable isError results", async () => {
    const { client, close } = await connectTestServer({
      tools: makeTools(),
      context: fakeContext,
      resources: false
    });
    try {
      const media = await client.callTool({ name: "media_test", arguments: {} });
      expect(media.isError).toBeFalsy();
      const mediaBlocks = media.content as Array<Record<string, unknown>>;
      expect(mediaBlocks.map((block) => block.type)).toEqual(["text", "image", "audio"]);
      expect(mediaBlocks[1]).toMatchObject({
        type: "image",
        data: "aW1hZ2U=",
        mimeType: "image/png"
      });
      expect(mediaBlocks[2]).toMatchObject({
        type: "audio",
        data: "YXVkaW8=",
        mimeType: "audio/mpeg"
      });

      const thrown = await client.callTool({ name: "explode_test", arguments: {} });
      expect(thrown.isError).toBe(true);
      const thrownText = textContent(thrown);
      expect(thrownText).toContain("boom from handler");
      expect(thrownText).not.toContain("at Object.");
      expect(thrownText).not.toContain("mcp-server.ts");

      const soft = await client.callTool({ name: "soft_error_test", arguments: {} });
      expect(soft.isError).toBe(true);
      expect(textContent(soft)).toBe("soft failure");
    } finally {
      await close();
    }
  }, 20_000);

  it("registers every AGENT_TOOLS definition and exposes node catalog + resource templates", async () => {
    const { client, close } = await connectTestServer({
      context: fakeContext,
      resources: true
    });
    try {
      const listed = await client.listTools();
      expect(listed.tools).toHaveLength(18);
      const names = listed.tools.map((tool) => tool.name);
      for (const expected of [
        "list_workflows",
        "get_workflow",
        "get_node_catalog",
        "list_providers",
        "list_assets",
        "inspect_asset",
        "validate_workflow",
        "create_workflow",
        "patch_workflow",
        "update_workflow",
        "delete_workflow",
        "import_asset",
        "delete_asset",
        "start_run",
        "get_run",
        "wait_for_run",
        "list_runs",
        "cancel_run"
      ]) {
        expect(names).toContain(expected);
      }
      const deleteWorkflow = listed.tools.find((tool) => tool.name === "delete_workflow")!;
      expect(deleteWorkflow.annotations).toMatchObject({
        readOnlyHint: false,
        destructiveHint: true
      });
      const startRun = listed.tools.find((tool) => tool.name === "start_run")!;
      expect(startRun.annotations).toMatchObject({ readOnlyHint: false, openWorldHint: true });

      const resources = await client.listResources();
      expect(resources.resources.map((resource) => resource.uri)).toContain(
        "novaflow://node-catalog"
      );
      const templates = await client.listResourceTemplates();
      expect(templates.resourceTemplates.map((template) => template.uriTemplate)).toEqual(
        expect.arrayContaining(["novaflow://workflows/{workflowId}", "novaflow://runs/{runId}"])
      );

      const catalog = await client.readResource({ uri: "novaflow://node-catalog" });
      const content = catalog.contents[0] as { text?: string; mimeType?: string };
      expect(content.mimeType).toBe("application/json");
      const parsed = JSON.parse(content.text || "{}") as {
        nodes: Array<{ type: string }>;
        templates: unknown[];
      };
      expect(parsed.nodes.length).toBeGreaterThan(0);
      expect(parsed.nodes.some((node) => node.type === "video")).toBe(true);
      expect(parsed.templates.length).toBeGreaterThan(0);

      // A real registry tool executes through the MCP layer (catalog is DB-free).
      const catalogTool = await client.callTool({ name: "get_node_catalog", arguments: {} });
      expect(catalogTool.isError).toBeFalsy();
      const toolPayload = JSON.parse(textContent(catalogTool)) as {
        nodes: Array<{ type: string }>;
        templates: unknown[];
      };
      expect(toolPayload.nodes.some((node) => node.type === "video")).toBe(true);
      expect(toolPayload.templates.length).toBeGreaterThan(0);
    } finally {
      await close();
    }
  }, 20_000);
});
