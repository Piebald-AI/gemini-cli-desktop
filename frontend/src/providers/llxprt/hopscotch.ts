import { defineProvider } from "./types.ts";

/**
 * Canadian OpenAI-compatible router. Model ids must include the provider.
 *
 * No `catalog`: the API sends no CORS headers and rejects the preflight, so
 * Fetch Models could never load `/models` from the app.
 */
export default defineProvider({
  id: "hopscotch",
  name: "Hopscotch",
  tagline: "Multi-provider",
  category: "gateway",
  cliProvider: "openai",
  baseUrl: "https://api.hopscotchlabs.ai/v1",
  defaultModel: "z-ai/glm-5.3",
  modelPlaceholder: "z-ai/glm-5.3",
  apiKey: { url: "https://platform.hopscotchlabs.ai/keys" },
});
