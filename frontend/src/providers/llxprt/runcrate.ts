import { defineProvider } from "./types.ts";

/** OpenAI-compatible inference for open-weight models. */
export default defineProvider({
  id: "runcrate",
  name: "Runcrate",
  tagline: "Open-weight models",
  category: "gateway",
  cliProvider: "openai",
  baseUrl: "https://api.runcrate.ai/v1",
  defaultModel: "deepseek-ai/DeepSeek-V4.1-Flash",
  modelPlaceholder: "deepseek-ai/DeepSeek-V4.1-Flash",
  apiKey: { url: "https://runcrate.ai/dashboard/api-keys" },
  catalog: {
    // The catalogue also lists image, video and embedding models
    isChatModel: ({ output_modalities: outputs }) =>
      !Array.isArray(outputs) || outputs.includes("text"),
  },
});
