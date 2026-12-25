import { authHeaders } from "./catalog.ts";
import { defineProvider, type CatalogEntry } from "./types.ts";

const BASE_URL = "https://api.trustedrouter.com/v1";

/**
 * TrustedRouter lists helper models that `/chat/completions` doesn't serve;
 * its metadata marks them with `trustedrouter.supports_chat: false`.
 */
export function isTrustedRouterChatModel(entry: CatalogEntry): boolean {
  const metadata = entry.trustedrouter as
    | { supports_chat?: unknown }
    | null
    | undefined;
  return metadata?.supports_chat !== false;
}

/** Encrypted gateway to models from multiple providers. */
export default defineProvider({
  id: "trustedrouter",
  name: "TrustedRouter",
  tagline: "Multi-provider",
  category: "gateway",
  cliProvider: "openai",
  baseUrl: BASE_URL,
  defaultModel: "deepseek/deepseek-v4-flash",
  modelPlaceholder: "deepseek/deepseek-v4-flash",
  apiKey: {
    url: "https://trustedrouter.com/console/api-keys?utm_source=gemini-cli-desktop",
  },
  catalog: {
    isChatModel: isTrustedRouterChatModel,
    // Names this app, so TrustedRouter can see where the request came from
    request: ({ apiKey, signal }) =>
      fetch(`${BASE_URL}/models`, {
        headers: { ...authHeaders(apiKey), "X-Title": "Gemini CLI Desktop" },
        signal,
      }),
  },
});
