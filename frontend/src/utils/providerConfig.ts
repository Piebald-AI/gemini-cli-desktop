/**
 * Provider Configuration Constants
 *
 * Centralized configuration for all LLM providers supported by LLxprt Code.
 * This file contains provider metadata, default values, and validation patterns.
 */

import type { LLxprtApiFormat, LLxprtRegion } from "../types/backend";

export const MINIMAX_MODELS = ["MiniMax-M3.1-Flash", "MiniMax-M3"] as const;
export const MINIMAX_DEFAULT_MODEL = MINIMAX_MODELS[0];

const OPENROUTER_MINIMAX_MODELS = [
  "minimax/minimax-m3.1-flash:free",
  "minimax/minimax-m3",
];

/** Filter suggestions only; saved and manually entered IDs remain valid. */
export function filterProviderModels<T extends { id: string }>(
  provider: string,
  models: T[]
): T[] {
  if (provider !== "openrouter") return models;

  const isMiniMaxText = (id: string) =>
    /^minimax\/(?:minimax-m\d|(?:minimax-)?text-|minimax-01)/i.test(id);
  const rank = (id: string) => {
    const index = OPENROUTER_MINIMAX_MODELS.indexOf(id);
    return index < 0 ? OPENROUTER_MINIMAX_MODELS.length : index;
  };

  return models
    .filter(
      ({ id }) => !isMiniMaxText(id) || OPENROUTER_MINIMAX_MODELS.includes(id)
    )
    .sort((a, b) => rank(a.id) - rank(b.id));
}

export const API_ROUTE_DEFAULT_MODEL = "gpt-6.1-sol";

export const OPPER_DEFAULT_MODEL = "claude-sonnet-4-6";

export const ATLASCLOUD_DEFAULT_MODEL = "deepseek-ai/deepseek-v4-flash";

export const CHEAPER_INFERENCE_DEFAULT_MODEL = "gpt-5.4-mini";

export const RUNCRATE_DEFAULT_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash";

// Routed model: each request goes to the cheapest enabled model that can
// handle it, with automatic fallback. Pinned model ids come from /v1/models.
export const STANDARDCOMPUTE_DEFAULT_MODEL = "StandardCompute";

export const MORSE_DEFAULT_MODEL = "z-ai/glm-5.3-flash-uncensored";

/** A LiteLLM proxy is self-hosted; `litellm --config` listens on port 4000. */
export const LITELLM_DEFAULT_BASE_URL = "http://localhost:4000/v1";
/** Model names are the aliases the proxy's operator configured. */
export const LITELLM_MODEL_PLACEHOLDER = "model alias from your proxy";

export const MINIMAX_ENDPOINTS: Record<
  LLxprtRegion,
  Record<LLxprtApiFormat, string>
> = {
  global: {
    openai: "https://api.minimax.io/v1",
    anthropic: "https://api.minimax.io/anthropic",
  },
  cn: {
    openai: "https://api.minimaxi.com/v1",
    anthropic: "https://api.minimaxi.com/anthropic",
  },
};

export function getMiniMaxEndpoint(
  region: LLxprtRegion = "global",
  apiFormat: LLxprtApiFormat = "openai"
): string {
  const normalizedRegion = region === "cn" ? "cn" : "global";
  const normalizedApiFormat =
    apiFormat === "anthropic" ? "anthropic" : "openai";
  return MINIMAX_ENDPOINTS[normalizedRegion][normalizedApiFormat];
}

export interface ProviderConfig {
  name: string;
  description: string;
  requiresBaseUrl: boolean;
  defaultBaseUrl?: string;
  defaultModel: string;
  apiKeyFormat?: RegExp;
  apiKeyPrefix?: string;
  supportsModelFetch?: boolean;
  getApiKeyUrl?: string;
}

export const PROVIDER_CONFIGS: Record<string, ProviderConfig> = {
  anthropic: {
    name: "Anthropic (Claude)",
    description: "Claude models for advanced reasoning and coding",
    requiresBaseUrl: false,
    defaultModel: "claude-sonnet-5-5",
    apiKeyFormat: /^sk-ant-/,
    apiKeyPrefix: "sk-ant-",
    getApiKeyUrl: "https://console.anthropic.com/settings/keys",
  },
  openai: {
    name: "OpenAI (GPT)",
    description: "GPT models including GPT-5 and o3",
    requiresBaseUrl: false,
    defaultModel: "gpt-5",
    apiKeyFormat: /^sk-/,
    apiKeyPrefix: "sk-",
    getApiKeyUrl: "https://platform.openai.com/api-keys",
  },
  openrouter: {
    name: "OpenRouter (Multi-provider)",
    description: "Access multiple AI providers through a single API",
    requiresBaseUrl: true,
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "anthropic/claude-sonnet-4-5",
    apiKeyFormat: /^sk-or-/,
    apiKeyPrefix: "sk-or-",
    supportsModelFetch: true,
    getApiKeyUrl: "https://openrouter.ai/keys",
  },
  requesty: {
    name: "Requesty (Multi-provider)",
    description: "Access multiple AI providers through a single API",
    requiresBaseUrl: true,
    defaultBaseUrl: "https://router.requesty.ai/v1",
    defaultModel: "openai/gpt-4o-mini",
    apiKeyFormat: /^sk-/,
    apiKeyPrefix: "sk-",
    supportsModelFetch: true,
    getApiKeyUrl: "https://app.requesty.ai/api-keys",
  },
  opper: {
    name: "Opper (Multi-provider)",
    description: "EU-hosted gateway to models from many AI providers",
    requiresBaseUrl: true,
    defaultBaseUrl: "https://api.opper.ai/v3/compat",
    defaultModel: OPPER_DEFAULT_MODEL,
    supportsModelFetch: true,
    getApiKeyUrl: "https://platform.opper.ai",
  },
  "api-route": {
    name: "API Route (Multi-provider)",
    description: "OpenAI-compatible gateway to models from multiple providers",
    requiresBaseUrl: true,
    defaultBaseUrl: "https://global.api-route.com/v1",
    defaultModel: API_ROUTE_DEFAULT_MODEL,
    supportsModelFetch: true,
    getApiKeyUrl: "https://www.api-route.com/api-keys",
  },
  atlascloud: {
    name: "Atlas Cloud (Multi-provider)",
    description: "OpenAI-compatible gateway to open and frontier models",
    requiresBaseUrl: true,
    defaultBaseUrl: "https://api.atlascloud.ai/v1",
    defaultModel: ATLASCLOUD_DEFAULT_MODEL,
    supportsModelFetch: true,
    getApiKeyUrl: "https://console.atlascloud.ai/api-keys",
  },
  cheaperinference: {
    name: "Cheaper Inference (Multi-provider)",
    description: "Gateway to models from many AI providers",
    requiresBaseUrl: true,
    defaultBaseUrl: "https://api.cheaperinference.com/v1",
    defaultModel: CHEAPER_INFERENCE_DEFAULT_MODEL,
    supportsModelFetch: true,
    getApiKeyUrl: "https://cheaperinference.com/signup",
  },
  runcrate: {
    name: "Runcrate (Open-weight models)",
    description: "OpenAI-compatible inference for open-weight models",
    requiresBaseUrl: true,
    defaultBaseUrl: "https://api.runcrate.ai/v1",
    defaultModel: RUNCRATE_DEFAULT_MODEL,
    supportsModelFetch: true,
    getApiKeyUrl: "https://runcrate.ai/dashboard/api-keys",
  },
  standardcompute: {
    name: "Standard Compute (Multi-provider)",
    description:
      "OpenAI-compatible gateway that routes each request to a suitable model",
    requiresBaseUrl: true,
    defaultBaseUrl: "https://api.stdcmpt.com/v1",
    defaultModel: STANDARDCOMPUTE_DEFAULT_MODEL,
    supportsModelFetch: true,
    getApiKeyUrl: "https://standardcompute.com",
  },
  morse: {
    name: "Morse (Uncensored + private)",
    description:
      "Private OpenAI-compatible API with uncensored and standard open-weight models",
    requiresBaseUrl: true,
    defaultBaseUrl: "https://inference.trymorse.ai/v1",
    defaultModel: MORSE_DEFAULT_MODEL,
    supportsModelFetch: true,
    getApiKeyUrl: "https://console.trymorse.ai",
  },
  litellm: {
    name: "LiteLLM (Self-hosted proxy)",
    description:
      "Your LiteLLM proxy, routing to the providers its config lists",
    requiresBaseUrl: true,
    defaultBaseUrl: LITELLM_DEFAULT_BASE_URL,
    // The proxy's aliases differ per deployment; Fetch Models lists them.
    defaultModel: "",
    supportsModelFetch: true,
  },
  gemini: {
    name: "Google Gemini",
    description: "Gemini models from Google AI",
    requiresBaseUrl: false,
    defaultModel: "gemini-3.1-pro-preview",
    apiKeyFormat: /^AI/,
    apiKeyPrefix: "AI",
    getApiKeyUrl: "https://aistudio.google.com/apikey",
  },
  qwen: {
    name: "Qwen/Alibaba Cloud",
    description: "Qwen models from Alibaba Cloud",
    requiresBaseUrl: false,
    defaultModel: "qwen3-coder-plus",
    getApiKeyUrl: "https://dashscope.console.aliyun.com/apiKey",
  },
  groq: {
    name: "Groq",
    description: "Ultra-fast inference with Groq LPU",
    requiresBaseUrl: false,
    defaultModel: "openai/gpt-oss-120b",
    apiKeyFormat: /^gsk_/,
    apiKeyPrefix: "gsk_",
    getApiKeyUrl: "https://console.groq.com/keys",
  },
  together: {
    name: "Together AI",
    description: "Open-source models and custom fine-tuning",
    requiresBaseUrl: false,
    defaultModel: "meta-llama/Llama-3-70b-chat-hf",
    getApiKeyUrl: "https://api.together.xyz/settings/api-keys",
  },
  xai: {
    name: "xAI (Grok)",
    description: "Grok models from xAI",
    requiresBaseUrl: false,
    defaultModel: "grok-4-fast",
    getApiKeyUrl: "https://console.x.ai/",
  },
  minimax: {
    name: "MiniMax",
    description: "MiniMax models through OpenAI- or Anthropic-compatible APIs",
    requiresBaseUrl: true,
    defaultBaseUrl: MINIMAX_ENDPOINTS.global.openai,
    defaultModel: MINIMAX_DEFAULT_MODEL,
  },
  custom: {
    name: "Custom OpenAI-compatible",
    description: "Use any OpenAI-compatible API endpoint",
    requiresBaseUrl: true,
    defaultBaseUrl: "https://api.example.com/v1",
    defaultModel: "custom-model",
  },
} as const;

export type ProviderName = keyof typeof PROVIDER_CONFIGS;

/**
 * Get provider configuration by name
 */
export function getProviderConfig(
  provider: string
): ProviderConfig | undefined {
  return PROVIDER_CONFIGS[provider as ProviderName];
}

/**
 * Check if a provider supports model fetching
 */
export function supportsModelFetch(provider: string): boolean {
  const config = getProviderConfig(provider);
  return config?.supportsModelFetch ?? false;
}

/**
 * Get default model for a provider
 */
export function getDefaultModel(provider: string): string {
  const config = getProviderConfig(provider);
  return config?.defaultModel ?? "";
}

/**
 * Get default base URL for a provider (if applicable)
 */
export function getDefaultBaseUrl(provider: string): string {
  const config = getProviderConfig(provider);
  return config?.defaultBaseUrl ?? "";
}

/**
 * Check if API key matches expected format for provider
 */
export function validateApiKeyFormat(
  provider: string,
  apiKey: string
): boolean {
  const config = getProviderConfig(provider);
  if (!config?.apiKeyFormat) {
    // No format specified, accept any non-empty key
    return apiKey.length > 0;
  }
  return config.apiKeyFormat.test(apiKey);
}

/**
 * Get all provider names
 */
export function getAllProviders(): ProviderName[] {
  return Object.keys(PROVIDER_CONFIGS) as ProviderName[];
}

/**
 * Model placeholders for different providers (used in UI)
 */
export const MODEL_PLACEHOLDERS: Record<string, string> = {
  anthropic: "claude-sonnet-5-5",
  openai: "gpt-5",
  openrouter: "anthropic/claude-sonnet-4-5",
  requesty: "openai/gpt-4o-mini",
  opper: OPPER_DEFAULT_MODEL,
  "api-route": API_ROUTE_DEFAULT_MODEL,
  atlascloud: ATLASCLOUD_DEFAULT_MODEL,
  cheaperinference: CHEAPER_INFERENCE_DEFAULT_MODEL,
  runcrate: RUNCRATE_DEFAULT_MODEL,
  standardcompute: STANDARDCOMPUTE_DEFAULT_MODEL,
  morse: MORSE_DEFAULT_MODEL,
  litellm: LITELLM_MODEL_PLACEHOLDER,
  gemini: "gemini-3.1-pro-preview",
  qwen: "qwen3-coder-plus",
  groq: "llama-3.3-70b-versatile",
  together: "meta-llama/Llama-3-70b-chat-hf",
  xai: "grok-4-fast",
  minimax: MINIMAX_DEFAULT_MODEL,
  custom: "model-name",
} as const;
