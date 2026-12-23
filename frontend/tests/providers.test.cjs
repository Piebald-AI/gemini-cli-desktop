/**
 * Drives the real settings dialog and session start for every registered
 * LLxprt preset, so a new provider gets UI coverage without a new test.
 */
const assert = require("node:assert/strict");
const test = require("node:test");
const { harness } = require("./support/uiHarness.cjs");

const { load } = harness();
const { LLXPRT_PROVIDERS, resolveConnection } = load("providers/llxprt");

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
