import {
  BackendState,
  GeminiConfig,
  QwenConfig,
  LLxprtConfig,
} from "../types/backend";
import {
  API_ROUTE_DEFAULT_MODEL,
  getMiniMaxEndpoint,
  LITELLM_DEFAULT_BASE_URL,
  LITELLM_MODEL_PLACEHOLDER,
  MINIMAX_DEFAULT_MODEL,
  STANDARDCOMPUTE_DEFAULT_MODEL,
} from "./providerConfig";

export const defaultGeminiConfig: GeminiConfig = {
  type: "gemini",
  authMethod: "oauth-personal",
  apiKey: "",
  models: [
    "gemini-3.1-pro-preview",
    "gemini-3-pro-preview",
    "gemini-3-flash-preview",
    "gemini-2.5-pro",
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
  ],
  defaultModel: "gemini-2.5-flash",
  vertexProject: "",
  vertexLocation: "us-central1",
};

export const defaultQwenConfig: QwenConfig = {
  type: "qwen",
  apiKey: "",
  baseUrl: "https://openrouter.ai/api/v1",
  model: "qwen/qwen3-coder:free",
  useOAuth: false,
};

export const defaultLLxprtConfig: LLxprtConfig = {
  type: "llxprt",
  provider: "anthropic",
  apiKey: "",
  model: "claude-sonnet-5-5",
  baseUrl: "",
};

export const defaultBackendState: BackendState = {
  selectedBackend: "gemini",
  configs: {
    gemini: defaultGeminiConfig,
    qwen: defaultQwenConfig,
    llxprt: defaultLLxprtConfig,
  },
  isValid: true,
  errors: {},
};

// Provider-specific defaults for LLxprt
export const llxprtProviderDefaults: Record<
  string,
  { baseUrl: string; modelPlaceholder: string }
> = {
  anthropic: {
    baseUrl: "",
    modelPlaceholder: "claude-sonnet-5-5",
  },
  openai: {
    baseUrl: "",
    modelPlaceholder: "gpt-4o",
  },
  openrouter: {
    baseUrl: "https://openrouter.ai/api/v1",
    modelPlaceholder: "anthropic/claude-3.5-sonnet",
  },
  requesty: {
    baseUrl: "https://router.requesty.ai/v1",
    modelPlaceholder: "openai/gpt-4o-mini",
  },
  opper: {
    baseUrl: "https://api.opper.ai/v3/compat",
    modelPlaceholder: "claude-sonnet-4-6",
  },
  "api-route": {
    baseUrl: "https://global.api-route.com/v1",
    modelPlaceholder: API_ROUTE_DEFAULT_MODEL,
  },
  atlascloud: {
    baseUrl: "https://api.atlascloud.ai/v1",
    modelPlaceholder: "deepseek-ai/deepseek-v4-flash",
  },
  cheaperinference: {
    baseUrl: "https://api.cheaperinference.com/v1",
    modelPlaceholder: "gpt-5.4-mini",
  },
  runcrate: {
    baseUrl: "https://api.runcrate.ai/v1",
    modelPlaceholder: "deepseek-ai/DeepSeek-V4.1-Flash",
  },
  standardcompute: {
    baseUrl: "https://api.stdcmpt.com/v1",
    modelPlaceholder: STANDARDCOMPUTE_DEFAULT_MODEL,
  },
  morse: {
    baseUrl: "https://inference.trymorse.ai/v1",
    modelPlaceholder: "z-ai/glm-5.3-flash-uncensored",
  },
  litellm: {
    baseUrl: LITELLM_DEFAULT_BASE_URL,
    modelPlaceholder: LITELLM_MODEL_PLACEHOLDER,
  },
  gemini: {
    baseUrl: "",
    modelPlaceholder: "gemini-3.1-pro-preview",
  },
  qwen: {
    baseUrl: "",
    modelPlaceholder: "qwen-max",
  },
  groq: {
    baseUrl: "",
    modelPlaceholder: "llama-3.3-70b-versatile",
  },
  together: {
    baseUrl: "",
    modelPlaceholder: "meta-llama/Llama-3-70b-chat-hf",
  },
  xai: {
    baseUrl: "",
    modelPlaceholder: "grok-beta",
  },
  minimax: {
    baseUrl: getMiniMaxEndpoint(),
    modelPlaceholder: MINIMAX_DEFAULT_MODEL,
  },
  custom: {
    baseUrl: "https://api.example.com/v1",
    modelPlaceholder: "custom-model",
  },
};
