import { defineProvider } from "./types.ts";

/** Verified MiniMax routes, listed first in this order. */
const MINIMAX_ROUTES = [
  "minimax/minimax-m3.1-flash:free",
  "minimax/minimax-m3",
];

const isMiniMaxText = (id: string) =>
  /^minimax\/(?:minimax-m\d|(?:minimax-)?text-|minimax-01)/i.test(id);

/**
 * Hides MiniMax text models other than the verified routes and lists those
 * first. Suggestions only: saved and typed ids stay valid.
 */
export function arrangeOpenRouterModels<T extends { id: string }>(
  models: T[]
): T[] {
  const rank = (id: string) => {
    const index = MINIMAX_ROUTES.indexOf(id);
    return index < 0 ? MINIMAX_ROUTES.length : index;
  };
  return models
    .filter(({ id }) => !isMiniMaxText(id) || MINIMAX_ROUTES.includes(id))
    .sort((a, b) => rank(a.id) - rank(b.id));
}

/** Access multiple AI providers through a single API. */
export default defineProvider({
  id: "openrouter",
  name: "OpenRouter",
  tagline: "Multi-provider",
  category: "gateway",
  cliProvider: "openai",
  baseUrl: "https://openrouter.ai/api/v1",
  defaultModel: "anthropic/claude-sonnet-4.5",
  modelPlaceholder: "anthropic/claude-sonnet-4.5",
  apiKey: { url: "https://openrouter.ai/keys" },
  catalog: { arrange: arrangeOpenRouterModels },
});
