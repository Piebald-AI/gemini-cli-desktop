import assert from "node:assert/strict";
import test from "node:test";

import { catalogModels } from "./catalog.ts";
import flatkey from "./flatkey.ts";

test("Flatkey offers its chat models only", () => {
  const body = {
    object: "list",
    data: [
      { id: "deepseek-v4-1-flash-1214", type: "text" },
      { id: "glm-5.4", type: "text" },
      { id: "typesafe/jev-1.13", type: "text" },
      { id: "seedream-5-0", type: "image" },
      { id: "wan3.0-video", type: "video" },
      { id: "sonilo-video-to-music", type: "audio" },
    ],
  };
  assert.deepEqual(
    catalogModels(flatkey, body).map((model) => model.id),
    ["deepseek-v4-1-flash-1214", "glm-5.4"]
  );
});
