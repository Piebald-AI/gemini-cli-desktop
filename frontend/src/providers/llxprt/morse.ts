import { defineProvider } from "./types.ts";

/** Private OpenAI-compatible API with uncensored and standard open-weight models. */
export default defineProvider({
  id: "morse",
  name: "Morse",
  tagline: "Uncensored + private",
  category: "gateway",
  cliProvider: "openai",
  baseUrl: "https://inference.trymorse.ai/v1",
  defaultModel: "z-ai/glm-5.3-flash-uncensored",
  modelPlaceholder: "z-ai/glm-5.3-flash-uncensored",
  apiKey: { url: "https://console.trymorse.ai" },
  catalog: {},
});
