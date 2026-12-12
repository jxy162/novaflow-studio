import { describe, expect, it } from "vitest";
import { PROVIDER_PRESETS, getProviderModels } from "@/lib/provider-presets";

describe("provider profiles", () => {
  it("ships unique preset ids and recommended models", () => {
    const ids = PROVIDER_PRESETS.map((preset) => preset.id);
    expect(new Set(ids).size).toBe(ids.length);
    const fal = PROVIDER_PRESETS.find((preset) => preset.id === "fal-official");
    expect(fal?.models.some((model) => model.recommended)).toBe(true);
  });

  it("normalizes provider model catalogs", () => {
    const models = getProviderModels({
      models: [
        { id: "model-a", name: "Model A", mode: "both", defaultDuration: 5 },
        { id: "model-b", name: "Model B", mode: "image-to-video" },
        { name: "missing id" }
      ]
    });
    expect(models).toHaveLength(2);
    expect(models[0].id).toBe("model-a");
    expect(models[1].mode).toBe("image-to-video");
  });
});
