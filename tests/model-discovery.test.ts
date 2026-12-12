import { describe, expect, it } from "vitest";
import { parseModelList } from "@/lib/providers/model-discovery";

describe("model discovery", () => {
  it("parses OpenAI-compatible data responses", () => {
    const models = parseModelList({
      data: [
        { id: "video-a", display_name: "Video A" },
        { id: "video-b" }
      ]
    });
    expect(models.map((model) => model.id)).toEqual(["video-a", "video-b"]);
  });

  it("parses Replicate owner/name entries", () => {
    const models = parseModelList({
      results: [
        { owner: "google", name: "veo-3-fast", description: "Fast video model" }
      ]
    });
    expect(models[0].id).toBe("google/veo-3-fast");
  });

  it("supports custom paths and filters", () => {
    const models = parseModelList(
      { custom: { items: [{ model_id: "kling-pro" }, { model_id: "chat-model" }] } },
      { modelsPath: "custom.items", modelIdField: "model_id", modelFilter: "kling|veo" }
    );
    expect(models).toHaveLength(1);
    expect(models[0].id).toBe("kling-pro");
  });
});
