import assert from "node:assert/strict";
import test from "node:test";

import { catalogModels } from "./catalog.ts";
import litellm, {
  fetchLiteLLMCatalogue,
  liteLLMCatalogueUrl,
  liteLLMChatModels,
  liteLLMProxyRoot,
} from "./litellm.ts";

test("LiteLLM proxy root drops /v1 and trailing slashes", () => {
  assert.equal(
    liteLLMProxyRoot(" http://localhost:4000/v1/ "),
    "http://localhost:4000"
  );
  assert.equal(
    liteLLMProxyRoot("https://llm.corp/litellm"),
    "https://llm.corp/litellm"
  );
});

test("LiteLLM proxy root strips /v1 from the parsed path only", () => {
  for (const [input, root] of [
    ["http://10.0.0.5:4000/v1?team=a#x", "http://10.0.0.5:4000"],
    ["https://llm.corp/litellm/v1/", "https://llm.corp/litellm"],
    ["http://v1.corp/v1", "http://v1.corp"],
    ["http://u:p@llm.corp/v1", "http://u:p@llm.corp"],
    ["//llm.corp/v1", "//llm.corp"],
    ["localhost:4000/v1", "localhost:4000"],
  ]) {
    assert.equal(liteLLMProxyRoot(input), root, input);
  }
});

test("LiteLLM catalogue URL is the proxy root's /model/info", () => {
  assert.equal(
    liteLLMCatalogueUrl("http://10.0.0.5:4000/v1?team=a"),
    "http://10.0.0.5:4000/model/info"
  );
});

test("LiteLLM keeps chat aliases once and drops other modes", () => {
  const models = liteLLMChatModels({
    data: [
      { model_name: "gpt-4.1-mini", model_info: { mode: "chat" } },
      { model_name: "gpt-4.1-mini", model_info: { mode: "chat" } },
      { model_name: "emb-small", model_info: { mode: "embedding" } },
      { model_name: "dall-e", model_info: { mode: "image_generation" } },
      { model_name: "claude" },
      { model_name: " " },
    ],
  });
  assert.deepEqual(models, [
    { id: "claude" },
    { id: "gpt-4.1-mini", mode: "chat" },
  ]);
  assert.deepEqual(liteLLMChatModels({ data: [{ id: "b" }, { id: "a" }] }), [
    { id: "a" },
    { id: "b" },
  ]);
  assert.deepEqual(liteLLMChatModels(null), []);
});

test("LiteLLM aliases classified as chat are offered whatever their name", () => {
  const offered = catalogModels(litellm, {
    data: [
      { model_name: "audio-support", model_info: { mode: "chat" } },
      { model_name: "audio-unclassified" },
      { model_name: "support", model_info: { mode: "audio_speech" } },
    ],
  });
  assert.deepEqual(
    offered.map((model) => model.id),
    ["audio-support"]
  );
});

function fakeFetch(statuses: Record<string, number>) {
  const calls: { url: string; headers: unknown }[] = [];
  const impl = (async (url: string, init?: Parameters<typeof fetch>[1]) => {
    calls.push({ url, headers: init?.headers });
    return new Response("{}", {
      status: statuses[new URL(url).pathname] ?? 404,
    });
  }) as typeof fetch;
  return { impl, calls };
}

test("LiteLLM catalogue reads /model/info with the key", async () => {
  const { impl, calls } = fakeFetch({ "/model/info": 200 });
  const response = await fetchLiteLLMCatalogue(
    "http://localhost:4000/v1",
    "sk-proxy",
    new AbortController().signal,
    impl
  );
  assert.equal(response.status, 200);
  assert.deepEqual(calls, [
    {
      url: "http://localhost:4000/model/info",
      headers: { Authorization: "Bearer sk-proxy" },
    },
  ]);
});

test("LiteLLM catalogue falls back to /v1/models, without a key header when none is set", async () => {
  for (const status of [401, 403, 404]) {
    const { impl, calls } = fakeFetch({
      "/model/info": status,
      "/v1/models": 200,
    });
    const response = await fetchLiteLLMCatalogue(
      "http://localhost:4000",
      "",
      new AbortController().signal,
      impl
    );
    assert.equal(response.status, 200);
    assert.deepEqual(
      calls.map((call) => call.url),
      ["http://localhost:4000/model/info", "http://localhost:4000/v1/models"]
    );
    assert.deepEqual(calls[0].headers, {});
  }
});
