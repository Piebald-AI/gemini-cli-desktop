/**
 * The LLxprt provider registry.
 *
 * To add a provider, create `<id>.ts` next to this file and add one import
 * and one entry below, keeping both lists alphabetical so concurrent
 * additions rarely touch the same lines. See
 * `.agents/skills/add-llxprt-provider/SKILL.md`.
 */
import type { LLxprtConfig } from "../../types/backend";
import type {
  LLxprtConnection,
  LLxprtProviderDefinition,
  ProviderCategory,
} from "./types.ts";
import { baseUrlError, modelIdError } from "./validation.ts";

import aiapiNetwork from "./aiapi-network.ts";
import anthropic from "./anthropic.ts";
import apiRoute from "./api-route.ts";
import atlara from "./atlara.ts";
import atlascloud from "./atlascloud.ts";
import bf16 from "./bf16.ts";
import cheaperinference from "./cheaperinference.ts";
import custom from "./custom.ts";
import droprouter from "./droprouter.ts";
import flatkey from "./flatkey.ts";
import gemini from "./gemini.ts";
import groq from "./groq.ts";
import hopscotch from "./hopscotch.ts";
import impactrelay from "./impactrelay.ts";
import infron from "./infron.ts";
import litellm from "./litellm.ts";
import martllm from "./martllm.ts";
import minimax from "./minimax.ts";
import morse from "./morse.ts";
import openai from "./openai.ts";
import openrouter from "./openrouter.ts";
import opper from "./opper.ts";
import quicksilverpro from "./quicksilverpro.ts";
import qwen from "./qwen.ts";
import requesty from "./requesty.ts";
import runcrate from "./runcrate.ts";
import standardcompute from "./standardcompute.ts";
import together from "./together.ts";
import trustedrouter from "./trustedrouter.ts";
import xai from "./xai.ts";

export const LLXPRT_PROVIDERS = [
  aiapiNetwork,
  anthropic,
  apiRoute,
  atlara,
  atlascloud,
  bf16,
  cheaperinference,
  custom,
  droprouter,
  flatkey,
  gemini,
  groq,
  hopscotch,
  impactrelay,
  infron,
  litellm,
  martllm,
  minimax,
  morse,
  openai,
  openrouter,
  opper,
  quicksilverpro,
  qwen,
  requesty,
  runcrate,
  standardcompute,
  together,
  trustedrouter,
  xai,
] as const;

/** Every preset id; saved configs refer to one of these. */
export type LLxprtProviderId = (typeof LLXPRT_PROVIDERS)[number]["id"];

export type { LLxprtProviderDefinition } from "./types.ts";

const BY_ID: ReadonlyMap<string, LLxprtProviderDefinition> = new Map(
  LLXPRT_PROVIDERS.map((provider) => [provider.id, provider])
);

export function getLLxprtProvider(
  id: string
): LLxprtProviderDefinition | undefined {
  return BY_ID.get(id);
}

export function isLLxprtProviderId(id: unknown): id is LLxprtProviderId {
  return typeof id === "string" && BY_ID.has(id);
}

const CATEGORY_ORDER: readonly ProviderCategory[] = [
  "first-party",
  "gateway",
  "self-hosted",
  "custom",
];

/** Presets in picker order: by category, then by name. */
export const LLXPRT_PROVIDER_PICKER_ORDER: readonly LLxprtProviderDefinition[] =
  [...LLXPRT_PROVIDERS].sort(
    (a, b) =>
      CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) ||
      a.name.localeCompare(b.name, "en", { sensitivity: "base" })
  );

/** "Requesty (Multi-provider)" */
export function providerLabel(provider: LLxprtProviderDefinition): string {
  return provider.tagline
    ? `${provider.name} (${provider.tagline})`
    : provider.name;
}

/**
 * The CLI provider and endpoint for a configuration. An editable base URL
 * falls back to the preset's default; a fixed one always uses the preset's,
 * so a stale saved URL can never redirect the key.
 */
export function resolveConnection(config: LLxprtConfig): LLxprtConnection {
  const provider = getLLxprtProvider(config.provider);
  if (!provider) {
    throw new Error(`Unknown LLxprt provider: ${config.provider}`);
  }
  if (provider.connection) return provider.connection(config);
  const baseUrl = provider.editableBaseUrl
    ? config.baseUrl.trim() || provider.baseUrl
    : provider.baseUrl;
  return { cliProvider: provider.cliProvider, baseUrl: baseUrl || undefined };
}

/**
 * Problems that keep a configuration from starting a session; empty when it
 * can start. The backend repeats the security-relevant checks.
 */
export function configErrors(config: LLxprtConfig): string[] {
  const provider = getLLxprtProvider(config.provider);
  if (!provider) return [`Unknown LLxprt provider: ${config.provider}`];
  const errors: string[] = [];
  const model = config.model.trim();
  if (model) {
    const error = modelIdError(model);
    if (error) errors.push(error);
  }
  const { baseUrl } = resolveConnection(config);
  if (baseUrl) {
    const error = baseUrlError(baseUrl);
    if (error) errors.push(error);
  } else if (provider.id !== provider.cliProvider) {
    // The key would otherwise go to the CLI's default endpoint
    errors.push(`Enter the base URL of your ${provider.name} endpoint.`);
  }
  return errors;
}

/**
 * The `llxprt_config` sent to the backend to start a session. Throws if the
 * configuration cannot start one.
 */
export function sessionConfig(config: LLxprtConfig): {
  provider: string;
  api_key: string;
  model: string;
  base_url?: string;
} {
  const [error] = configErrors(config);
  if (error) throw new Error(error);
  const { cliProvider, baseUrl } = resolveConnection(config);
  return {
    provider: cliProvider,
    api_key: config.apiKey,
    model: config.model.trim(),
    base_url: baseUrl,
  };
}

/**
 * The changes to apply when the user switches to a preset. The API key is
 * always cleared so the previous provider's key is never sent to the new
 * one.
 */
export function selectionUpdates(
  provider: LLxprtProviderDefinition
): Partial<LLxprtConfig> {
  const updates: Partial<LLxprtConfig> = {
    provider: provider.id as LLxprtProviderId,
    apiKey: "",
    baseUrl: provider.baseUrl ?? "",
    ...provider.onSelect?.(),
  };
  if (provider.defaultModel !== undefined) {
    updates.model = provider.defaultModel;
  }
  return updates;
}
