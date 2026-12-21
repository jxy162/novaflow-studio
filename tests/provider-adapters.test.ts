import { getEventListeners } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inferModelMediaKind, inferProviderModelMode } from "@/lib/providers/capabilities";
import { prepareProviderConfig, resolveGenerationEndpoint } from "@/lib/providers/config";
import { buildProviderBody, generateCustom, resultPathsFor } from "@/lib/providers/custom";
import { abortableSleep, parseRetryAfterMs, providerFetchWithRetry } from "@/lib/providers/http";
import type { GenerationRequest, ProviderRow } from "@/lib/providers/types";

describe("provider polling delays", () => {
  it("honours seconds and HTTP dates without corrupting backoff on malformed headers", () => {
    const now = Date.parse("Mon, 21 Dec 2026 00:00:00 GMT");
    expect(parseRetryAfterMs("2", now)).toBe(2000);
    expect(parseRetryAfterMs("Mon, 21 Dec 2026 00:00:05 GMT", now)).toBe(5000);
    expect(parseRetryAfterMs("invalid", now)).toBe(0);
    expect(parseRetryAfterMs(null, now)).toBe(0);
    expect(parseRetryAfterMs("-1", now)).toBe(0);
  });

  it("releases abort listeners on both completed and cancelled waits", async () => {
    const controller = new AbortController();
    await abortableSleep(1, controller.signal);
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
    const waiting = abortableSleep(5000, controller.signal);
    controller.abort(new Error("stopped"));
    await expect(waiting).rejects.toThrow("stopped");
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
  });
});

describe("model capability inference", () => {
  it("classifies token-plan media and text models", () => {
    expect(inferModelMediaKind("wan2.7-image")).toBe("image");
    expect(inferModelMediaKind("wan2.7-image-pro")).toBe("image");
    expect(inferModelMediaKind("wan3.0-video")).toBe("video");
    expect(inferModelMediaKind("happywan")).toBe("video");
    expect(inferModelMediaKind("qwen-image-3.0-pro")).toBe("image");
    expect(inferModelMediaKind("qwen-audio-3.0-tts-plus")).toBe("audio");
    expect(inferModelMediaKind("deepseek-v4.1-flash-1017")).toBe("text");
    expect(inferModelMediaKind("qwen3.8-max")).toBe("text");
    expect(inferModelMediaKind("decision-model")).toBe("text");
  });

  it("maps kinds to provider model modes", () => {
    expect(inferProviderModelMode("wan2.7-image")).toBe("image-both");
    expect(inferProviderModelMode("wan3.0-video")).toBe("both");
    expect(inferProviderModelMode("deepseek-v4.1-flash")).toBe("text");
    expect(inferProviderModelMode("veo-3-fast", "", "", "custom")).toBe("both");
  });
});

describe("provider request bodies", () => {
  const tokenPlanBase = "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1";
  const config = prepareProviderConfig("custom", tokenPlanBase, {}).config;

  it("builds a DashScope wan2.7 image request", () => {
    const endpoint = resolveGenerationEndpoint(config, "image", "wan2.7-image");
    const request: GenerationRequest = {
      kind: "image",
      model: "wan2.7-image",
      prompt: "white haired anime girl",
      width: 1024,
      height: 1024,
      count: 1
    };
    const body = JSON.parse(
      buildProviderBody(endpoint, request, { model: request.model, prompt: request.prompt, count: 1, width: 1024, height: 1024 })
    );
    expect(body.model).toBe("wan2.7-image");
    expect(body.input.messages[0].content[0].text).toBe("white haired anime girl");
    expect(body.parameters.size).toBe("1024*1024");
    expect(body.parameters.watermark).toBe(false);
  });

  it("uses media for wan3.0 image-to-video and output.video_url for results", () => {
    const endpoint = resolveGenerationEndpoint(config, "video", "wan3.0-video");
    const request: GenerationRequest = {
      kind: "video",
      model: "wan3.0-video",
      prompt: "camera slowly moves in",
      imageUrl: "https://cdn.example.com/input.png",
      duration: 5,
      resolution: "720p"
    };
    const body = JSON.parse(
      buildProviderBody(endpoint, request, {
        model: request.model,
        prompt: request.prompt,
        imageUrl: request.imageUrl,
        duration: 5,
        resolution: "720p"
      })
    );
    expect(body.input.media).toEqual([{ type: "first_frame", url: "https://cdn.example.com/input.png" }]);
    expect(body.input.img_url).toBeUndefined();
    expect(body.parameters.resolution).toBe("720P");
    expect(resultPathsFor(endpoint)).toContain("output.video_url");
  });
});

describe("generic async provider adapter", () => {
  let server: ReturnType<typeof createServer>;
  let baseUrl = "";
  let retryAttempts = 0;

  beforeAll(async () => {
    process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:5432/test";
    process.env.AUTH_SECRET = "test-secret-that-is-at-least-32-characters-long";
    process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
    process.env.ALLOW_PRIVATE_EGRESS = "true";
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      if (req.method === "GET" && req.url === "/retry-status") {
        retryAttempts += 1;
        if (retryAttempts === 1) {
          res.statusCode = 429;
          res.setHeader("Retry-After", "0");
          res.end(JSON.stringify({ error: "slow down" }));
          return;
        }
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ status: "running" }));
        return;
      }
      if (req.method === "GET" && req.url === "/forbidden-status") {
        retryAttempts += 1;
        res.statusCode = 403;
        res.end(JSON.stringify({ error: "forbidden" }));
        return;
      }
      if (req.method === "POST" && req.url === "/create") {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ id: "task-1" }));
        return;
      }
      if (req.method === "POST" && req.url === "/create-async-check") {
        if (req.headers["x-dashscope-async"] !== "enable") {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: "missing async header on create" }));
          return;
        }
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ id: "task-2" }));
        return;
      }
      if (req.method === "GET" && req.url === "/status-async-check/task-2") {
        if (req.headers["x-dashscope-async"]) {
          res.statusCode = 403;
          res.end(JSON.stringify({ error: "async header must not be sent on status polling" }));
          return;
        }
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ status: "succeeded", data: [{ url: `${baseUrl}/result-2.png` }] }));
        return;
      }
      if (req.method === "GET" && req.url === "/status/task-1") {
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            status: "succeeded",
            data: [{ url: `${baseUrl}/result.png` }]
          })
        );
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: "not found" }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("server did not start");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });

  it("retries transient polling responses and leaves 403 responses untouched", async () => {
    retryAttempts = 0;
    const response = await providerFetchWithRetry(`${baseUrl}/retry-status`);
    expect(response.status).toBe(200);
    expect(retryAttempts).toBe(2);

    retryAttempts = 0;
    const forbidden = await providerFetchWithRetry(`${baseUrl}/forbidden-status`);
    expect(forbidden.status).toBe(403);
    expect(retryAttempts).toBe(1);
  });

  it("sends async headers only on task creation, not status polling", async () => {
    const provider: ProviderRow = {
      id: "test-provider-async",
      name: "Test Provider Async",
      kind: "custom",
      base_url: baseUrl,
      secret_ciphertext: "",
      config: {
        protocol: "generic-http",
        apiBaseUrl: baseUrl,
        image: {
          createUrl: `${baseUrl}/create-async-check`,
          statusUrl: `${baseUrl}/status-async-check/{{id}}`,
          idPath: "id",
          statusPath: "status",
          resultUrlPaths: ["data.0.url"],
          pollIntervalSeconds: 1,
          headers: { "X-DashScope-Async": "enable" }
        }
      }
    };
    const result = await generateCustom(
      provider,
      "test-key",
      { kind: "image", model: "image-model", prompt: "test" },
      undefined,
      undefined
    );
    expect(result.urls).toEqual([`${baseUrl}/result-2.png`]);
  }, 15_000);

  it("polls a generic async task and extracts its result URL", async () => {
    const provider: ProviderRow = {
      id: "test-provider",
      name: "Test Provider",
      kind: "custom",
      base_url: baseUrl,
      secret_ciphertext: "",
      config: {
        protocol: "generic-http",
        apiBaseUrl: baseUrl,
        image: {
          createUrl: `${baseUrl}/create`,
          statusUrl: `${baseUrl}/status/{{id}}`,
          idPath: "id",
          statusPath: "status",
          resultUrlPaths: ["data.0.url"],
          pollIntervalSeconds: 1
        }
      }
    };
    const result = await generateCustom(
      provider,
      "test-key",
      { kind: "image", model: "image-model", prompt: "test" },
      undefined,
      undefined
    );
    expect(result.urls).toEqual([`${baseUrl}/result.png`]);
    expect(result.requestId).toBe("task-1");
  }, 15_000);
});
