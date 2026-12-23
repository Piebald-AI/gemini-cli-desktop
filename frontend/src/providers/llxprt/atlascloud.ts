import { defineProvider } from "./types.ts";

/** OpenAI-compatible gateway to open and frontier models. */
export default defineProvider({
  id: "atlascloud",
  name: "Atlas Cloud",
  tagline: "Multi-provider",
  category: "gateway",
  cliProvider: "openai",
  baseUrl: "https://api.atlascloud.ai/v1",
  defaultModel: "deepseek-ai/deepseek-v4-flash",
  modelPlaceholder: "deepseek-ai/deepseek-v4-flash",
  apiKey: { url: "https://console.atlascloud.ai/api-keys" },
  catalog: {},
});
