import assert from "node:assert/strict";
import test from "node:test";

import { catalogModels, fetchCatalogModels } from "./catalog.ts";
import trustedrouter from "./trustedrouter.ts";

const offered = (entries: unknown[]) =>
  catalogModels(trustedrouter, { data: entries }).map((model) => model.id);

test("TrustedRouter offers chat models and hides ones marked as not chat", () => {
  const text = { modality: "text->text", output_modalities: ["text"] };
  assert.deepEqual(
    offered([
      {
        id: "deepseek/deepseek-v4-flash",
        name: "DeepSeek V4 Flash",
        architecture: text,
        trustedrouter: { supports_chat: true },
      },
      {
        id: "trustedrouter/selector",
        name: "TrustedRouter Selector",
        architecture: text,
        trustedrouter: { supports_chat: false },
      },
      {
        id: "mistralai/mistral-embed",
        trustedrouter: { supports_chat: false },
      },
      { id: "anthropic/claude-sonnet-5.5" },
      { id: "vendor/null-metadata", trustedrouter: null },
    ]),
    [
      "deepseek/deepseek-v4-flash",
      "anthropic/claude-sonnet-5.5",
      "vendor/null-metadata",
    ]
  );
});

test("TrustedRouter's model list request names the app", async (t) => {
  const calls: { url: string; headers: unknown }[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, init: { headers: unknown }) => {
      calls.push({ url, headers: init.headers });
      return Response.json({ data: [{ id: "deepseek/deepseek-v4-flash" }] });
    }
  );
  const models = await fetchCatalogModels(trustedrouter, {
    baseUrl: "https://api.trustedrouter.com/v1",
    apiKey: "sk-test",
    signal: new AbortController().signal,
  });
  assert.deepEqual(
    models.map(({ id }) => id),
    ["deepseek/deepseek-v4-flash"]
  );
  assert.deepEqual(calls, [
    {
      url: "https://api.trustedrouter.com/v1/models",
      headers: {
        Authorization: "Bearer sk-test",
        "X-Title": "Gemini CLI Desktop",
      },
    },
  ]);
});
