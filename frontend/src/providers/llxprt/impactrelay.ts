import { defineProvider } from "./types.ts";

/** OpenAI-compatible gateway for GPT, Claude, Gemini, Grok and other models. */
export default defineProvider({
  id: "impactrelay",
  name: "Impact Relay",
  tagline: "Multi-provider",
  category: "gateway",
  cliProvider: "openai",
  baseUrl: "https://api.impact-relay.com/v1",
  defaultModel: "claude-sonnet-5-5",
  modelPlaceholder: "claude-sonnet-5-5",
  apiKey: { url: "https://impact-relay.com/api-keys" },
  // No `catalog`: the API rejects the CORS preflight that the webview sends
  // for a request with an Authorization header, so Fetch Models would fail
});
