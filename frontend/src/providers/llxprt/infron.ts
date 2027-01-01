import { defineProvider } from "./types.ts";

export default defineProvider({
  id: "infron",
  name: "Infron",
  tagline: "Multi-provider",
  category: "gateway",
  cliProvider: "openai",
  baseUrl: "https://llm.onerouter.pro/v1",
  defaultModel: "openai/gpt-4o-mini",
  modelPlaceholder: "openai/gpt-4o-mini",
  apiKey: { url: "https://infron.ai/dashboard/apiKeys" },
  catalog: {
    // The catalogue also contains media models and models served only
    // through other protocols. Keep plain OpenAI-style ID-only entries.
    isChatModel(entry) {
      if (entry.deprecated || entry.is_display_only) return false;
      const endpoints = entry.supported_endpoint_types;
      return (
        (entry.category_type === undefined || entry.category_type === "LLM") &&
        (endpoints === undefined ||
          (Array.isArray(endpoints) && endpoints.includes("openai")))
      );
    },
  },
});
