import { authHeaders } from "./catalog.ts";
import { defineProvider } from "./types.ts";

const BASE_URL = "https://router.requesty.ai/v1";

/** Access multiple AI providers through a single API. */
export default defineProvider({
  id: "requesty",
  name: "Requesty",
  tagline: "Multi-provider",
  category: "gateway",
  cliProvider: "openai",
  baseUrl: BASE_URL,
  defaultModel: "openai/gpt-4o-mini",
  modelPlaceholder: "openai/gpt-4o-mini",
  apiKey: { url: "https://app.requesty.ai/api-keys" },
  catalog: {
    // Curated managed policies first, full catalogue as fallback
    async request({ apiKey, signal }) {
      const init = { headers: authHeaders(apiKey), signal };
      const managed = await fetch(`${BASE_URL}/models/managed`, init);
      return managed.ok ? managed : fetch(`${BASE_URL}/models`, init);
    },
  },
});
