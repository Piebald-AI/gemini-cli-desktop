import { defineProvider } from "./types.ts";

/** OpenAI-compatible API for uncensored open-weight chat models. */
export default defineProvider({
  id: "bf16",
  name: "BF16.ai",
  tagline: "Uncensored open-weight",
  category: "gateway",
  cliProvider: "openai",
  baseUrl: "https://api.bf16.ai/v1",
  defaultModel: "deepseek/deepseek-v4.1-flash-uncensored",
  modelPlaceholder: "deepseek/deepseek-v4.1-flash-uncensored",
  apiKey: { url: "https://bf16.ai/docs/api-keys" },
  // `GET /models` returns only chat models and `bf16/auto*` router aliases
  catalog: {},
});
