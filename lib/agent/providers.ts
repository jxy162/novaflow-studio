export const AGENT_LLM_PROVIDER_KINDS = ["openai-compatible", "anthropic", "google", "ollama"] as const;
export type AgentLlmProviderKind = (typeof AGENT_LLM_PROVIDER_KINDS)[number];

export type AgentLlmPreset = {
  id: string;
  label: string;
  description: string;
  provider: AgentLlmProviderKind;
  baseUrl: string;
  model: string;
  requiresApiKey: boolean;
  supportsVision: boolean;
};

export const AGENT_LLM_PRESETS: AgentLlmPreset[] = [
  {
    id: "openai",
    label: "OpenAI",
    description: "GPT / Responses 兼容模型",
    provider: "openai-compatible",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4.1-mini",
    requiresApiKey: true,
    supportsVision: true
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    description: "DeepSeek OpenAI 兼容接口",
    provider: "openai-compatible",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    requiresApiKey: true,
    supportsVision: false
  },
  {
    id: "dashscope",
    label: "通义千问 / DashScope",
    description: "阿里云百炼 OpenAI 兼容接口，可选多模态模型",
    provider: "openai-compatible",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
    requiresApiKey: true,
    supportsVision: true
  },
  {
    id: "moonshot",
    label: "Moonshot / Kimi",
    description: "月之暗面 OpenAI 兼容接口",
    provider: "openai-compatible",
    baseUrl: "https://api.moonshot.cn/v1",
    model: "moonshot-v1-8k",
    requiresApiKey: true,
    supportsVision: false
  },
  {
    id: "siliconflow",
    label: "SiliconFlow",
    description: "硅基流动 OpenAI 兼容接口",
    provider: "openai-compatible",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "deepseek-ai/DeepSeek-V3",
    requiresApiKey: true,
    supportsVision: true
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    description: "聚合多家模型的 OpenAI 兼容网关",
    provider: "openai-compatible",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "openai/gpt-4.1-mini",
    requiresApiKey: true,
    supportsVision: true
  },
  {
    id: "anthropic",
    label: "Anthropic Claude",
    description: "Claude 系列原生接口，支持图像输入",
    provider: "anthropic",
    baseUrl: "",
    model: "claude-sonnet-4-5",
    requiresApiKey: true,
    supportsVision: true
  },
  {
    id: "google",
    label: "Google Gemini",
    description: "Gemini 原生接口，支持图像与音视频多模态",
    provider: "google",
    baseUrl: "",
    model: "gemini-2.5-flash",
    requiresApiKey: true,
    supportsVision: true
  },
  {
    id: "ollama",
    label: "Ollama 本地模型",
    description: "本机或局域网 Ollama，无需 API Key",
    provider: "ollama",
    baseUrl: "http://127.0.0.1:11434",
    model: "qwen2.5vl:7b",
    requiresApiKey: false,
    supportsVision: true
  },
  {
    id: "custom",
    label: "自定义 OpenAI 兼容服务",
    description: "填写任意兼容 /v1/chat/completions 的服务地址",
    provider: "openai-compatible",
    baseUrl: "",
    model: "",
    requiresApiKey: true,
    supportsVision: false
  }
];

export function agentLlmProviderLabel(kind: AgentLlmProviderKind): string {
  return (
    {
      "openai-compatible": "OpenAI 兼容",
      anthropic: "Anthropic",
      google: "Google Gemini",
      ollama: "Ollama"
    } as Record<AgentLlmProviderKind, string>
  )[kind];
}

export function agentLlmPresetByProvider(provider: AgentLlmProviderKind): AgentLlmPreset | undefined {
  return AGENT_LLM_PRESETS.find((preset) => preset.provider === provider);
}
