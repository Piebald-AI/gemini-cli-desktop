import { defineProvider } from "./types.ts";

export default defineProvider({
  id: "xai",
  name: "xAI",
  tagline: "Grok",
  category: "first-party",
  cliProvider: "xai",
  modelPlaceholder: "grok-beta",
  apiKey: { url: "https://console.x.ai/" },
});
