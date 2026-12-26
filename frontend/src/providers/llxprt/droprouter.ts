import { defineProvider } from "./types.ts";

/** Prepaid OpenAI-compatible API for models from several labs. */
export default defineProvider({
  id: "droprouter",
  name: "DropRouter",
  tagline: "Multi-provider",
  category: "gateway",
  cliProvider: "openai",
  baseUrl: "https://droprouter.com/v1",
  defaultModel: "deepseek-v4.1-flash",
  modelPlaceholder: "deepseek-v4.1-flash",
  apiKey: { url: "https://droprouter.com/#api-keys" },
  // The generic chat filter drops image and video rows by `type`; embedding
  // rows have no `type`, only a `kind`
  catalog: { isChatModel: (entry) => entry.kind !== "embedding" },
});
