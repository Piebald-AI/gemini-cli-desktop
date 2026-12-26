import { defineProvider } from "./types.ts";

/** EU-hosted gateway to models from many AI providers. */
export default defineProvider({
  id: "opper",
  name: "Opper",
  tagline: "Multi-provider",
  category: "gateway",
  cliProvider: "openai",
  baseUrl: "https://api.opper.ai/v3/compat",
  defaultModel: "claude-sonnet-4-6",
  modelPlaceholder: "claude-sonnet-4-6",
  apiKey: { url: "https://platform.opper.ai" },
  catalog: {},
});
