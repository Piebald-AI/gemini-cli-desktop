import { defineProvider } from "./types.ts";

/** Gateway to models from many AI providers. */
export default defineProvider({
  id: "cheaperinference",
  name: "Cheaper Inference",
  tagline: "Multi-provider",
  category: "gateway",
  cliProvider: "openai",
  baseUrl: "https://api.cheaperinference.com/v1",
  defaultModel: "gpt-5.4-mini",
  modelPlaceholder: "gpt-5.4-mini",
  apiKey: { url: "https://cheaperinference.com/signup" },
  catalog: {},
});
