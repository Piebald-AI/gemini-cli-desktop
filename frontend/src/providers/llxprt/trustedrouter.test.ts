import assert from "node:assert/strict";
import test from "node:test";

import { catalogModels } from "./catalog.ts";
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
