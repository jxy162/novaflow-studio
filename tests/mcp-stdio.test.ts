import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { closeAllMcpSessions, handleStreamableMcpRequest } from "@/lib/agent/mcp-http";
import {
  createTestMcpServer,
  newSessions,
  startTestHttpServer,
  textContent,
  waitFor
} from "./helpers/mcp-test-server";

const root = process.cwd();
const bundle = resolve(root, "desktop/runtime/mcp/stdio.cjs");

beforeAll(() => {
  if (!existsSync(bundle)) {
    // The bundle is a generated artifact (gitignored). Build it on demand so
    // the test is self-contained on a fresh checkout.
    execFileSync(process.execPath, [resolve(root, "scripts/build-desktop-mcp.mjs")], {
      cwd: root,
      stdio: "pipe",
      timeout: 120_000
    });
  }
  if (!existsSync(bundle)) throw new Error("MCP stdio bundle was not built");
}, 180_000);

describe("MCP stdio bridge", () => {
  it("bridges stdio to Streamable HTTP: tools, resources, prompts, errors and session cleanup", async () => {
    const sessions = newSessions();
    const httpServer = await startTestHttpServer((request) =>
      handleStreamableMcpRequest(request, {
        sessions,
        createServer: async () => {
          const server = await createTestMcpServer();
          server.registerPrompt(
            "greet_test",
            { title: "Greet 测试", description: "A test prompt" },
            async () => ({
              messages: [
                { role: "user", content: { type: "text", text: "hello from novaflow prompt" } }
              ]
            })
          );
          return server;
        }
      })
    );
    const token = "stdio-test-token";
    const stderrChunks: string[] = [];
    const stdioTransport = new StdioClientTransport({
      command: process.execPath,
      args: [bundle],
      env: {
        NOVAFLOW_MCP_URL: `${httpServer.url}/api/mcp`,
        NOVAFLOW_MCP_TOKEN: token
      },
      stderr: "pipe"
    });
    stdioTransport.stderr?.on("data", (chunk) => stderrChunks.push(String(chunk)));
    const client = new Client({ name: "vitest-stdio-bridge", version: "1.0.0" });
    try {
      await client.connect(stdioTransport);
      expect(client.getServerVersion()?.name).toBe("novaflow-studio");

      const listed = await client.listTools();
      expect(listed.tools.map((tool) => tool.name)).toEqual(["echo_test", "explode_test"]);

      const called = await client.callTool({
        name: "echo_test",
        arguments: { message: "via stdio bridge" }
      });
      expect(called.isError).toBeFalsy();
      expect(JSON.parse(textContent(called))).toEqual({ message: "via stdio bridge" });

      const failed = await client.callTool({ name: "explode_test", arguments: {} });
      expect(failed.isError).toBe(true);
      expect(textContent(failed)).toContain("boom over http");

      const resources = await client.listResources();
      expect(resources.resources.map((resource) => resource.uri)).toContain(
        "novaflow://node-catalog"
      );
      const catalog = await client.readResource({ uri: "novaflow://node-catalog" });
      expect(catalog.contents[0]).toMatchObject({ mimeType: "application/json" });

      // prompts/list + prompts/get are forwarded generically too.
      const prompts = await client.listPrompts();
      expect(prompts.prompts.map((prompt) => prompt.name)).toEqual(["greet_test"]);
      const prompt = await client.getPrompt({ name: "greet_test" });
      expect(prompt.messages[0]?.content).toMatchObject({
        type: "text",
        text: "hello from novaflow prompt"
      });

      // Closing the stdio client ends the bridge, which should terminate its
      // upstream Streamable HTTP session (DELETE).
      await client.close();
      await waitFor(() => sessions.streamable.size === 0, 8000);
      expect(stderrChunks.join("")).not.toContain("EPIPE");
    } finally {
      await client.close().catch(() => undefined);
      await closeAllMcpSessions(sessions);
      await httpServer.close();
    }
  }, 60_000);

  it("exits with a stderr diagnostic and clean stdout when env vars are missing", () => {
    const env = { ...process.env };
    delete env.NOVAFLOW_MCP_URL;
    delete env.NOVAFLOW_MCP_TOKEN;
    const result = spawnSync(process.execPath, [bundle], {
      env,
      encoding: "utf8",
      timeout: 20_000
    });
    expect(result.status).toBe(1);
    // stdout must never carry diagnostics: it is the MCP JSON-RPC channel.
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("NOVAFLOW_MCP_URL");
  }, 30_000);
});
