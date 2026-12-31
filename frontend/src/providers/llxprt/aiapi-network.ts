import { defineProvider } from "./types.ts";

/**
 * OpenAI-compatible API with models from several labs.
 *
 * No `catalog`: the API sends no CORS headers, so Fetch Models could never
 * load `/models` from the app.
 */
export default defineProvider({
  id: "aiapi-network",
  name: "AI API",
  tagline: "aiapi.network",
  category: "gateway",
  cliProvider: "openai",
  baseUrl: "https://api.aiapi.network/v1",
  defaultModel: "deepseek-v4.1-flash",
  modelPlaceholder: "deepseek-v4.1-flash",
  apiKey: { url: "https://aiapi.network/keys" },
});
