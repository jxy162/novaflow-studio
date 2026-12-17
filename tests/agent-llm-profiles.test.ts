import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdminUser: vi.fn(),
  requireApiUser: vi.fn(),
  listAgentLlmProfilesPublic: vi.fn(),
  createAgentLlmProfile: vi.fn(),
  updateAgentLlmProfile: vi.fn(),
  deleteAgentLlmProfile: vi.fn()
}));

vi.mock("@/lib/api-auth", () => ({
  requireAdminUser: mocks.requireAdminUser,
  requireApiUser: mocks.requireApiUser
}));

vi.mock("@/lib/agent/llm-config", () => ({
  listAgentLlmProfilesPublic: mocks.listAgentLlmProfilesPublic,
  createAgentLlmProfile: mocks.createAgentLlmProfile,
  updateAgentLlmProfile: mocks.updateAgentLlmProfile,
  deleteAgentLlmProfile: mocks.deleteAgentLlmProfile
}));

import { HttpError } from "@/lib/http";
import { GET as listProfiles, POST as createProfile } from "@/app/api/agent/llm-profiles/route";
import { PATCH as updateProfile, DELETE as removeProfile } from "@/app/api/agent/llm-profiles/[id]/route";
import { GET as getAvailability } from "@/app/api/agent/availability/route";

const profile = {
  id: "profile-1",
  name: "DeepSeek",
  provider: "openai-compatible",
  baseUrl: "https://api.deepseek.com/v1",
  model: "deepseek-chat",
  config: { temperature: 0.2, supportsVision: false, supportsAudio: false },
  isEnabled: true,
  isDefault: true,
  hasApiKey: true,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z"
};

function jsonRequest(url: string, method: string, body: unknown, origin = "http://localhost:3000") {
  return new Request(url, {
    method,
    headers: { "content-type": "application/json", origin },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

function admin() {
  return { id: "admin-1", username: "admin", email: null, name: "Admin", role: "admin" };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAdminUser.mockResolvedValue(admin());
  mocks.requireApiUser.mockResolvedValue({ ...admin(), id: "user-1", role: "user" });
  mocks.listAgentLlmProfilesPublic.mockResolvedValue([profile]);
  mocks.createAgentLlmProfile.mockResolvedValue(profile);
  mocks.updateAgentLlmProfile.mockResolvedValue(profile);
  mocks.deleteAgentLlmProfile.mockResolvedValue({ ok: true });
});

describe("GET /api/agent/llm-profiles", () => {
  it("returns public profiles alongside client-safe presets for admins", async () => {
    const response = await listProfiles();
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.profiles).toEqual([profile]);
    expect(Array.isArray(data.presets)).toBe(true);
    expect(data.presets.some((preset: { id: string }) => preset.id === "deepseek")).toBe(true);
    expect(JSON.stringify(data)).not.toContain("apiKey");
    expect(mocks.requireAdminUser).toHaveBeenCalledOnce();
  });

  it("passes admin auth failures through jsonError", async () => {
    mocks.requireAdminUser.mockRejectedValue(new HttpError(403, "Administrator access required"));
    const response = await listProfiles();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Administrator access required" });
  });
});

describe("POST /api/agent/llm-profiles", () => {
  it("parses the body, creates the profile with the admin actor and returns 201", async () => {
    const response = await createProfile(
      jsonRequest("http://localhost:3000/api/agent/llm-profiles", "POST", {
        name: "  DeepSeek  ",
        provider: "openai-compatible",
        baseUrl: " https://api.deepseek.com/v1 ",
        model: " deepseek-chat ",
        apiKey: "sk-secret",
        config: { temperature: 0.3, supportsVision: false },
        isEnabled: true,
        isDefault: true
      })
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ profile });
    expect(mocks.createAgentLlmProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "DeepSeek",
        provider: "openai-compatible",
        baseUrl: "https://api.deepseek.com/v1",
        model: "deepseek-chat",
        apiKey: "sk-secret",
        config: { temperature: 0.3, supportsVision: false },
        isEnabled: true,
        isDefault: true
      }),
      "admin-1"
    );
  });

  it("rejects cross-origin mutations before creating anything", async () => {
    const response = await createProfile(
      jsonRequest("http://localhost:3000/api/agent/llm-profiles", "POST", { name: "x" }, "http://evil.example")
    );
    expect(response.status).toBe(403);
    expect(mocks.createAgentLlmProfile).not.toHaveBeenCalled();
    expect(mocks.requireAdminUser).not.toHaveBeenCalled();
  });

  it("returns 400 for invalid payloads", async () => {
    const response = await createProfile(
      jsonRequest("http://localhost:3000/api/agent/llm-profiles", "POST", {
        name: "Missing model",
        provider: "openai-compatible",
        baseUrl: "https://api.example.com/v1"
      })
    );
    expect(response.status).toBe(400);
    expect(mocks.createAgentLlmProfile).not.toHaveBeenCalled();
  });

  it("rejects unsupported providers", async () => {
    const response = await createProfile(
      jsonRequest("http://localhost:3000/api/agent/llm-profiles", "POST", {
        name: "Bad provider",
        provider: "unknown",
        model: "m"
      })
    );
    expect(response.status).toBe(400);
    expect(mocks.createAgentLlmProfile).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/agent/llm-profiles/[id]", () => {
  const context = { params: Promise.resolve({ id: "profile-1" }) };

  it("supports partial updates including isDefault and clearApiKey", async () => {
    mocks.updateAgentLlmProfile.mockResolvedValue({ ...profile, isDefault: true });
    const response = await updateProfile(
      jsonRequest("http://localhost:3000/api/agent/llm-profiles/profile-1", "PATCH", {
        name: "Renamed",
        isDefault: true,
        clearApiKey: true
      }),
      context
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ profile: { ...profile, isDefault: true } });
    expect(mocks.updateAgentLlmProfile).toHaveBeenCalledWith("profile-1", {
      name: "Renamed",
      isDefault: true,
      clearApiKey: true
    });
  });

  it("normalizes a null baseUrl to an empty string", async () => {
    const response = await updateProfile(
      jsonRequest("http://localhost:3000/api/agent/llm-profiles/profile-1", "PATCH", { baseUrl: null }),
      context
    );
    expect(response.status).toBe(200);
    expect(mocks.updateAgentLlmProfile).toHaveBeenCalledWith("profile-1", { baseUrl: "" });
  });

  it("passes not-found errors through", async () => {
    mocks.updateAgentLlmProfile.mockRejectedValue(new HttpError(404, "AI 助手模型配置不存在"));
    const response = await updateProfile(
      jsonRequest("http://localhost:3000/api/agent/llm-profiles/missing", "PATCH", { isEnabled: false }),
      context
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "AI 助手模型配置不存在" });
  });

  it("rejects cross-origin updates", async () => {
    const response = await updateProfile(
      jsonRequest("http://localhost:3000/api/agent/llm-profiles/profile-1", "PATCH", { isEnabled: false }, "http://evil.example"),
      context
    );
    expect(response.status).toBe(403);
    expect(mocks.updateAgentLlmProfile).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/agent/llm-profiles/[id]", () => {
  it("deletes a profile and returns ok", async () => {
    const response = await removeProfile(
      jsonRequest("http://localhost:3000/api/agent/llm-profiles/profile-1", "DELETE", undefined),
      { params: Promise.resolve({ id: "profile-1" }) }
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(mocks.deleteAgentLlmProfile).toHaveBeenCalledWith("profile-1");
  });

  it("rejects cross-origin deletes", async () => {
    const response = await removeProfile(
      jsonRequest("http://localhost:3000/api/agent/llm-profiles/profile-1", "DELETE", undefined, "http://evil.example"),
      { params: Promise.resolve({ id: "profile-1" }) }
    );
    expect(response.status).toBe(403);
    expect(mocks.deleteAgentLlmProfile).not.toHaveBeenCalled();
  });
});

describe("GET /api/agent/availability", () => {
  it("uses the default enabled profile and exposes no sensitive fields", async () => {
    mocks.listAgentLlmProfilesPublic.mockResolvedValue([
      { ...profile, id: "secondary", name: "Secondary", isDefault: false, baseUrl: "https://secret.example/v1" },
      { ...profile, id: "primary", name: "Primary", isDefault: true, baseUrl: "https://secret.example/v1" }
    ]);
    const response = await getAvailability();
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data).toEqual({
      available: true,
      defaultProfile: {
        id: "primary",
        name: "Primary",
        provider: "openai-compatible",
        model: "deepseek-chat",
        supportsVision: false
      }
    });
    expect(JSON.stringify(data)).not.toContain("secret.example");
    expect(JSON.stringify(data)).not.toContain("apiKey");
    expect(mocks.requireApiUser).toHaveBeenCalledOnce();
  });

  it("falls back to the first enabled profile when the default is disabled", async () => {
    mocks.listAgentLlmProfilesPublic.mockResolvedValue([
      { ...profile, id: "disabled-default", isDefault: true, isEnabled: false },
      { ...profile, id: "fallback", name: "Fallback", isDefault: false, isEnabled: true }
    ]);
    const data = await (await getAvailability()).json();
    expect(data.available).toBe(true);
    expect(data.defaultProfile.id).toBe("fallback");
  });

  it("reports unavailable when nothing is enabled", async () => {
    mocks.listAgentLlmProfilesPublic.mockResolvedValue([{ ...profile, isEnabled: false }]);
    const data = await (await getAvailability()).json();
    expect(data).toEqual({ available: false });
  });
});
