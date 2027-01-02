import { defineProvider } from "./types.ts";

/** Paid OpenAI-compatible API for models from several labs on one key. */
export default defineProvider({
  id: "quicksilverpro",
  name: "QuickSilver Pro",
  tagline: "Multi-provider",
  category: "gateway",
  cliProvider: "openai",
  baseUrl: "https://api.quicksilverpro.io/v1",
  defaultModel: "deepseek-v4.1-flash-1214",
  modelPlaceholder: "deepseek-v4.1-flash-1214",
  apiKey: {
    url: "https://quicksilverpro.io/dashboard/?utm_source=gemini-cli-desktop",
  },
  // The generic chat filter drops image and speech rows; transcription and
  // decision models also output text, so only `supported_apis` marks them
  catalog: {
    isChatModel: (entry) =>
      !Array.isArray(entry.supported_apis) ||
      entry.supported_apis.includes("chat.completions"),
  },
});
