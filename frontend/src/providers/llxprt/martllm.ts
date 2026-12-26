import { defineProvider } from "./types.ts";

/** OpenAI-compatible API: one prepaid key for open and hosted chat models. */
export default defineProvider({
  id: "martllm",
  name: "MartLLM",
  tagline: "Multi-provider",
  category: "gateway",
  cliProvider: "openai",
  baseUrl: "https://api.martllm.com/v1",
  defaultModel: "deepseek/deepseek-v4-flash",
  modelPlaceholder: "deepseek/deepseek-v4-flash",
  apiKey: { url: "https://martllm.com/dashboard/keys" },
  // `GET /models` without a `type` filter lists chat models only; image,
  // video and audio models are listed with `?type=`, so none reach the picker
  catalog: {},
});
