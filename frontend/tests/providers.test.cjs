/**
 * Drives the real settings dialog and session start for every registered
 * LLxprt preset, so a new provider gets UI coverage without a new test.
 */
const assert = require("node:assert/strict");
const test = require("node:test");
const { harness } = require("./support/uiHarness.cjs");

const { load } = harness();
const { LLXPRT_PROVIDERS, resolveConnection } = load("providers/llxprt");

test("an unsafe or incomplete configuration never reaches the backend", async () => {
  for (const changes of [
    { model: "--yolo" },
    { model: "gpt-4o; calc" },
    { baseUrl: "https://llm.example/v1 && calc" },
    { baseUrl: "" },
  ]) {
    const app = harness();
    app.selectProvider("custom");
    app.update({ model: "my-model", baseUrl: "https://llm.example/v1" });
    app.update(changes);
    const requests = await app.send();
    assert.deepEqual(requests, [], JSON.stringify(changes));
    assert.match(app.messages.at(-1).parts[0].text, /Error/);
  }
});

test("a rejected message ends the generation state; a sent one keeps it", async () => {
  for (const activeConversation of [null, "existing"]) {
    const app = harness();
    app.selectProvider("custom");
    app.update({ model: "--yolo", baseUrl: "https://llm.example/v1" });
    await app.send("Hi", { activeConversation });
    assert.equal(app.conversation.isStreaming, false);
    assert.match(app.messages.at(-1).parts[0].text, /Error/);

    app.update({ model: "my-model" });
    await app.send("Hi", { activeConversation });
    assert.equal(app.conversation.isStreaming, true);

    // The turn is running even if the status refresh after it fails
    app.conversation.isStreaming = false;
    await app.send("Hi", {
      activeConversation,
      fetchProcessStatuses: async () => {
        throw new Error("status refresh failed");
      },
    });
    assert.equal(app.conversation.isStreaming, true);
  }
});

test("a rejected message leaves a turn that is already running alone", async () => {
  const app = harness();
  app.selectProvider("custom");
  app.update({ model: "--yolo", baseUrl: "https://llm.example/v1" });
  app.conversation.isStreaming = true;
  await app.send("Hi", { activeConversation: "existing" });
  assert.match(app.messages.at(-1).parts[0].text, /Error/);
  assert.equal(app.conversation.isStreaming, true);
});

test("a disabled model never changes the generation state", async () => {
  for (const [activeConversation, running] of [
    [null, false],
    ["existing", false],
    ["existing", true],
  ]) {
    const app = harness({
      saved: {
        selectedBackend: "llxprt",
        configs: {
          llxprt: { provider: "openai", model: "gemini-2.5-flash-lite" },
        },
      },
    });
    app.conversation.isStreaming = running;
    const requests = await app.send("Hi", { activeConversation });
    assert.deepEqual(requests, []);
    assert.match(app.messages.at(-1).parts[0].text, /isn't usable/);
    assert.equal(app.conversation.isStreaming, running);
  }
});

test("settings explain an invalid model or base URL inline", () => {
  const app = harness();
  app.selectProvider("custom");
  app.update({ model: "--yolo", baseUrl: "file:///etc/passwd" });
  const errors = [];
  const collect = (tree) => {
    if (!tree || typeof tree !== "object") return;
    if (Array.isArray(tree)) return tree.forEach(collect);
    if (tree.type === "p" && /text-red/.test(tree.props.className)) {
      errors.push(tree.props.children);
    }
    collect(tree.props?.children);
  };
  collect(app.settings());
  assert.equal(errors.length, 2);
});

test("Fetch Models hides non-chat models and ids the CLI cannot launch", async () => {
  const app = harness({
    catalog: [
      { id: "vendor/chat-model" },
      { id: "gpt-image-1" },
      { id: "text-embedding-3-small" },
      { id: "vendor/voice", architecture: { output_modalities: ["audio"] } },
      { id: "--yolo" },
      { id: "evil; calc" },
    ],
  });
  app.selectProvider("openrouter");
  app.update({ apiKey: "test-key" });
  const items = await app.fetchModels();
  assert.deepEqual(
    items.map((item) => item.props.value),
    ["vendor/chat-model"]
  );
});

for (const [id, model] of [
  ["openrouter", "anthropic/claude-sonnet-4.5"],
  ["requesty", "openai/gpt-4o-mini"],
]) {
  test(`${id}: selecting it replaces the previous provider's model`, async () => {
    const app = harness();
    const previous = app.refresh().state.configs.llxprt.model;
    assert.ok(previous);
    assert.notEqual(previous, model);
    app.selectProvider(id);
    assert.equal(app.refresh().state.configs.llxprt.model, model);
    const [request] = await app.send();
    assert.equal(request.body.model, model);
    assert.equal(request.body.llxprtConfig.model, model);
  });
}

for (const provider of LLXPRT_PROVIDERS) {
  test(`${provider.id}: selecting it in settings starts LLxprt with its connection`, async () => {
    const app = harness();
    app.update({ model: "previous-model", apiKey: "previous-key" });
    app.selectProvider(provider.id);
    const config = app.refresh().state.configs.llxprt;
    assert.equal(config.provider, provider.id);
    assert.equal(config.apiKey, "", "the previous key is cleared");

    if (provider.editableBaseUrl && !provider.baseUrl) {
      app.update({ baseUrl: "https://llm.example/v1" });
    }
    if (!app.refresh().state.configs.llxprt.model) {
      app.update({ model: "some-model" });
    }
    const expected = resolveConnection(app.refresh().state.configs.llxprt);
    const [request] = await app.send();
    const sent = request.body.llxprtConfig;
    assert.equal(sent.provider, expected.cliProvider);
    assert.equal(sent.base_url, expected.baseUrl);
    assert.equal(sent.model, app.refresh().state.configs.llxprt.model);
  });

  if (provider.catalog) {
    test(`${provider.id}: Fetch Models offers the catalogue's chat models`, async () => {
      const app = harness({
        catalog: [
          { id: "vendor/chat-model" },
          { id: "vendor/chat-model" },
          { id: 42 },
        ],
      });
      app.selectProvider(provider.id);
      app.update({ apiKey: "test-key" });
      const items = await app.fetchModels();
      // Picker items are keyed by display name, which defaults to the id
      assert.deepEqual(
        items.map((item) => item.props.value),
        ["vendor/chat-model"]
      );
      assert.ok(app.fetches.length > 0);
      for (const { headers } of app.fetches) {
        assert.equal(headers.Authorization, "Bearer test-key");
      }
    });
  }
}
