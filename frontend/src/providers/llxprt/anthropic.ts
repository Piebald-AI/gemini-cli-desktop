import { defineProvider } from "./types.ts";

export default defineProvider({
  id: "anthropic",
  name: "Anthropic",
  tagline: "Claude",
  category: "first-party",
  cliProvider: "anthropic",
  modelPlaceholder: "claude-sonnet-5-5",
  apiKey: { url: "https://console.anthropic.com/settings/keys" },
});
