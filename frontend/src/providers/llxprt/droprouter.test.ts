import assert from "node:assert/strict";
import test from "node:test";

import { catalogModels } from "./catalog.ts";
import droprouter from "./droprouter.ts";

test("DropRouter keeps image, video and embedding rows out of the chat selector", () => {
  const models = catalogModels(droprouter, {
    data: [
      { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash", type: "chat" },
      { id: "some-image-model", type: "image" },
      { id: "some-video-model", type: "video" },
      // Embedding rows have a `kind` but no `type`
      { id: "qwen3-vectors-4b", kind: "embedding" },
    ],
  });
  assert.deepEqual(
    models.map((model) => model.id),
    ["deepseek-v4.1-flash"]
  );
});
