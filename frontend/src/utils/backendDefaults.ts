import {
  BackendState,
  GeminiConfig,
  QwenConfig,
  LLxprtConfig,
} from "../types/backend";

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
