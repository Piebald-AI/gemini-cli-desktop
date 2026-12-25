import { defineProvider, type CatalogEntry } from "./types.ts";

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
  baseUrl: "https://api.trustedrouter.com/v1",
  defaultModel: "deepseek/deepseek-v4-flash",
  modelPlaceholder: "deepseek/deepseek-v4-flash",
  apiKey: { url: "https://trustedrouter.com/console/api-keys" },
  catalog: { isChatModel: isTrustedRouterChatModel },
});
