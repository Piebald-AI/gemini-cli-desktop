import assert from "node:assert/strict";
import test from "node:test";

import { catalogModels } from "./catalog.ts";
import infron from "./infron.ts";

test("Infron keeps prefixed chat IDs and skips unavailable or incompatible entries", () => {
  const chat = { category_type: "LLM", supported_endpoint_types: ["openai"] };
  const models = catalogModels(infron, {
    data: [
      { ...chat, id: "openai/gpt-4o-mini" },
      { ...chat, id: "vendor/retired", deprecated: true },
      { ...chat, id: "vendor/listed", is_display_only: true },
      { ...chat, id: "vendor/other", category_type: "VIDEO" },
      {
        ...chat,
        id: "vendor/responses",
        supported_endpoint_types: ["openai-response"],
      },
      { ...chat, id: "vendor/broken", supported_endpoint_types: "openai" },
      { id: "vendor/plain" },
    ],
  });
  assert.deepEqual(
    models.map((model) => model.id),
    ["openai/gpt-4o-mini", "vendor/plain"]
  );
});
