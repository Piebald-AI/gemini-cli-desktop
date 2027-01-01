const assert = require("node:assert/strict");
const test = require("node:test");
const { harness } = require("./support/uiHarness.cjs");

function qwen(options) {
  const app = harness(options);
  app.refresh().switchBackend("qwen");
  const configure = (changes) => {
    app.refresh().updateConfig("qwen", changes);
    app.settings();
  };
  configure({
    apiKey: "fixture",
    baseUrl: "https://example.org/team/v1/",
    model: "manual",
  });
  const picker = () =>
    app.find(app.settings(), (node) => node.type === "select");
  return { ...app, configure, picker };
}

test("Qwen offers chat IDs without changing the typed model until selection", async () => {
  const app = qwen({
    catalog: [
      { id: "vendor/chat" },
      { id: "vendor/chat" },
      { id: "text-embedding-3-small" },
    ],
  });
  assert.equal(app.fetches.length, 0);
  await app.fetchModels();
  assert.deepEqual(app.fetches, [
    {
      url: "https://example.org/team/v1/models",
      headers: { Authorization: "Bearer fixture" },
    },
  ]);
  assert.equal(app.refresh().state.configs.qwen.model, "manual");
  const picker = app.picker();
  assert.deepEqual(
    picker.props.children[1].map((item) => item.props.value),
    ["vendor/chat"]
  );
  picker.props.onChange({ target: { value: "vendor/chat" } });
  assert.equal(app.refresh().state.configs.qwen.model, "vendor/chat");
  const [request] = await app.send();
  assert.equal(request.body.backendConfig.model, "vendor/chat");
  assert.equal(
    request.body.backendConfig.base_url,
    "https://example.org/team/v1/"
  );
});

test("switching endpoints while Qwen loads discards the old answer", async () => {
  let resolve;
  const app = qwen({
    respond: () =>
      new Promise((done) => {
        resolve = done;
      }),
  });
  await app.fetchModels();
  app.configure({ baseUrl: "https://other.example/v1" });
  resolve({ ok: true, json: async () => ({ data: [{ id: "stale" }] }) });
  await app.flushTimers();
  assert.equal(app.picker(), undefined);
  assert.equal(app.refresh().state.configs.qwen.model, "manual");
});

test("Qwen OAuth never offers a catalogue request", () => {
  const app = qwen();
  app.configure({ useOAuth: true });
  assert.equal(
    app.find(
      app.settings(),
      (node) =>
        node.type === "Button" &&
        node.props.children?.includes?.("Fetch Models")
    ),
    undefined
  );
  assert.equal(app.fetches.length, 0);
});

test("Qwen never reuses another key's list and keeps manual entry on failure", async () => {
  const errors = [];
  const app = qwen({
    onError: (message) => errors.push(message),
    respond: async (_url, init) =>
      init.headers.Authorization === "Bearer fixture"
        ? { ok: true, json: async () => [{ id: "first" }] }
        : { ok: false, status: 401 },
  });
  await app.fetchModels();
  assert.ok(app.picker());
  app.configure({ apiKey: "test-2" });
  await app.fetchModels();
  assert.equal(app.fetches.length, 2);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /Invalid API key/);
  assert.equal(app.picker(), undefined);
  const input = app.find(
    app.settings(),
    (n) => n.type === "Input" && n.props.value === "manual"
  );
  input.props.onChange({ target: { value: "unlisted" } });
  assert.equal(app.refresh().state.configs.qwen.model, "unlisted");
});

test("Qwen rejects an invalid API root before requesting the catalogue", async () => {
  const errors = [];
  const app = qwen({ onError: (message) => errors.push(message) });
  app.configure({ baseUrl: "not a URL" });

  await app.fetchModels();
  assert.equal(errors.length, 1);
  assert.match(errors[0], /base URL/);
  assert.equal(app.fetches.length, 0);
});
