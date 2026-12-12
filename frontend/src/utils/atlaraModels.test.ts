import assert from "node:assert/strict";
import test from "node:test";

import { isAtlaraChatModel } from "./atlaraModels.ts";

test("Atlara keeps chat models", () => {
  for (const id of [
    "DeepSeek-V4.1-Flash",
    "GLM-5.3",
    "qwen/qwen3.8-27b",
    "claude-haiku-5.5",
    "gemini-3.8-flash",
  ]) {
    assert.equal(isAtlaraChatModel({ id, object: "model" }), true, id);
  }
});

test("Atlara drops image, audio, embedding and rerank models", () => {
  for (const id of [
    "black-forest-labs/flux.2-klein-4b",
    "gpt-image-2",
    "whisper-large-v3",
    "gpt-4o-mini-transcribe",
    "gpt-4o-mini-tts",
    "text-embedding-3-small",
    "qwen3-reranker",
  ]) {
    assert.equal(isAtlaraChatModel({ id }), false, id);
  }
});

test("Atlara rejects entries without a usable id", () => {
  for (const model of [null, undefined, "GLM-5.3", {}, { id: "" }, { id: 7 }]) {
    assert.equal(isAtlaraChatModel(model), false);
  }
});
