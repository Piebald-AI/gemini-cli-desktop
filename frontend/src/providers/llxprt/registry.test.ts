/**
 * Checks every registered preset, so a new provider is covered without
 * writing a test. Provider-specific behaviour goes in `<id>.test.ts`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import type { LLxprtConfig } from "../../types/backend";
import {
  getLLxprtProvider,
  LLXPRT_PROVIDER_PICKER_ORDER,
  LLXPRT_PROVIDERS,
  providerLabel,
  resolveConnection,
  selectionUpdates,
  sessionConfig,
} from "./index.ts";
import { isChatModel } from "./chatModels.ts";
import { LLXPRT_CLI_PROVIDERS } from "./types.ts";
import { isValidModelId } from "./validation.ts";

const PROVIDERS_MD = readFileSync(
  new URL("../../../../PROVIDERS.md", import.meta.url),
  "utf8"
);

/** The config right after selecting a preset in a fresh settings dialog. */
function selected(id: string): LLxprtConfig {
  const provider = getLLxprtProvider(id)!;
  return {
    type: "llxprt",
    provider: "anthropic",
    apiKey: "previous-key",
    model: "previous-model",
    baseUrl: "https://previous.example/v1",
    ...selectionUpdates(provider),
  };
}

test("registry ids are unique, lowercase and listed alphabetically", () => {
  const ids = LLXPRT_PROVIDERS.map((provider) => provider.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids, [...ids].sort());
  for (const id of ids) assert.match(id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
});

test("the picker lists every preset once, custom last", () => {
  assert.equal(LLXPRT_PROVIDER_PICKER_ORDER.length, LLXPRT_PROVIDERS.length);
  assert.equal(LLXPRT_PROVIDER_PICKER_ORDER.at(-1)?.id, "custom");
  const labels = LLXPRT_PROVIDER_PICKER_ORDER.map(providerLabel);
  assert.equal(new Set(labels).size, labels.length);
});

for (const provider of LLXPRT_PROVIDERS) {
  test(`${provider.id}: drives a native CLI provider`, () => {
    assert.ok(LLXPRT_CLI_PROVIDERS.includes(provider.cliProvider));
    const { cliProvider } = resolveConnection(selected(provider.id));
    assert.ok(LLXPRT_CLI_PROVIDERS.includes(cliProvider));
  });

  test(`${provider.id}: a third-party key never falls back to the CLI's default endpoint`, () => {
    if (provider.id === provider.cliProvider) return;
    if (provider.id === "custom") return; // the user must enter one
    const { baseUrl } = resolveConnection(selected(provider.id));
    assert.ok(baseUrl, `${provider.id} resolves a base URL`);
    const url = new URL(baseUrl);
    assert.ok(
      url.protocol === "https:" || provider.category === "self-hosted",
      `${baseUrl} uses HTTPS`
    );
  });

  test(`${provider.id}: selecting clears the key and applies defaults`, () => {
    const config = selected(provider.id);
    assert.equal(config.provider, provider.id);
    assert.equal(config.apiKey, "");
    assert.equal(config.baseUrl, provider.baseUrl ?? "");
    assert.equal(config.model, provider.defaultModel ?? "previous-model");
    assert.ok(provider.modelPlaceholder);
  });

  test(`${provider.id}: default and suggested models are valid chat models`, () => {
    for (const id of [
      ...(provider.defaultModel ? [provider.defaultModel] : []),
      ...(provider.suggestedModels ?? []),
    ]) {
      assert.ok(isValidModelId(id), `${id} is a valid model id`);
      assert.ok(isChatModel({ id }), `${id} looks like a chat model`);
    }
  });

  test(`${provider.id}: a fixed endpoint ignores a stale saved base URL`, () => {
    if (provider.editableBaseUrl) return;
    const stale = { ...selected(provider.id), baseUrl: "https://evil.example" };
    assert.equal(
      sessionConfig(stale).base_url,
      resolveConnection(selected(provider.id)).baseUrl
    );
  });

  test(`${provider.id}: is documented in PROVIDERS.md`, () => {
    assert.ok(PROVIDERS_MD.includes(provider.name), provider.name);
    if (provider.apiKey?.url) {
      assert.ok(
        PROVIDERS_MD.includes(provider.apiKey.url),
        provider.apiKey.url
      );
    }
    if (provider.baseUrl && !provider.connection) {
      assert.ok(PROVIDERS_MD.includes(provider.baseUrl), provider.baseUrl);
    }
  });
}
