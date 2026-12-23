/**
 * The shape of an LLxprt provider preset.
 *
 * Each preset lives in its own file in this directory and is listed once in
 * `index.ts`. Everything provider-specific (endpoints, defaults, catalogue
 * quirks, extra settings) belongs in the preset, never in UI or backend code.
 */
import type { LLxprtConfig } from "../../types/backend";

/**
 * Providers the LLxprt CLI implements natively, i.e. the values it accepts
 * for `--provider`. The Rust backend allowlists exactly these names; keep
 * the two lists in sync (`CLI_PROVIDERS` in `crates/backend/src/session/llxprt.rs`).
 */
export const LLXPRT_CLI_PROVIDERS = [
  "anthropic",
  "gemini",
  "groq",
  "openai",
  "qwen",
  "together",
  "xai",
] as const;
export type LLxprtCliProvider = (typeof LLXPRT_CLI_PROVIDERS)[number];

/** Groups the provider picker. Within a group, presets sort by name. */
export type ProviderCategory =
  | "first-party"
  | "gateway"
  | "self-hosted"
  | "custom";

/** What the CLI is launched with for a configuration. */
export interface LLxprtConnection {
  cliProvider: LLxprtCliProvider;
  /** Passed as `--baseurl`; undefined uses the CLI's built-in endpoint. */
  baseUrl?: string;
}

/** A model offered by Fetch Models. */
export interface CatalogModel {
  id: string;
  name: string;
  description: string;
}

/** One raw entry of a provider's model list, before validation. */
export type CatalogEntry = Record<string, unknown> & { id?: unknown };

export interface CatalogRequest {
  /** The resolved base URL of the connection. */
  baseUrl: string;
  apiKey: string;
  signal: AbortSignal;
}

/** How Fetch Models reads a provider's model list. */
export interface ProviderCatalog {
  /** OpenAI-style model list URL. Defaults to `${baseUrl}/models`. */
  url?: string;
  /** Custom request, for endpoints with a fallback or a different shape. */
  request?: (request: CatalogRequest) => Promise<Response>;
  /** Raw entries of the decoded body. Defaults to the body or `body.data`. */
  entries?: (body: unknown) => unknown[];
  /** Provider-specific chat filter, applied after the generic one. */
  isChatModel?: (entry: CatalogEntry) => boolean;
  /** Reorders or hides suggestions; never affects typed model ids. */
  arrange?: <T extends { id: string }>(models: T[]) => T[];
  /** Models differ per endpoint (self-hosted): cache per base URL. */
  cachePerEndpoint?: boolean;
}

/** An extra setting rendered as a select, stored on the config. */
export interface ProviderOption {
  key: "apiFormat" | "region";
  /** i18n key of the label. */
  labelKey: string;
  defaultValue: string;
  choices: readonly { value: string; labelKey: string }[];
}

export interface LLxprtProviderDefinition<Id extends string = string> {
  /** Stable id stored in saved settings. Never rename an existing one. */
  id: Id;
  /** Shown in the picker and in messages ("Requesty", "Atlas Cloud"). */
  name: string;
  /** Shown after the name in the picker ("Multi-provider"). */
  tagline?: string;
  category: ProviderCategory;
  /** The CLI provider this preset drives. */
  cliProvider: LLxprtCliProvider;
  /**
   * Endpoint passed to the CLI. Required for every preset whose id differs
   * from its `cliProvider`, so its key never reaches the CLI's default
   * endpoint. Omit for the CLI's own provider.
   */
  baseUrl?: string;
  /** The user may edit the base URL (self-hosted or custom endpoints). */
  editableBaseUrl?: boolean;
  /** Placeholder of the base URL field when it is editable. */
  baseUrlPlaceholder?: string;
  /**
   * Model selected when the user switches to this preset. Omit to keep the
   * current model; `""` clears it.
   */
  defaultModel?: string;
  modelPlaceholder: string;
  /** Typeahead suggestions for the model field. */
  suggestedModels?: readonly string[];
  apiKey?: {
    /** The endpoint can be used without a key (e.g. an open proxy). */
    optional?: boolean;
    /** Where to create a key; listed in PROVIDERS.md. */
    url?: string;
  };
  /** Enables Fetch Models. */
  catalog?: ProviderCatalog;
  /** Extra settings shown under the API key. */
  options?: readonly ProviderOption[];
  /** i18n key of a read-only field showing the resolved endpoint. */
  endpointLabelKey?: string;
  /** Resolves the CLI connection; see `resolveConnection` for the default. */
  connection?: (config: LLxprtConfig) => LLxprtConnection;
  /** Extra changes applied when the user selects this preset. */
  onSelect?: () => Partial<LLxprtConfig>;
  /** Extra changes applied when the user edits the base URL. */
  onBaseUrlChange?: (previous: string, next: string) => Partial<LLxprtConfig>;
}

/**
 * Declares a preset. Keeps the literal `id` type so the registry can derive
 * the `LLxprtProvider` union.
 */
export function defineProvider<const Id extends string>(
  definition: LLxprtProviderDefinition<Id>
): LLxprtProviderDefinition<Id> {
  return definition;
}
