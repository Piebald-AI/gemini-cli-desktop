/**
 * Shared harness for UI-level tests of the LLxprt settings flow.
 *
 * Executes the real TS/TSX settings, persistence, hook and transport modules.
 * UI primitives and hook scheduling are mocked; Axios serializes the HTTP
 * body, so tests assert on exactly what reaches the backend.
 *
 * Options:
 * - `saved`: backend state preloaded into localStorage
 * - `web`: run as the web build (Axios) instead of the desktop build (Tauri)
 * - `catalog`: entries every `fetch` answers with as `{ data: catalog }`
 * - `respond(url, init)`: custom fetch answer; overrides `catalog`
 *
 * Every `fetch` call is recorded in `fetches` as `{ url, headers }`, every
 * toast in `toasts`, and messages the send hook adds (such as errors) in
 * `messages`.
 */
const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const axios = require("axios");

const SRC = path.resolve(__dirname, "../../src");

/** Resolve an import the way Vite does: `.ts`, `.tsx`, then `index.ts`. */
function resolveSource(relative) {
  const base = path.resolve(SRC, relative);
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, "index.ts"),
  ]) {
    if (/\.tsx?$/.test(candidate) && existsSync(candidate)) return candidate;
  }
  throw new Error(`uiHarness: cannot resolve ${relative}`);
}

function harness({ saved, web = true, catalog = [], respond, onError } = {}) {
  const requests = [];
  const fetches = [];
  const toasts = [];
  /** Messages the hook appends after the user's own, e.g. errors. */
  const conversation = { messages: [] };
  const storage = new Map(
    saved ? [["backend-state", JSON.stringify(saved)]] : []
  );
  let active;
  const component = (render) => {
    const slots = [];
    const effects = [];
    return () => {
      active = { slots, effects, cursor: 0 };
      const result = render();
      effects.splice(0).forEach((effect) => effect());
      return result;
    };
  };
  const react = {
    useState(initial) {
      const owner = active;
      const index = owner.cursor++;
      if (!(index in owner.slots))
        owner.slots[index] =
          typeof initial === "function" ? initial() : initial;
      return [
        owner.slots[index],
        (value) => {
          owner.slots[index] =
            typeof value === "function" ? value(owner.slots[index]) : value;
        },
      ];
    },
    useReducer(reducer, initial, initialize) {
      const [value, setValue] = react.useState(() =>
        initialize ? initialize(initial) : initial
      );
      return [value, (action) => setValue((state) => reducer(state, action))];
    },
    useRef(value) {
      return react.useState({ current: value })[0];
    },
    useCallback(fn) {
      return fn;
    },
    useMemo(fn) {
      return fn();
    },
    useEffect(fn, deps) {
      const index = active.cursor++;
      if (
        !active.slots[index] ||
        deps.some((dep, i) => dep !== active.slots[index][i])
      ) {
        active.slots[index] = deps;
        active.effects.push(fn);
      }
    },
    createContext() {
      return { Provider: "ContextProvider" };
    },
  };
  const jsx = (type, props) => ({ type, props });
  const primitives = new Proxy({}, { get: (_, name) => name });
  let backend;
  let selectedModel;
  const update = (changes) => backend.updateConfig("llxprt", changes);
  const transport = axios.create({
    adapter: async (config) => {
      requests.push({
        url: config.url,
        baseURL: config.baseURL,
        method: config.method,
        body: JSON.parse(config.data),
      });
      return { data: {}, status: 200, statusText: "OK", headers: {}, config };
    },
  });
  const context = {
    useBackend: () => backend,
    useBackendConfig: (name) => ({
      config: backend.state.configs[name],
      updateConfig: (changes) => backend.updateConfig(name, changes),
    }),
  };
  const stubs = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-i18next": {
      useTranslation: () => ({
        t: (key) => key,
        i18n: { language: "en", changeLanguage() {} },
      }),
    },
    "@/i18n": { supportedLanguages: ["en"], languageNames: { en: "English" } },
    axios: {
      ...axios,
      create: (options) =>
        axios.create({ ...options, adapter: transport.defaults.adapter }),
    },
    "@tauri-apps/api/core": {
      invoke: async (command, args) => {
        requests.push({ command, body: JSON.parse(JSON.stringify(args)) });
      },
    },
    sonner: {
      toast: {
        error: onError ?? ((error) => {
          throw new Error(error);
        }),
        success: (message) => toasts.push({ type: "success", message }),
        warning: (message) => toasts.push({ type: "warning", message }),
      },
    },
    "@/contexts/BackendContext": context,
    "../contexts/BackendContext": context,
    "@/lib/utils": {
      cn: (...values) =>
        values.filter((value) => typeof value === "string").join(" "),
    },
    "lucide-react": primitives,
    "@/components/ui/button": primitives,
    "@/components/ui/input": primitives,
    "@/components/ui/dialog": primitives,
    "@/components/ui/select": primitives,
    "@/components/ui/checkbox": primitives,
    "@/components/ui/tooltip": primitives,
    "@/components/ui/command": primitives,
  };
  const timers = [];
  const cache = new Map();
  const fakeFetch = async (url, init = {}) => {
    fetches.push({ url: String(url), headers: { ...init.headers } });
    if (respond) return respond(String(url), init);
    return { ok: true, status: 200, json: async () => ({ data: catalog }) };
  };
  function load(relative) {
    const filename = resolveSource(relative);
    if (cache.has(filename)) return cache.get(filename).exports;
    const module = { exports: {} };
    cache.set(filename, module);
    const source = ts.transpileModule(readFileSync(filename, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    }).outputText;
    const localRequire = (name) => {
      if (Object.hasOwn(stubs, name)) return stubs[name];
      const target = name.startsWith("@/")
        ? name.slice(2)
        : path.relative(SRC, path.resolve(path.dirname(filename), name));
      return load(target);
    };
    new Function(
      "require",
      "module",
      "exports",
      "__WEB__",
      "localStorage",
      "setTimeout",
      "clearTimeout",
      "fetch",
      "document",
      "console",
      source
    )(
      localRequire,
      module,
      module.exports,
      web,
      {
        getItem: (key) => storage.get(key) ?? null,
        setItem: (key, value) => storage.set(key, value),
      },
      (fn, delay) => {
        if (delay < 1000) timers.push(fn);
        return timers.length;
      },
      () => {},
      fakeFetch,
      { addEventListener() {}, removeEventListener() {} },
      { ...console, log() {} }
    );
    return module.exports;
  }
  const { BackendProvider } = load("contexts/BackendContext.tsx");
  const renderBackend = component(
    () => BackendProvider({ children: null }).props.value
  );
  const refresh = () => {
    backend = renderBackend();
    return backend;
  };
  refresh();
  backend.switchBackend("llxprt");
  refresh();
  selectedModel = backend.currentModel;
  const { SettingsDialog } = load("components/common/SettingsDialog.tsx");
  const renderSettings = component(() =>
    SettingsDialog({
      open: true,
      onOpenChange() {},
      onModelChange: (model) => {
        selectedModel = model;
      },
    })
  );
  const settings = () => {
    refresh();
    return renderSettings();
  };
  const find = (tree, predicate) => {
    if (!tree || typeof tree !== "object") return undefined;
    if (Array.isArray(tree))
      return tree.map((child) => find(child, predicate)).find(Boolean);
    if (predicate(tree)) return tree;
    return find(tree.props?.children, predicate);
  };
  const selectProvider = (name) => {
    const select = find(
      settings(),
      (node) =>
        node.type === "Select" &&
        node.props.value === backend.state.configs.llxprt.provider
    );
    assert.ok(select, "provider selector is rendered");
    select.props.onValueChange(name);
    refresh();
  };
  const send = async (
    message = "Hello @image.png",
    { activeConversation = null, fetchProcessStatuses = async () => {} } = {}
  ) => {
    refresh();
    const { useMessageHandler } = load("hooks/useMessageHandler.ts");
    const renderHook = component(() =>
      useMessageHandler({
        activeConversation,
        conversations: [],
        selectedModel,
        isCliInstalled: true,
        updateConversation(_id, fn) {
          fn(conversation);
        },
        createNewConversation(_id, _title, _messages, isStreaming) {
          conversation.isStreaming = isStreaming;
        },
        setActiveConversation() {},
        setupEventListenerForConversation: async () => () => {},
        fetchProcessStatuses,
      })
    );
    renderHook().setInput(message);
    await renderHook().handleSendMessage({ preventDefault() {} });
    return requests;
  };
  /** Runs pending short timers, then lets the async work they start settle. */
  const flushTimers = async () => {
    for (const fn of timers.splice(0)) await fn();
    // Fetches are fakes, so one macrotask drains every pending microtask
    await new Promise((resolve) => setImmediate(resolve));
  };
  /** Clicks Fetch Models and returns the models the picker then offers. */
  const fetchModels = async () => {
    const button = find(
      settings(),
      (node) =>
        node.type === "Button" &&
        Array.isArray(node.props.children) &&
        node.props.children.includes("Fetch Models")
    );
    assert.ok(button, "Fetch Models button is rendered");
    button.props.onClick();
    await flushTimers();
    const combo = find(settings(), (node) => node.props?.role === "combobox");
    if (!combo) return [];
    combo.props.onClick();
    const items = [];
    const collect = (tree) => {
      if (!tree || typeof tree !== "object") return;
      if (Array.isArray(tree)) return tree.forEach(collect);
      if (tree.type === "CommandItem") items.push(tree);
      collect(tree.props?.children);
    };
    collect(settings());
    combo.props.onClick();
    return items;
  };
  return {
    load,
    settings,
    find,
    selectProvider,
    update,
    refresh,
    send,
    fetchModels,
    requests,
    fetches,
    toasts,
    conversation,
    messages: conversation.messages,
    storage,
    flushTimers,
  };
}

module.exports = { harness };
