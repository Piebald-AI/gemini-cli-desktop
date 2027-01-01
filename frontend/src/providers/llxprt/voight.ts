import { defineProvider } from "./types.ts";

/** OpenAI-compatible API: one prepaid key for open and commercial models. */
export default defineProvider({
  id: "voight",
  name: "Voight",
  tagline: "Multi-provider",
  category: "gateway",
  cliProvider: "openai",
  baseUrl: "https://gateway.voight.xyz/v1",
  defaultModel: "qwen/qwen4-35b-a3b",
  modelPlaceholder: "qwen/qwen4-35b-a3b",
  apiKey: { url: "https://dashboard.voight.xyz/keys" },
  // `GET /models` lists chat models only and allows browser requests
  catalog: {},
});
