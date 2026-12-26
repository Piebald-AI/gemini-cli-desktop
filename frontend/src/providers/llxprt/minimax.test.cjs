const assert = require("node:assert/strict");
const test = require("node:test");
const { harness } = require("../../../tests/support/uiHarness.cjs");

test("fresh MiniMax selection offers Flash first, M4 and M3; all regions/protocols reach serialized requests", async () => {
  for (const web of [true, false]) {
    for (const region of ["global", "cn"]) {
      for (const apiFormat of ["openai", "anthropic"]) {
        const app = harness({ web });
        app.selectProvider("minimax");
        app.update({ region, apiFormat });
        const list = app.find(
          app.settings(),
          (node) => node.type === "datalist"
        );
        assert.deepEqual(
          list.props.children.map((node) => node.props.value),
          ["MiniMax-M3.1-Flash", "MiniMax-M4", "MiniMax-M3"]
        );
        const [request, message] = await app.send();
        const config = request.body.llxprtConfig;
        assert.equal(request.body.model, "MiniMax-M3.1-Flash");
        assert.equal(config.model, "MiniMax-M3.1-Flash");
        assert.equal(
          config.provider,
          apiFormat === "anthropic" ? "anthropic" : "openai"
        );
        assert.equal(
          config.base_url,
          `https://${region === "global" ? "api.minimax.io" : "api.minimaxi.com"}/${apiFormat === "openai" ? "v1" : "anthropic"}`
        );
        if (web) {
          assert.equal(request.baseURL, "/api");
          assert.equal(request.url, "/start-session");
          assert.equal(request.method, "post");
        } else assert.equal(request.command, "start_session");
        assert.equal(message.body.message, "Hello @image.png");
        for (const unsupported of [
          "thinking",
          "reasoning_effort",
          "output_config",
          "service_tier",
          "reasoning_split",
        ])
          assert.equal(Object.hasOwn(config, unsupported), false);
      }
    }
  }
});

test("saved M4, M3, legacy and custom IDs survive loading, settings and request serialization", async () => {
  for (const model of [
    "MiniMax-M4",
    "MiniMax-M3",
    "MiniMax-M2.7",
    "custom-minimax-model",
  ]) {
    const app = harness({
      saved: {
        selectedBackend: "llxprt",
        configs: {
          llxprt: {
            provider: "minimax",
            model,
            region: "cn",
            apiFormat: "anthropic",
          },
        },
      },
    });
    assert.ok(
      app.find(
        app.settings(),
        (node) => node.type === "Input" && node.props.value === model
      )
    );
    const [request] = await app.send();
    assert.equal(request.body.llxprtConfig.model, model);
    assert.equal(request.body.model, model);
    assert.equal(
      JSON.parse(app.storage.get("backend-state")).configs.llxprt.model,
      model
    );
  }
  const app = harness();
  app.selectProvider("minimax");
  const input = app.find(
    app.settings(),
    (node) => node.type === "Input" && node.props.list === "minimax-models"
  );
  input.props.onChange({ target: { value: "manually-entered-legacy" } });
  assert.equal(
    (await app.send())[0].body.llxprtConfig.model,
    "manually-entered-legacy"
  );
});

test("OpenRouter picker filters ordinary MiniMax text suggestions and sends the verified Flash route", async () => {
  const models = [
    { id: "other/model", name: "Other" },
    { id: "minimax/minimax-m2.7", name: "Legacy" },
    { id: "minimax/minimax-m3", name: "M3", context_length: 1048576 },
    {
      id: "minimax/minimax-m3.1-flash:free",
      name: "Flash",
      context_length: 1000000,
    },
    { id: "minimax/minimax-m3.1-flash", name: "Unverified suffix" },
    { id: "minimax/minimax-01", name: "Old text" },
    { id: "minimax/speech-02-hd", name: "Speech" },
    { id: "minimax/video-01", name: "Video" },
  ];
  const app = harness({ catalog: models });
  const { arrangeOpenRouterModels } = app.load(
    "providers/llxprt/openrouter.ts"
  );
  assert.deepEqual(arrangeOpenRouterModels(models), [
    models[3],
    models[2],
    models[0],
    models[6],
    models[7],
  ]);
  app.selectProvider("openrouter");
  app.update({ apiKey: "offline-test-key" });
  const fetchButton = app.find(
    app.settings(),
    (node) =>
      node.type === "Button" &&
      Array.isArray(node.props.children) &&
      node.props.children.includes("Fetch Models")
  );
  fetchButton.props.onClick();
  await app.flushTimers();
  const combo = app.find(
    app.settings(),
    (node) => node.props?.role === "combobox"
  );
  assert.ok(combo);
  combo.props.onClick();
  const tree = app.settings();
  assert.equal(
    app.find(
      tree,
      (node) => node.type === "CommandItem" && node.props.value === "Legacy"
    ),
    undefined
  );
  const flash = app.find(
    tree,
    (node) => node.type === "CommandItem" && node.props.value === "Flash"
  );
  assert.ok(flash);
  flash.props.onSelect();
  assert.equal(
    (await app.send())[0].body.llxprtConfig.model,
    "minimax/minimax-m3.1-flash:free"
  );
  app.update({ model: "minimax/minimax-m2.7" });
  assert.equal(
    (await app.send())[2].body.llxprtConfig.model,
    "minimax/minimax-m2.7"
  );
});

test("other providers retain their model and custom endpoint requests are unchanged", async () => {
  const app = harness();
  app.update({ model: "explicit-other-model" });
  app.selectProvider("openai");
  assert.equal(
    app.refresh().state.configs.llxprt.model,
    "explicit-other-model"
  );
  app.selectProvider("anthropic");
  assert.equal(
    app.refresh().state.configs.llxprt.model,
    "explicit-other-model"
  );
  app.selectProvider("custom");
  app.update({ model: "my-model", baseUrl: "https://example.invalid/v1" });
  const [request] = await app.send();
  assert.equal(request.body.llxprtConfig.provider, "openai");
  assert.equal(request.body.llxprtConfig.model, "my-model");
  assert.equal(
    request.body.llxprtConfig.base_url,
    "https://example.invalid/v1"
  );
});
