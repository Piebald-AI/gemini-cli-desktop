import { defineProvider, type CatalogEntry } from "./types.ts";

/**
 * API Route lists chat and generated-media models in one catalogue; its
 * `supported_endpoint_types` says which endpoints a model serves.
 */
export function isAPIRouteChatModel(entry: CatalogEntry): boolean {
  const endpoints = entry.supported_endpoint_types;
  if (
    Array.isArray(endpoints) &&
    (!endpoints.includes("openai") ||
      endpoints.includes("image-generation") ||
      endpoints.includes("video-generation"))
  ) {
    return false;
  }
  const id = typeof entry.id === "string" ? entry.id : "";
  const name = id.split("/").pop() ?? id;
  return (
    !/^(gpt-image|dall-e|imagen|nano-banana|sora|veo|seedance|flux)/i.test(
      name
    ) && !name.includes("image-preview")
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
