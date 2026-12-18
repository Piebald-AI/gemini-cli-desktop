/**
 * A LiteLLM proxy serves the model aliases its operator configured.
 * `/model/info` says what each alias is (chat, embedding, image, ...), which
 * a plain `/v1/models` list cannot, so only chat aliases reach the selector.
 */

/** The proxy root: `/model/info` sits beside `/v1`, not under it. */
export function liteLLMProxyRoot(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "").replace(/\/v1$/, "");
}

/**
 * The chat aliases of a `/model/info` answer, or the ids of a `/v1/models`
 * answer, sorted and each listed once.
 */
export function liteLLMChatModels(data: unknown): { id: string }[] {
  const entries = (data as { data?: unknown })?.data;
  const ids = new Set<string>();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const id = entry?.model_name ?? entry?.id;
    const mode = entry?.model_info?.mode ?? "chat";
    if (typeof id === "string" && id.trim() && mode === "chat") {
      ids.add(id.trim());
    }
  }
  return [...ids].sort().map((id) => ({ id }));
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
  const init = {
    headers: (apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) as Record<
      string,
      string
    >,
    signal,
  };
  const info = await fetchImpl(`${root}/model/info`, init);
  if ([401, 403, 404].includes(info.status)) {
    return fetchImpl(`${root}/v1/models`, init);
  }
  return info;
}
