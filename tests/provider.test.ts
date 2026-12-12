import { beforeAll, describe, expect, it } from "vitest";
import { getPath, collectMediaUrls } from "@/lib/providers/http";

beforeAll(() => {
  process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:5432/test";
  process.env.AUTH_SECRET = "test-secret-that-is-at-least-32-characters-long";
  process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
});

describe("provider helpers", () => {
  it("reads dot and bracket JSON paths", () => {
    const value = { data: { outputs: [{ video: { url: "https://cdn.example.com/v.mp4" } }] } };
    expect(getPath(value, "data.outputs[0].video.url")).toBe("https://cdn.example.com/v.mp4");
  });

  it("extracts nested media urls", () => {
    const urls = collectMediaUrls({ data: { video: { url: "https://cdn.example.com/a.mp4" } } });
    expect(urls).toContain("https://cdn.example.com/a.mp4");
  });

  it("round-trips encrypted provider secrets", async () => {
    const { encryptSecret, decryptSecret } = await import("@/lib/crypto");
    const encrypted = encryptSecret({ apiKey: "secret-value" });
    expect(encrypted).not.toContain("secret-value");
    expect(decryptSecret<{ apiKey: string }>(encrypted).apiKey).toBe("secret-value");
  });
});
