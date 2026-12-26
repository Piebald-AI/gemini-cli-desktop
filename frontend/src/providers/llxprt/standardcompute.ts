import { defineProvider } from "./types.ts";

/**
 * OpenAI-compatible gateway. The `StandardCompute` model routes each request
 * to the cheapest enabled model that can handle it, with automatic fallback;
 * pinned model ids come from `/v1/models`.
 */
export default defineProvider({
  id: "standardcompute",
  name: "Standard Compute",
  tagline: "Multi-provider",
  category: "gateway",
  cliProvider: "openai",
  baseUrl: "https://api.stdcmpt.com/v1",
  defaultModel: "StandardCompute",
  modelPlaceholder: "StandardCompute",
  apiKey: { url: "https://standardcompute.com" },
  catalog: {},
});
