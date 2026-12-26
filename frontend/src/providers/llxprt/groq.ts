import { defineProvider } from "./types.ts";

export default defineProvider({
  id: "groq",
  name: "Groq",
  category: "first-party",
  cliProvider: "groq",
  modelPlaceholder: "llama-3.3-70b-versatile",
  apiKey: { url: "https://console.groq.com/keys" },
});
