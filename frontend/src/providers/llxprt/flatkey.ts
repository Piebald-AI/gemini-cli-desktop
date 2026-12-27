import { defineProvider, type CatalogEntry } from "./types.ts";

/**
 * Flatkey lists all its models in one catalogue. Image, video and audio models
 * carry a `type` that the generic chat filter reads; `typesafe/...` is a
 * decision model that is typed as text but takes no chat requests.
 */
export function isFlatkeyChatModel({ id }: CatalogEntry): boolean {
  return !(typeof id === "string" && id.startsWith("typesafe/"));
}

/** OpenAI-compatible gateway to DeepSeek, Kimi, Qwen, GLM, Gemini and others. */
export default defineProvider({
  id: "flatkey",
  name: "Flatkey",
  tagline: "Multi-provider",
  category: "gateway",
  cliProvider: "openai",
  baseUrl: "https://router.flatkey.ai/v1",
  defaultModel: "deepseek-v4-1-flash-1214",
  modelPlaceholder: "deepseek-v4-1-flash-1214",
  apiKey: { url: "https://console.flatkey.ai/keys" },
  catalog: { isChatModel: isFlatkeyChatModel },
});
