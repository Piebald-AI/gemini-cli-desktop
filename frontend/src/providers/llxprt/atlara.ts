import { defineProvider } from "./types.ts";

/** OpenAI-compatible API for open models plus Claude, GPT and Gemini. */
export default defineProvider({
  id: "atlara",
  name: "Atlara",
  tagline: "Local-first, multi-provider",
  category: "gateway",
  cliProvider: "openai",
  baseUrl: "https://api.atlara.ai/v1",
  defaultModel: "DeepSeek-V4.1-Flash",
  modelPlaceholder: "DeepSeek-V4.1-Flash",
  apiKey: { url: "https://cloud.atlara.ai" },
  // The catalogue also lists image, transcription and embedding models; the
  // generic chat filter drops them by id
  catalog: {},
});
