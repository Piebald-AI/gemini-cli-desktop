import assert from "node:assert/strict";
import test from "node:test";

import { catalogModels } from "./catalog.ts";
import quicksilverpro from "./quicksilverpro.ts";

test("QuickSilver Pro keeps models without chat completions out of the chat selector", () => {
  const text = { output_modalities: ["text"] };
  const models = catalogModels(quicksilverpro, {
    data: [
      {
        id: "deepseek-v4.1-flash-1214",
        architecture: text,
        supported_apis: ["chat.completions", "responses"],
      },
      // Transcription and decision models output text as well
      {
        id: "qwen3-asr",
        architecture: text,
        supported_apis: ["audio.transcriptions"],
      },
      { id: "jev-1.13", architecture: text, supported_apis: ["systemone"] },
      {
        id: "qwen-image-3.5",
        architecture: { output_modalities: ["image"] },
        supported_apis: ["images.generations"],
      },
    ],
  });
  assert.deepEqual(
    models.map((model) => model.id),
    ["deepseek-v4.1-flash-1214"]
  );
});
