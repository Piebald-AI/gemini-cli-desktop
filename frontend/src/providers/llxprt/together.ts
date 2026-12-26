import { defineProvider } from "./types.ts";

export default defineProvider({
  id: "together",
  name: "Together AI",
  category: "first-party",
  cliProvider: "together",
  modelPlaceholder: "meta-llama/Llama-3-70b-chat-hf",
  apiKey: { url: "https://api.together.xyz/settings/api-keys" },
});
