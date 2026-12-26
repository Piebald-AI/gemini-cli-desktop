---
name: add-llxprt-provider
description: Add a new LLxprt Code provider preset (an OpenAI- or Anthropic-compatible gateway, a first-party API, or a self-hosted proxy) to Gemini CLI Desktop. Use when asked to add, support, or integrate a model provider for the LLxprt backend.
---

# Add an LLxprt provider

A provider is **one file** in `frontend/src/providers/llxprt/`, **one import
plus one array entry** in `index.ts`, and **one row** in `PROVIDERS.md`.
Nothing else in the app names a provider, and the Rust backend does not
know presets at all. If you find yourself editing `SettingsDialog.tsx`,
`useMessageHandler.ts`, `BackendContext.tsx`, `session/mod.rs`,
`session/llxprt.rs` or `package.json`, stop: see "When the definition can't
express it" below.

## 1. Gather the facts

Read the provider's API docs and settle each of these before writing code.
Ask the user for anything you cannot verify.

| Fact | Where it goes |
| --- | --- |
| Stable id: lowercase, hyphens allowed (`api-route`). Never renamed later; saved settings refer to it. | `id`, file name |
| Display name and an optional short qualifier (`Multi-provider`, `Self-hosted proxy`) | `name`, `tagline` |
| `first-party` (the model vendor's own API), `gateway` (routes to many vendors), `self-hosted`, or `custom` | `category` |
| OpenAI-compatible or Anthropic-compatible? This picks the LLxprt CLI provider. | `cliProvider: "openai"` or `"anthropic"` |
| Base URL the SDK should use, e.g. `https://api.example.ai/v1`. Must be `https`, with no query, fragment or credentials. | `baseUrl` |
| A current **chat** model to preselect, if there is a sensible default | `defaultModel` (omit to keep the user's current model) |
| An example model id for the placeholder | `modelPlaceholder` |
| Where users create an API key | `apiKey.url` |
| Does `GET {baseUrl}/models` list models? Which fields? Does it mix in image, audio or embedding models? | `catalog` |

Model ids (default, placeholder, suggestions) must pass
`validation.ts`: they start with a letter or digit and use only
`A-Z a-z 0-9 . _ - : / @ + = , ~ ! [ ]`.

## 2. Write the preset

Create `frontend/src/providers/llxprt/<id>.ts`. Relative imports keep the
`.ts` extension, because `node --test` loads these files directly. Use only
erasable TypeScript (no enums, namespaces or parameter properties).

A typical gateway:

```ts
import { defineProvider } from "./types.ts";

/** One line on what the provider is. */
export default defineProvider({
  id: "example",
  name: "Example",
  tagline: "Multi-provider",
  category: "gateway",
  cliProvider: "openai",
  baseUrl: "https://api.example.ai/v1",
  defaultModel: "vendor/chat-model",
  modelPlaceholder: "vendor/chat-model",
  apiKey: { url: "https://example.ai/api-keys" },
  catalog: {},
});
```

`catalog: {}` enables Fetch Models with `GET {baseUrl}/models`, bearer
auth, and a body that is either `[...]` or `{ data: [...] }`. Every
catalogue already goes through the generic chat filter
(`chatModels.ts`), which drops image, video, audio, speech, embedding,
moderation and rerank models by metadata and by id. Only add catalogue
hooks for real differences (see `types.ts` for each field):

| Need | Field | Example |
| --- | --- | --- |
| A different list URL | `catalog.url` | |
| A fallback or a non-GET request | `catalog.request` | `requesty.ts` |
| A body that isn't `[...]` or `{ data }` | `catalog.entries` | `litellm.ts` |
| Provider metadata that marks non-chat models | `catalog.isChatModel` | `api-route.ts` |
| Reordering or hiding suggestions | `catalog.arrange` | `openrouter.ts` |
| Models that differ per endpoint | `catalog.cachePerEndpoint` | `litellm.ts` |

Other features:

- User-editable endpoint (self-hosted): `editableBaseUrl`,
  `baseUrlPlaceholder`, and `onBaseUrlChange` to clear the model when the
  endpoint changes (`litellm.ts`).
- Key not required: `apiKey: { optional: true }`.
- Extra settings that change the endpoint or CLI provider, such as region
  or API format: `options` + `connection` (+ `endpointLabelKey`, `onSelect`)
  (`minimax.ts`). Labels are i18n keys; add them to every locale in
  `frontend/src/i18n/locales/*/translation.json`.
- Typeahead suggestions: `suggestedModels`.

## 3. Register it

In `frontend/src/providers/llxprt/index.ts`, add the import and the
`LLXPRT_PROVIDERS` entry, **keeping both lists alphabetical by id**, so
concurrent additions rarely touch the same lines (the registry test checks
the array's order). The picker order comes from `category`
and `name`, not from this list.

## 4. Document it

Add a row to the matching table in `PROVIDERS.md` (First-party APIs,
Gateways, or Self-hosted and custom). The registry test fails unless the
row contains the provider's `name`, its `apiKey.url`, and its `baseUrl`.

## 5. Test it

Generic tests already cover the new preset, with no new file or npm script
needed:

- `registry.test.ts`: native CLI provider, HTTPS endpoint, selection
  defaults, default and suggested models are valid chat model ids, ignores
  a stale saved URL, listed in PROVIDERS.md.
- `tests/providers.test.cjs`: selects it in the real settings dialog,
  starts a session and checks the request, and runs Fetch Models.

If you added catalogue hooks or other custom logic, test them in
`frontend/src/providers/llxprt/<id>.test.ts` (pure functions; see
`api-route.test.ts`). For UI-level behaviour, use
`tests/support/uiHarness.cjs` (see `minimax.test.cjs`). Any `*.test.ts` or
`*.test.cjs` file under `src/` is picked up automatically.

Run from `frontend/`:

```sh
pnpm test
pnpm lint
pnpm format:check
```

## When the definition can't express it

Don't branch on the provider id in UI or backend code. Add a general,
optional field to `LLxprtProviderDefinition` in `types.ts`, implement it
once where it's consumed (`index.ts`, `catalog.ts`, or the generic LLxprt
section of `SettingsDialog.tsx`), and use it from the preset.

Rust changes are only needed if the provider requires an LLxprt CLI
provider that isn't supported yet (today: anthropic, gemini, groq, openai,
qwen, together, xai). In that case add it to both `LLXPRT_CLI_PROVIDERS` in
`types.ts` and `CLI_PROVIDERS` in `crates/backend/src/session/llxprt.rs`,
with its API-key variable; a Rust test checks the two lists match. Run
`cargo nextest run -p backend llxprt`.

Never loosen `validation.ts` or the Rust validators to fit one provider's
ids or URLs without explicit sign-off: they are what keeps the CLI command
line safe. If you must change them, update `validation-cases.json` so both
sides test the change.

## Commit

One commit, e.g. `feat: add Example as an LLxprt provider`.
