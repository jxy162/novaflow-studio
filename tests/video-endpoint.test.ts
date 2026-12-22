import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { generateCustom } from "@/lib/providers/custom";
import { downloadProviderMedia } from "@/lib/providers/download";
import { generateFal } from "@/lib/providers/fal";
import { createGenerationPoller } from "@/lib/providers/polling";
import { generateReplicate } from "@/lib/providers/replicate";
import { generateRunway } from "@/lib/providers/runway";
import type { ProviderRow } from "@/lib/providers/types";

const origin = "https://video.example.test";
const provider: ProviderRow = {
  id: "video", name: "test", kind: "custom", base_url: origin, secret_ciphertext: "",
  config: { apiBaseUrl: origin, protocol: "aliyun-dashscope" }
};
const request = { kind: "video" as const, model: "happywan", prompt: "ink on paper", duration: 4 };
const created = () => Response.json({ output: { task_id: "job-1" } });
const done = () => Response.json({ output: { task_status: "SUCCEEDED", video_url: origin + "/out.mp4" } });
const timeout = () => Response.json({ code: "ResponseTimeout" }, { status: 504 });

beforeAll(() => {
  process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:5432/test";
  process.env.AUTH_SECRET = "test-secret-that-is-at-least-32-characters-long";
  process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  process.env.ALLOW_PRIVATE_EGRESS = "true";
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("video generation polling", () => {
  it.each([
    {
      name: "fal", generate: generateFal, initial: { request_id: "job-1" },
      responses: [{ status: "COMPLETED" }, { video: { url: origin + "/out.mp4" } }]
    },
    {
      name: "replicate", generate: generateReplicate, initial: { id: "job-1", urls: { get: origin + "/job-1" } },
      responses: [{ status: "succeeded", output: origin + "/out.mp4" }]
    },
    {
      name: "runway", generate: generateRunway, initial: { id: "job-1" },
      responses: [{ status: "SUCCEEDED", output: [origin + "/out.mp4"] }]
    }
  ])("retries only safe reads for $name", async ({ generate, initial, responses }) => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(initial)).mockResolvedValueOnce(timeout());
    for (const response of responses) fetch.mockResolvedValueOnce(Response.json(response));
    vi.stubGlobal("fetch", fetch);
    const result = generate(provider, "key", request);
    await vi.runAllTimersAsync();
    await expect(result).resolves.toMatchObject({ requestId: "job-1", urls: [origin + "/out.mp4"] });
    expect(fetch.mock.calls.filter(([, init]) => init.method === "POST")).toHaveLength(1);
    expect(fetch.mock.calls[0][1].headers.has("Prefer")).toBe(false);
    expect(fetch.mock.calls[1][0]).toBe(fetch.mock.calls[2][0]);
  });

  it("respects the first poll delay and a running task's next poll hint", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ output: { task_id: "job-1" } }, { headers: { "Retry-After": "7" } }))
      .mockResolvedValueOnce(Response.json({ output: { task_status: "RUNNING" } }, { headers: { "Retry-After": "9" } }))
      .mockResolvedValueOnce(done());
    vi.stubGlobal("fetch", fetch);
    const result = generateCustom(provider, "key", request);
    await vi.advanceTimersByTimeAsync(6999);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(9000);
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toMatchObject({ requestId: "job-1" });
  });

  it("recovers on the same task after repeated 504s, a reset and a per-request timeout", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockResolvedValueOnce(created())
      .mockResolvedValueOnce(Response.json({ output: { task_status: "RUNNING" } }));
    for (let i = 0; i < 4; i++) fetch.mockResolvedValueOnce(timeout());
    const reset = Object.assign(new Error("socket closed"), { code: "ECONNRESET" });
    fetch.mockRejectedValueOnce(new TypeError("fetch failed", { cause: reset }))
      .mockRejectedValueOnce(new DOMException("timed out", "TimeoutError"))
      .mockResolvedValueOnce(done());
    vi.stubGlobal("fetch", fetch);
    const progress: string[] = [];
    const result = generateCustom(provider, "mock-key", request, (message) => { progress.push(message); });
    await vi.runAllTimersAsync();
    await expect(result).resolves.toMatchObject({ requestId: "job-1", urls: [origin + "/out.mp4"] });
    expect(fetch).toHaveBeenCalledTimes(9);
    expect(fetch.mock.calls[0][1].method).toBe("POST");
    for (const [url, init] of fetch.mock.calls.slice(1)) {
      expect(url).toBe(origin + "/api/v1/tasks/job-1");
      expect(init.method).toBe("GET");
    }
    expect(progress.filter((line) => line.includes("重试"))).toHaveLength(6);
    expect(progress).toContain("查询任务已恢复");
    expect(progress.join("")).not.toContain("mock-key");
  });

  it("does not replay a failed creation, a POST status check or a terminal task failure", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(timeout()).mockResolvedValueOnce(created())
      .mockResolvedValueOnce(timeout()).mockResolvedValueOnce(created())
      .mockResolvedValueOnce(Response.json({ output: { task_status: "FAILED" } }));
    vi.stubGlobal("fetch", fetch);
    await expect(generateCustom(provider, "key", request)).rejects.toThrow("HTTP 504");
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(generateCustom(provider, "key", {
      ...request, endpointOverride: { statusMethod: "POST" }
    })).rejects.toThrow("HTTP 504");
    expect(fetch).toHaveBeenCalledTimes(3);
    await expect(generateCustom(provider, "key", request)).rejects.toThrow("generation failed");
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  it("honors Retry-After on result requests, including values longer than the backoff cap", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockResolvedValueOnce(created()).mockResolvedValueOnce(done())
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "45" } }))
      .mockResolvedValueOnce(done());
    vi.stubGlobal("fetch", fetch);
    const result = generateCustom(provider, "key", {
      ...request, endpointOverride: { resultUrl: origin + "/result/{{id}}" }
    });
    await vi.advanceTimersByTimeAsync(44_999);
    expect(fetch).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toMatchObject({ requestId: "job-1" });
    expect(fetch.mock.calls.slice(2).map(([url]) => url)).toEqual(Array(2).fill(origin + "/result/job-1"));
  });

  it("reduces polls for long-running videos and restores the interval when state changes", async () => {
    vi.useFakeTimers();
    const poller = createGenerationPoller({ kind: "video", pollIntervalSeconds: 3 });
    const start = Date.now();
    for (const [elapsed, status, expected] of [
      [0, "PENDING", 3000], [30_000, "PENDING", 6000], [90_000, "PENDING", 12_000], [102_000, "RUNNING", 3000]
    ] as const) {
      vi.setSystemTime(start + elapsed);
      const wait = poller.wait(status);
      await vi.runAllTimersAsync();
      await wait;
      expect(Date.now() - start - elapsed).toBe(expected);
    }
  });

  it("stops retrying permanent outages after eight retries", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(async () => timeout());
    vi.stubGlobal("fetch", fetch);
    const result = expect(createGenerationPoller({}).read(origin, {})).rejects.toThrow("HTTP 504");
    await vi.runAllTimersAsync();
    await result;
    expect(fetch).toHaveBeenCalledTimes(9);
  });

  it("honors cancellation while backing off and never retries a cancelled request", async () => {
    const controller = new AbortController();
    const fetch = vi.fn().mockResolvedValueOnce(timeout());
    vi.stubGlobal("fetch", fetch);
    const poller = createGenerationPoller({
      signal: controller.signal,
      onProgress: () => controller.abort(new Error("cancelled by user"))
    });
    await expect(poller.read(origin, {})).rejects.toThrow("cancelled by user");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("applies the overall deadline both to running fetches and Retry-After waits", async () => {
    const fetch = vi.fn().mockImplementationOnce((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason))))
      .mockResolvedValueOnce(new Response(null, { status: 503, headers: { "Retry-After": "60" } }));
    vi.stubGlobal("fetch", fetch);
    for (let i = 0; i < 2; i++) {
      await expect(createGenerationPoller({ timeoutSeconds: 0.05 }).read(origin, {})).rejects.toThrow("等待结果超过");
    }
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe("video download", () => {
  it("removes a partial file before retrying a broken HTTP stream", async () => {
    const dir = await mkdtemp(join(tmpdir(), "novaflow-download-"));
    let requests = 0;
    const server = createServer((_req, res) => {
      requests++;
      res.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": "8" });
      if (requests === 1) {
        res.write("bad");
        setTimeout(() => res.destroy(), 25);
      } else {
        res.end("complete");
      }
    });
    try {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("server did not start");
      const result = await downloadProviderMedia(`http://127.0.0.1:${address.port}/file`, "video", dir);
      expect(await readFile(result.fullPath, "utf8")).toBe("complete");
      expect(result.bytes).toBe(8);
      expect(await readdir(join(dir, "videos"))).toHaveLength(1);
      expect(requests).toBe(2);
    } finally {
      server.closeAllConnections();
      server.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
