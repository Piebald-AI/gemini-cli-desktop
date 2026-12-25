/**
 * Fetch Models: reads a provider's model list and turns it into picker
 * entries. Provider quirks come from the preset's `catalog` field.
 */
import { isChatModel } from "./chatModels.ts";
import { isValidModelId } from "./validation.ts";
import type {
  CatalogEntry,
  CatalogModel,
  CatalogRequest,
  LLxprtProviderDefinition,
} from "./types.ts";

/** Bearer auth, or no header at all when there is no key. */
export function authHeaders(apiKey: string): Record<string, string> {
  return apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
}

/** The raw entries of an OpenAI-style answer: `[...]` or `{ data: [...] }`. */
export function defaultEntries(body: unknown): unknown[] {
  if (Array.isArray(body)) return body;
  const data = (body as { data?: unknown } | null)?.data;
  return Array.isArray(data) ? data : [];
}

/**
 * An entry the picker can render: a non-blank string id and, if present,
 * string name and description.
 */
export function isWellFormedEntry(entry: unknown): entry is CatalogEntry {
  if (!entry || typeof entry !== "object") return false;
  const { id, name, description } = entry as CatalogEntry;
  return (
    typeof id === "string" &&
    id.trim() !== "" &&
    (name === undefined || typeof name === "string") &&
    (description === undefined || typeof description === "string")
  );
}

/**
 * Turns a decoded catalogue into picker entries: well-formed, chat-only,
 * launchable ids, each once, in the provider's preferred order.
 */
export function catalogModels(
  provider: LLxprtProviderDefinition,
  body: unknown
): CatalogModel[] {
  const catalog = provider.catalog ?? {};
  const seen = new Set<string>();
  const models: CatalogModel[] = [];
  for (const entry of (catalog.entries ?? defaultEntries)(body)) {
    if (!isWellFormedEntry(entry)) continue;
    const id = (entry.id as string).trim();
    // An id the backend would refuse to launch is not worth offering
    if (!isValidModelId(id)) continue;
    if (!isChatModel(entry)) continue;
    if (catalog.isChatModel && !catalog.isChatModel(entry)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    models.push({
      id,
      name: (entry.name as string | undefined) || id,
      description: (entry.description as string | undefined) || "",
    });
  }
  return catalog.arrange ? catalog.arrange(models) : models;
}

/** Thrown for an unsuccessful catalogue answer, with a user-facing message. */
export class CatalogError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "CatalogError";
    this.status = status;
  }
}

/** Requests the catalogue and returns the models to offer. */
export async function fetchCatalogModels(
  provider: LLxprtProviderDefinition,
  request: CatalogRequest
): Promise<CatalogModel[]> {
  const catalog = provider.catalog ?? {};
  const response = catalog.request
    ? await catalog.request(request)
    : await fetch(
        catalog.url ?? `${request.baseUrl.replace(/\/+$/, "")}/models`,
        {
          headers: authHeaders(request.apiKey),
          signal: request.signal,
        }
      );
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new CatalogError(
        `Invalid API key. Please check your ${provider.name} API key.`,
        response.status
      );
    }
    if (response.status === 429) {
      throw new CatalogError(
        "Rate limit exceeded. Please try again in a few minutes.",
        response.status
      );
    }
    throw new CatalogError(
      `Failed to fetch models: ${response.statusText}`,
      response.status
    );
  }
  return catalogModels(provider, await response.json());
}
