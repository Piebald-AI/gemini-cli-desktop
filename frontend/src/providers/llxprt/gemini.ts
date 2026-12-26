import { defineProvider } from "./types.ts";

export default defineProvider({
  id: "gemini",
  name: "Google Gemini",
  category: "first-party",
  cliProvider: "gemini",
  modelPlaceholder: "gemini-3.1-pro-preview",
  apiKey: { url: "https://aistudio.google.com/apikey" },
});
