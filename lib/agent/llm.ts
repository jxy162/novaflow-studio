import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { ChatAnthropic } from "@langchain/anthropic";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatOllama } from "@langchain/ollama";
import { ChatOpenAI } from "@langchain/openai";
import type { AgentLlmProfileRuntime } from "./llm-config";

export type AgentModelConfig = {
  temperature?: number;
  supportsVision?: boolean;
  supportsAudio?: boolean;
};

export function agentModelConfig(profile: AgentLlmProfileRuntime): AgentModelConfig {
  const config = profile.config || {};
  const temperature = Number(config.temperature);
  return {
    temperature: Number.isFinite(temperature) ? Math.min(2, Math.max(0, temperature)) : 0.2,
    supportsVision: config.supportsVision !== false,
    supportsAudio: config.supportsAudio === true
  };
}

/**
 * Builds a LangChain.js chat model from an admin-configured LLM profile.
 * All provider-specific wire details stay server-side; API keys never reach
 * the browser or the workflow tools.
 */
export function createAgentChatModel(profile: AgentLlmProfileRuntime): BaseChatModel {
  const { temperature } = agentModelConfig(profile);
  const baseUrl = profile.baseUrl?.trim() || "";
  switch (profile.provider) {
    case "anthropic":
      return new ChatAnthropic({
        model: profile.model,
        apiKey: profile.apiKey,
        temperature,
        ...(baseUrl ? { anthropicApiUrl: baseUrl } : {})
      });
    case "google":
      return new ChatGoogleGenerativeAI({
        model: profile.model,
        apiKey: profile.apiKey,
        temperature,
        ...(baseUrl ? { baseUrl } : {})
      });
    case "ollama":
      return new ChatOllama({
        model: profile.model,
        baseUrl: profile.baseUrl || "http://127.0.0.1:11434",
        temperature
      });
    case "openai-compatible":
    default:
      return new ChatOpenAI({
        model: profile.model,
        apiKey: profile.apiKey || "not-needed",
        temperature,
        configuration: baseUrl ? { baseURL: baseUrl } : undefined
      });
  }
}
