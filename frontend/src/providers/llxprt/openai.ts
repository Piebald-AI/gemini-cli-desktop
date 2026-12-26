import { defineProvider } from "./types.ts";

export default defineProvider({
  id: "openai",
  name: "OpenAI",
  tagline: "GPT",
  category: "first-party",
  cliProvider: "openai",
  modelPlaceholder: "gpt-4o",
  apiKey: { url: "https://platform.openai.com/api-keys" },
});
