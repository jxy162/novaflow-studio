import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatAnthropic } from "@langchain/anthropic";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatOllama } from "@langchain/ollama";
import { ChatOpenAI } from "@langchain/openai";
import { agentModelConfig, createAgentChatModel } from "@/lib/agent/llm";
import type { AgentLlmProfileRuntime } from "@/lib/agent/llm-config";

function runtime(
  provider: AgentLlmProfileRuntime["provider"],
  overrides: Partial<AgentLlmProfileRuntime> = {}
): AgentLlmProfileRuntime {
  return {
    id: "test-profile",
    name: "Test Profile",
    provider,
    baseUrl: "",
    model: "test-model",
    apiKey: "test-api-key",
    config: {},
    isEnabled: true,
    isDefault: true,
    hasApiKey: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides
  };
}

function internals(instance: unknown) {
  return instance as unknown as Record<string, unknown> & {
    clientConfig?: { baseURL?: string };
  };
}

describe("agentModelConfig", () => {
  it("uses safe defaults and clamps temperature", () => {
    expect(agentModelConfig(runtime("openai-compatible"))).toEqual({
      temperature: 0.2,
      supportsVision: true,
      supportsAudio: false
    });
    expect(agentModelConfig(runtime("openai-compatible", { config: { temperature: -3 } })).temperature).toBe(0);
    expect(agentModelConfig(runtime("openai-compatible", { config: { temperature: 9 } })).temperature).toBe(2);
    expect(agentModelConfig(runtime("openai-compatible", { config: { temperature: "0.7" } })).temperature).toBe(0.7);
    expect(
      agentModelConfig(runtime("openai-compatible", { config: { supportsVision: false, supportsAudio: true } }))
    ).toEqual({ temperature: 0.2, supportsVision: false, supportsAudio: true });
  });
});

describe("createAgentChatModel", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("builds an OpenAI-compatible ChatOpenAI with custom base URL and temperature", () => {
    const model = createAgentChatModel(
      runtime("openai-compatible", {
        baseUrl: "https://llm.example.com/v1",
        model: "custom-chat",
        config: { temperature: 0.4 }
      })
    );
    expect(model).toBeInstanceOf(ChatOpenAI);
    expect(internals(model).model).toBe("custom-chat");
    expect(internals(model).temperature).toBe(0.4);
    expect(internals(model).clientConfig?.baseURL).toBe("https://llm.example.com/v1");
  });

  it("builds ChatAnthropic and honors a custom API endpoint", () => {
    vi.stubEnv("ANTHROPIC_BASE_URL", "https://environment.example.com");
    const model = createAgentChatModel(
      runtime("anthropic", {
        baseUrl: "https://anthropic-proxy.example.com",
        model: "claude-test",
        config: { temperature: 0.15 }
      })
    );
    expect(model).toBeInstanceOf(ChatAnthropic);
    expect(internals(model).model).toBe("claude-test");
    expect(internals(model).temperature).toBe(0.15);
    expect(internals(model).apiUrl).toBe("https://anthropic-proxy.example.com");
  });

  it("builds ChatGoogleGenerativeAI and honors a custom API endpoint", () => {
    const model = createAgentChatModel(
      runtime("google", {
        baseUrl: "https://gemini-proxy.example.com",
        model: "gemini-test",
        config: { temperature: 0.25 }
      })
    );
    expect(model).toBeInstanceOf(ChatGoogleGenerativeAI);
    expect(internals(model).model).toBe("gemini-test");
    expect(internals(model).temperature).toBe(0.25);
    expect(internals(model).baseUrl).toBe("https://gemini-proxy.example.com");
  });

  it("builds ChatOllama and falls back to the local Ollama endpoint", () => {
    const custom = createAgentChatModel(
      runtime("ollama", { baseUrl: "http://127.0.0.1:11500", model: "qwen-test", apiKey: "" })
    );
    expect(custom).toBeInstanceOf(ChatOllama);
    expect(internals(custom).model).toBe("qwen-test");
    expect(internals(custom).baseUrl).toBe("http://127.0.0.1:11500");

    const defaulted = createAgentChatModel(runtime("ollama", { baseUrl: "", apiKey: "" }));
    expect(defaulted).toBeInstanceOf(ChatOllama);
    expect(internals(defaulted).baseUrl).toBe("http://127.0.0.1:11434");
  });

  it("omits custom endpoints when no base URL is configured", () => {
    // ChatAnthropic also reads both environment variables when the profile omits its endpoint.
    vi.stubEnv("ANTHROPIC_API_URL", undefined);
    vi.stubEnv("ANTHROPIC_BASE_URL", undefined);
    const anthropic = createAgentChatModel(runtime("anthropic", { baseUrl: "" }));
    const google = createAgentChatModel(runtime("google", { baseUrl: "" }));
    expect(anthropic).toBeInstanceOf(ChatAnthropic);
    expect(google).toBeInstanceOf(ChatGoogleGenerativeAI);
    expect(internals(anthropic).apiUrl).toBeUndefined();
    expect(internals(google).baseUrl).toBeUndefined();
  });
});
