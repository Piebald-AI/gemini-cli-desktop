import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import type { LLxprtConfig } from "../../types/backend";
import { configErrors, sessionConfig } from "./index.ts";
import {
  isValidBaseUrl,
  isValidModelId,
  MAX_MODEL_ID_LENGTH,
} from "./validation.ts";

// The Rust backend runs the same cases
const cases = JSON.parse(
  readFileSync(new URL("./validation-cases.json", import.meta.url), "utf8")
);

test("model ids: shared cases", () => {
  for (const model of cases.models.valid) {
    assert.equal(isValidModelId(model), true, JSON.stringify(model));
  }
  for (const model of cases.models.invalid) {
    assert.equal(isValidModelId(model), false, JSON.stringify(model));
  }
});

test("model ids: length limit", () => {
  assert.equal(isValidModelId("a".repeat(MAX_MODEL_ID_LENGTH)), true);
  assert.equal(isValidModelId("a".repeat(MAX_MODEL_ID_LENGTH + 1)), false);
});

test("base URLs: shared cases", () => {
  for (const url of cases.baseUrls.valid) {
    assert.equal(isValidBaseUrl(url), true, JSON.stringify(url));
  }
  for (const url of cases.baseUrls.invalid) {
    assert.equal(isValidBaseUrl(url), false, JSON.stringify(url));
  }
});

const config = (changes: Partial<LLxprtConfig>): LLxprtConfig => ({
  type: "llxprt",
  provider: "custom",
  apiKey: "key",
  model: "my-model",
  baseUrl: "https://llm.example/v1",
  ...changes,
});

test("a session config is refused before anything is sent", () => {
  assert.deepEqual(configErrors(config({})), []);
  for (const bad of [
    config({ model: "--yolo" }),
    config({ model: "gpt-4o; calc" }),
    config({ baseUrl: "https://llm.example/v1 --yolo" }),
    config({ baseUrl: "file:///etc/passwd" }),
    // Custom has no default endpoint: the key would go to OpenAI
    config({ baseUrl: "" }),
    config({ provider: "nope" as LLxprtConfig["provider"] }),
  ]) {
    assert.equal(configErrors(bad).length, 1, JSON.stringify(bad));
    assert.throws(() => sessionConfig(bad));
  }
});

test("a session config trims the model and allows an empty one", () => {
  assert.equal(
    sessionConfig(config({ model: "  my-model " })).model,
    "my-model"
  );
  assert.equal(sessionConfig(config({ model: "" })).model, "");
});

test("a native provider may use the CLI's built-in endpoint", () => {
  assert.deepEqual(
    configErrors(config({ provider: "openai", baseUrl: "" })),
    []
  );
});
