import assert from "node:assert/strict";
import test from "node:test";

import apiRoute from "./api-route.ts";
import { catalogModels } from "./catalog.ts";

const offered = (entries: unknown[]) =>
  catalogModels(apiRoute, { data: entries }).map((model) => model.id);

test("API Route accepts optional string metadata and missing or undefined fields", () => {
  for (const metadata of [
    {},
    { name: undefined, description: undefined },
    { name: "GPT 6.1 Sol", description: "Chat model" },
    { name: "", description: "" },
  ]) {
    const [model] = catalogModels(apiRoute, {
      data: [{ id: "gpt-6.1-sol", ...metadata }],
    });
    assert.equal(model.id, "gpt-6.1-sol");
    assert.equal(typeof model.name, "string");
    assert.doesNotThrow(() => model.description.slice(0, 100));
  }
});

test("API Route rejects malformed optional metadata before rendering", () => {
  for (const field of ["name", "description"]) {
    for (const value of [42, {}, [], null, true]) {
      assert.deepEqual(offered([{ id: "gpt-6.1-sol", [field]: value }]), []);
    }
  }
});

test("API Route keeps invalid IDs and generated media out of the chat selector", () => {
  assert.deepEqual(
    offered([
      null,
      {},
      { id: 42 },
      { id: " " },
      { id: "gpt-image-1" },
      { id: "veo-3", supported_endpoint_types: ["video-generation"] },
      {
        id: "media-model",
        supported_endpoint_types: ["openai", "image-generation"],
      },
      { id: "gpt-6.1-sol", supported_endpoint_types: ["openai"] },
    ]),
    ["gpt-6.1-sol"]
  );
});
