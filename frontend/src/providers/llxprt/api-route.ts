import { defineProvider, type CatalogEntry } from "./types.ts";

/**
 * API Route lists chat and generated-media models in one catalogue; its
 * `supported_endpoint_types` says which endpoints a model serves. Media
 * names (`gpt-image-1`, `veo-3`) are caught by the generic chat filter.
 */
export function isAPIRouteChatModel(entry: CatalogEntry): boolean {
  const endpoints = entry.supported_endpoint_types;
  return !(
    Array.isArray(endpoints) &&
    (!endpoints.includes("openai") ||
      endpoints.includes("image-generation") ||
      endpoints.includes("video-generation"))
  );
}

/** OpenAI-compatible gateway to models from multiple providers. */
export default defineProvider({
  id: "api-route",
  name: "API Route",
  tagline: "Multi-provider",
  category: "gateway",
  cliProvider: "openai",
  baseUrl: "https://global.api-route.com/v1",
  defaultModel: "gpt-6.1-sol",
  modelPlaceholder: "gpt-6.1-sol",
  apiKey: { url: "https://www.api-route.com/api-keys" },
  catalog: { isChatModel: isAPIRouteChatModel },
});
