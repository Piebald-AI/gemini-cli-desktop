/**
 * A LiteLLM proxy serves the model aliases its operator configured.
 * `/model/info` says what each alias is (chat, embedding, image, ...), which
 * a plain `/v1/models` list cannot, so only chat aliases reach the selector.
 */
import { authHeaders } from "./catalog.ts";
import { defineProvider } from "./types.ts";

/** `litellm --config` listens on port 4000. */
export const LITELLM_DEFAULT_BASE_URL = "http://localhost:4000/v1";

/**
 * The proxy root: `/model/info` sits beside `/v1`, not under it. Only the
 * path loses `/v1`; the scheme, host, and port stay. A query or fragment is
 * dropped, since appending a path after one would make a broken request
 * URL. Input that does not parse alone (such as `//host/v1`) is trimmed as
 * text.
 */
export function liteLLMProxyRoot(baseUrl: string): string {
  const stripV1 = (path: string) =>
    path.replace(/\/+$/, "").replace(/\/v1$/, "");
  const trimmed = baseUrl.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return stripV1(trimmed);
  }
  // `localhost:4000/v1` parses with `localhost:` as its scheme
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return stripV1(trimmed);
  }
  url.pathname = stripV1(url.pathname);
  url.search = "";
  url.hash = "";
  return url.href.replace(/\/+$/, "");
}

/** The first URL the catalogue fetch requests. */
export function liteLLMCatalogueUrl(baseUrl: string): string {
  return `${liteLLMProxyRoot(baseUrl)}/model/info`;
}

/**
 * The chat aliases of a `/model/info` answer, or the ids of a `/v1/models`
 * answer, sorted and each listed once. An explicit chat mode is kept, so an
 * alias such as `audio-support` is not mistaken for an audio model.
 */
export function liteLLMChatModels(
  data: unknown
): { id: string; mode?: "chat" }[] {
  const entries = (data as { data?: unknown })?.data;
  const explicit = new Map<string, boolean>();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const id = entry?.model_name ?? entry?.id;
    const mode = entry?.model_info?.mode;
    if (typeof id !== "string" || !id.trim()) continue;
    if ((mode ?? "chat") !== "chat") continue;
    const alias = id.trim();
    explicit.set(alias, explicit.get(alias) || mode === "chat");
  }
  return [...explicit.keys()]
    .sort()
    .map((id) => (explicit.get(id) ? { id, mode: "chat" } : { id }));
}

/**
 * Asks the proxy for its models. A virtual key limited to calling models
 * gets 401/403 from `/model/info`, and an older proxy 404, so those fall back
 * to `/v1/models`. The key is optional: a proxy without a master key needs
 * none.
 */
export async function fetchLiteLLMCatalogue(
  baseUrl: string,
  apiKey: string,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const root = liteLLMProxyRoot(baseUrl);
  const init = { headers: authHeaders(apiKey), signal };
  const info = await fetchImpl(liteLLMCatalogueUrl(baseUrl), init);
  if ([401, 403, 404].includes(info.status)) {
    return fetchImpl(`${root}/v1/models`, init);
  }
  return info;
}

/** Your LiteLLM proxy, routing to the providers its config lists. */
export default defineProvider({
  id: "litellm",
  name: "LiteLLM",
  tagline: "Self-hosted proxy",
  category: "self-hosted",
  cliProvider: "openai",
  baseUrl: LITELLM_DEFAULT_BASE_URL,
  editableBaseUrl: true,
  baseUrlPlaceholder: LITELLM_DEFAULT_BASE_URL,
  // Aliases differ per proxy: clear the previous provider's model so one is
  // picked from Fetch Models
  defaultModel: "",
  modelPlaceholder: "model alias from your proxy",
  apiKey: { optional: true },
  catalog: {
    request: ({ baseUrl, apiKey, signal }) =>
      fetchLiteLLMCatalogue(baseUrl, apiKey, signal),
    entries: liteLLMChatModels,
    cachePerEndpoint: true,
  },
  // Drop the model when the proxy changes, but not on edits within one root
  onBaseUrlChange(previous, next) {
    const rootOf = (url: string) =>
      liteLLMProxyRoot(url.trim() || LITELLM_DEFAULT_BASE_URL);
    return rootOf(previous) === rootOf(next) ? {} : { model: "" };
  },
});
