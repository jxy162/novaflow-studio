import { describe, expect, it } from "vitest";
import { parseImageDataUrl } from "@/lib/image-import";

describe("image data URL", () => {
  it("decodes image data URLs", () => {
    const payload = Buffer.from("image-bytes").toString("base64");
    const parsed = parseImageDataUrl(`data:image/png;base64,${payload}`);
    expect(parsed.mimeType).toBe("image/png");
    expect(parsed.buffer.toString()).toBe("image-bytes");
  });

  it("rejects non-image data URLs", () => {
    expect(() => parseImageDataUrl("data:text/plain;base64,aGVsbG8=")).toThrow();
  });
});
