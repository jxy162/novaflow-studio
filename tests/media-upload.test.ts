import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isLocalMediaUrl, resolveMediaInput } from "@/lib/providers/media-upload";
import { generateCustom } from "@/lib/providers/custom";
import type { ProviderRow } from "@/lib/providers/types";

describe("provider media input resolution", () => {
  let dir = "";
  let imagePath = "";
  let server: ReturnType<typeof createServer>;
  let baseUrl = "";
  let uploadedFormType = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:5432/test";
    process.env.AUTH_SECRET = "test-secret-that-is-at-least-32-characters-long";
    process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
    process.env.ALLOW_PRIVATE_EGRESS = "true";
    dir = await mkdtemp(join(tmpdir(), "novaflow-media-"));
    imagePath = join(dir, "frame.png");
    await writeFile(imagePath, Buffer.from("89504e470d0a1a0a", "hex"));

    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      if (req.method === "GET" && req.url?.startsWith("/api/v1/uploads")) {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({
          data: {
            policy: "policy-value",
            signature: "signature-value",
            upload_dir: "dashscope-instant/test",
            upload_host: `${baseUrl}/upload`,
            oss_access_key_id: "oss-key",
            x_oss_object_acl: "private",
            x_oss_forbid_overwrite: "true",
            max_file_size_mb: 20
          }
        }));
        return;
      }
      if (req.method === "POST" && req.url === "/upload") {
        uploadedFormType = String(req.headers["content-type"] || "");
        res.statusCode = 200;
        res.end("ok");
        return;
      }
      res.statusCode = 404;
      res.end("not found");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("server did not start");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });

  it("detects loopback and local file URLs", () => {
    expect(isLocalMediaUrl("http://127.0.0.1:3210/api/public/assets/x")).toBe(true);
    expect(isLocalMediaUrl("http://localhost/x")).toBe(true);
    expect(isLocalMediaUrl("file:///tmp/x.png")).toBe(true);
    expect(isLocalMediaUrl("https://cdn.example.com/x.png")).toBe(false);
    expect(isLocalMediaUrl("oss://bucket/key.png")).toBe(false);
  });

  it("inlines local DashScope media as a data URL by default", async () => {
    const media = await resolveMediaInput({
      url: "http://127.0.0.1:3210/api/public/assets/token",
      localPath: imagePath,
      protocol: "aliyun-dashscope",
      model: "wan3.0-video",
      config: { mediaInput: { mode: "auto", maxInlineMb: 20 } },
      apiKey: "test-key"
    });
    expect(media?.mode).toBe("base64");
    expect(media?.url.startsWith("data:image/png;base64,")).toBe(true);
    expect(media?.headers).toEqual({});
  });

  it("can rewrite a local URL to a configured public base URL", async () => {
    const media = await resolveMediaInput({
      url: "http://127.0.0.1:3210/api/public/assets/token",
      localPath: imagePath,
      protocol: "aliyun-dashscope",
      model: "wan3.0-video",
      config: { mediaInput: { mode: "public-url", publicBaseUrl: "https://media.example.com" } },
      apiKey: "test-key"
    });
    expect(media?.url).toBe("https://media.example.com/api/public/assets/token");
    expect(media?.mode).toBe("public-url");
  });

  it("uploads local media through a configured DashScope policy endpoint", async () => {
    const media = await resolveMediaInput({
      url: "http://127.0.0.1:3210/api/public/assets/token",
      localPath: imagePath,
      protocol: "aliyun-dashscope",
      model: "wan3.0-video",
      config: { mediaInput: { mode: "dashscope-upload", uploadPolicyUrl: `${baseUrl}/api/v1/uploads` } },
      apiKey: "test-key"
    });
    expect(media?.mode).toBe("dashscope-upload");
    expect(media?.url.startsWith("oss://dashscope-instant/test/")).toBe(true);
    expect(media?.headers).toEqual({ "X-DashScope-OssResourceResolve": "enable" });
    expect(uploadedFormType).toContain("multipart/form-data");
  });

  it("requires the original local path when DashScope must inline media", async () => {
    await expect(resolveMediaInput({
      url: "http://127.0.0.1:3210/api/public/assets/token",
      protocol: "aliyun-dashscope",
      model: "wan3.0-video",
      config: { mediaInput: { mode: "auto" } },
      apiKey: "test-key"
    })).rejects.toThrow(/original file|local public URL|Re-select/);
  });

  it("replaces the local URL before building an image generation request", async () => {
    let captured: any;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      captured = JSON.parse(String(init?.body || "{}"));
      return new Response(JSON.stringify({ data: [{ url: `${baseUrl}/result.png` }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }) as typeof fetch;
    try {
      const provider: ProviderRow = {
        id: "test-media-provider",
        name: "Test Media Provider",
        kind: "custom",
        base_url: baseUrl,
        secret_ciphertext: "",
        config: {
          protocol: "aliyun-dashscope",
          apiBaseUrl: baseUrl,
          createUrl: `${baseUrl}/create`,
          resultUrlPaths: ["data.0.url"],
          mediaInput: { mode: "auto", maxInlineMb: 20 }
        }
      };
      const result = await generateCustom(provider, "test-key", {
        kind: "image",
        model: "wan2.7-image",
        prompt: "test",
        imageUrl: "http://127.0.0.1:3210/api/public/assets/token",
        imageLocalPath: imagePath
      });
      expect(result.urls).toEqual([`${baseUrl}/result.png`]);
      expect(captured.input.messages[0].content[1].image.startsWith("data:image/png;base64,")).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("sends both local frame assets as first_frame and last_frame without real provider traffic", async () => {
    const lastFramePath = join(dir, "last-frame.png");
    await writeFile(lastFramePath, Buffer.from("89504e470d0a1a0a01", "hex"));
    let captured: any;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      captured = JSON.parse(String(init?.body || "{}"));
      return new Response(JSON.stringify({ output: { video_url: `${baseUrl}/result.mp4` } }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }) as typeof fetch;
    try {
      const provider: ProviderRow = {
        id: "test-happywan-frame-pair",
        name: "Test HappyWan Frame Pair",
        kind: "custom",
        base_url: baseUrl,
        secret_ciphertext: "",
        config: {
          protocol: "aliyun-dashscope",
          apiBaseUrl: baseUrl,
          createUrl: `${baseUrl}/create-frame-pair`,
          resultUrlPaths: ["output.video_url"],
          mediaInput: { mode: "auto", maxInlineMb: 20 }
        }
      };
      const result = await generateCustom(provider, "test-key", {
        kind: "video",
        model: "happywan",
        prompt: "沿着桥栏连续行走",
        imageUrl: "http://127.0.0.1:3210/api/public/assets/first",
        imageLocalPath: imagePath,
        lastFrameUrl: "http://127.0.0.1:3210/api/public/assets/last",
        lastFrameLocalPath: lastFramePath,
        duration: 4,
        aspectRatio: "16:9",
        resolution: "720p"
      });
      expect(result.urls).toEqual([`${baseUrl}/result.mp4`]);
      expect(captured.input.media).toEqual([
        { type: "first_frame", url: "data:image/png;base64," + Buffer.from("89504e470d0a1a0a", "hex").toString("base64") },
        { type: "last_frame", url: "data:image/png;base64," + Buffer.from("89504e470d0a1a0a01", "hex").toString("base64") }
      ]);
      expect(captured.input.media.every((media: { type: string }) => media.type !== "reference_image")).toBe(true);
      expect(captured.parameters).toMatchObject({ ratio: "16:9", reference_task_type: "auto" });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
