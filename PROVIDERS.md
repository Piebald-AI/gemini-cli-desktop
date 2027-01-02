# Providers

Gemini CLI Desktop drives three agent CLIs over the Agent Communication
Protocol. Each CLI reaches models through its own set of providers.

| Backend | CLI | Providers |
| --- | --- | --- |
| Gemini CLI | [google-gemini/gemini-cli](https://github.com/google-gemini/gemini-cli) | [Google Gemini](#gemini-cli) |
| Qwen Code | [QwenLM/qwen-code](https://github.com/QwenLM/qwen-code) | [Qwen OAuth or any OpenAI-compatible API](#qwen-code) |
| LLxprt Code | [vybestack/llxprt-code](https://github.com/vybestack/llxprt-code) | [Many — see below](#llxprt-code) |

## Gemini CLI

| Auth method | Notes |
| --- | --- |
| Google login (`oauth-personal`) | Sign in with a Google account; no key needed. |
| [Gemini API key](https://aistudio.google.com/apikey) (`gemini-api-key`) | Key from Google AI Studio. |
| [Vertex AI](https://cloud.google.com/vertex-ai) (`vertex-ai`) | Requires a Google Cloud project and location. |
| [Cloud Shell](https://cloud.google.com/shell) (`cloud-shell`) | Uses the Cloud Shell's ambient credentials. |

## Qwen Code

| Auth method | Notes |
| --- | --- |
| [Qwen OAuth](https://github.com/QwenLM/qwen-code#authorization) | Sign in through the CLI; no key needed. |
| OpenAI-compatible API key | Any endpoint; the default is [OpenRouter](https://openrouter.ai) with `qwen/qwen3-coder:free`. |

In Qwen Code settings, turn off OAuth and enter the API key and base URL
for your endpoint. **Fetch Models** reads `/models` under that URL and
offers chat models. Picking one fills the model field. If the endpoint
does not list models or blocks browser requests, enter the model ID
manually. Fetching the list does not start a chat.

## LLxprt Code

Every LLxprt provider below is a preset for one of the providers the LLxprt
CLI implements natively (`--provider openai`, `anthropic`, `gemini`, `qwen`,
`groq`, `together`, `xai`). Gateways are OpenAI- or Anthropic-compatible
endpoints: the app passes the preset's base URL with `--baseurl`.

**Fetch Models** loads a provider's catalogue and only offers chat models:
image, video, audio, speech, embedding, moderation and rerank models are
hidden. A model id can always be typed by hand.

### First-party APIs

| Provider | CLI provider | Base URL | Example model | API key |
| --- | --- | --- | --- | --- |
| [Anthropic](https://www.anthropic.com) | `anthropic` | built in | `claude-sonnet-5-5` | [console.anthropic.com](https://console.anthropic.com/settings/keys) |
| [OpenAI](https://openai.com) | `openai` | built in | `gpt-4o` | [platform.openai.com](https://platform.openai.com/api-keys) |
| [Google Gemini](https://ai.google.dev) | `gemini` | built in | `gemini-3.1-pro-preview` | [aistudio.google.com](https://aistudio.google.com/apikey) |
| [Qwen/Alibaba Cloud](https://www.alibabacloud.com/en/product/modelstudio) | `qwen` | built in | `qwen-max` | [DashScope console](https://dashscope.console.aliyun.com/apiKey) |
| [Groq](https://groq.com) | `groq` | built in | `llama-3.3-70b-versatile` | [console.groq.com](https://console.groq.com/keys) |
| [Together AI](https://www.together.ai) | `together` | built in | `meta-llama/Llama-3-70b-chat-hf` | [api.together.xyz](https://api.together.xyz/settings/api-keys) |
| [xAI](https://x.ai) | `xai` | built in | `grok-beta` | [console.x.ai](https://console.x.ai/) |
| [MiniMax](https://www.minimax.io) | `openai` or `anthropic` | `https://api.minimax.io/v1`, `https://api.minimax.io/anthropic` (global); `https://api.minimaxi.com/v1`, `https://api.minimaxi.com/anthropic` ([China](https://www.minimaxi.com)) | `MiniMax-M3.1-Flash` | [minimax.io](https://www.minimax.io) |

MiniMax has a region (global or China) and an API format (OpenAI or
Anthropic); together they pick one of four endpoints. The model field
suggests `MiniMax-M3.1-Flash`, `MiniMax-M4` and `MiniMax-M3`.

### Gateways

| Provider | Base URL | Default model | API key | Notes |
| --- | --- | --- | --- | --- |
| [OpenRouter](https://openrouter.ai) | `https://openrouter.ai/api/v1` | `anthropic/claude-sonnet-4.5` | [openrouter.ai/keys](https://openrouter.ai/keys) | Fetch Models hides older MiniMax text models and lists the verified MiniMax routes first. |
| [Requesty](https://www.requesty.ai) | `https://router.requesty.ai/v1` | `openai/gpt-4o-mini` | [app.requesty.ai](https://app.requesty.ai/api-keys) | Fetch Models lists the curated managed policies, falling back to the full catalogue. |
| [Opper](https://opper.ai) | `https://api.opper.ai/v3/compat` | `claude-sonnet-4-6` | [platform.opper.ai](https://platform.opper.ai) | EU-hosted. |
| [API Route](https://www.api-route.com) | `https://global.api-route.com/v1` | `gpt-6.1-sol` | [api-route.com](https://www.api-route.com/api-keys) | Paid gateway; its catalogue mixes chat and media models. |
| [Atlas Cloud](https://www.atlascloud.ai) | `https://api.atlascloud.ai/v1` | `deepseek-ai/deepseek-v4-flash` | [console.atlascloud.ai](https://console.atlascloud.ai/api-keys?utm_source=github&utm_medium=link&utm_campaign=gemini-cli-desktop) | |
| [Cheaper Inference](https://cheaperinference.com) | `https://api.cheaperinference.com/v1` | `gpt-5.4-mini` | [cheaperinference.com](https://cheaperinference.com/signup) | |
| [Runcrate](https://runcrate.ai) | `https://api.runcrate.ai/v1` | `deepseek-ai/DeepSeek-V4.1-Flash` | [runcrate.ai](https://runcrate.ai/dashboard/api-keys) | Open-weight models; only text-output models are listed. |
| [MartLLM](https://martllm.com) | `https://api.martllm.com/v1` | `deepseek/deepseek-v4-flash` | [martllm.com](https://martllm.com/dashboard/keys) | Open and hosted chat models under one prepaid key; `/models` lists only chat models. |
| [Infron](https://infron.ai/docs/frameworks-and-integrations/openai-sdk) | `https://llm.onerouter.pro/v1` | `openai/gpt-4o-mini` | [infron.ai](https://infron.ai/dashboard/apiKeys) | Fetch Models preserves the provider prefix. It checks declared endpoints for OpenAI chat support and uses the shared chat filter for ID-only entries. |
| [Standard Compute](https://standardcompute.com) | `https://api.stdcmpt.com/v1` | `StandardCompute` | [standardcompute.com](https://standardcompute.com) | `StandardCompute` routes each request to the cheapest enabled model that can handle it, with fallback; Fetch Models lists pinnable model ids. |
| [Morse](https://trymorse.ai) | `https://inference.trymorse.ai/v1` | `z-ai/glm-5.3-flash-uncensored` | [console.trymorse.ai](https://console.trymorse.ai) | Private API with uncensored and standard open-weight models. |
| [Impact Relay](https://impact-relay.com) | `https://api.impact-relay.com/v1` | `claude-sonnet-5-5` | [impact-relay.com](https://impact-relay.com/api-keys) | No Fetch Models; type a model id from the [docs](https://impact-relay.com/docs). |
| [Atlara](https://atlara.ai) | `https://api.atlara.ai/v1` | `DeepSeek-V4.1-Flash` | [cloud.atlara.ai](https://cloud.atlara.ai) | Open models plus Claude, GPT and Gemini under one key; only chat models are listed. |
| [AI API (aiapi.network)](https://aiapi.network) | `https://api.aiapi.network/v1` | `deepseek-v4.1-flash` | [aiapi.network](https://aiapi.network/keys) | Prepaid; models from several labs, with ids that carry no lab prefix. No Fetch Models: the API does not allow browser requests. Type a model id from the [model list](https://aiapi.network/models). |
| [Hopscotch](https://hopscotchlabs.ai) | `https://api.hopscotchlabs.ai/v1` | `z-ai/glm-5.3` | [platform.hopscotchlabs.ai](https://platform.hopscotchlabs.ai/keys) | Router; model ids must include the provider (`google-aistudio/gemini-4-neon`). No Fetch Models: the API does not allow browser requests. |
| [TrustedRouter](https://trustedrouter.com?utm_source=gemini-cli-desktop) | `https://api.trustedrouter.com/v1` | `deepseek/deepseek-v4-flash` | [trustedrouter.com](https://trustedrouter.com/console/api-keys?utm_source=gemini-cli-desktop) | Encrypted router with attested gateways; Fetch Models lists its full chat catalogue. |
| [DropRouter](https://droprouter.com) | `https://droprouter.com/v1` | `deepseek-v4.1-flash` | [droprouter.com](https://droprouter.com/#api-keys) | Prepaid; passes each request to a third-party supplier that runs the model. Fetch Models keeps only chat models. |
| [QuickSilver Pro](https://quicksilverpro.io/?utm_source=gemini-cli-desktop) | `https://api.quicksilverpro.io/v1` | `deepseek-v4.1-flash-1214` | [quicksilverpro.io](https://quicksilverpro.io/dashboard/?utm_source=gemini-cli-desktop) | Paid; open-weight and hosted models under one key. Fetch Models keeps only chat models. |
| [Flatkey](https://flatkey.ai) | `https://router.flatkey.ai/v1` | `deepseek-v4-1-flash-1214` | [console.flatkey.ai](https://console.flatkey.ai/keys) | AI infrastructure platform with image, video and text models under one key, paid from a prepaid balance; only chat models are listed here. |
| [BF16.ai](https://bf16.ai) | `https://api.bf16.ai/v1` | `deepseek/deepseek-v4.1-flash-uncensored` | [bf16.ai/docs/api-keys](https://bf16.ai/docs/api-keys) | Prepaid API for uncensored open-weight chat models (DeepSeek, GLM, Kimi, Qwen) and `bf16/auto` router aliases. Zero prompt and completion retention; operational metadata retained for 90 days. |

All gateways use the CLI's `openai` provider.

### Self-hosted and custom

| Provider | Base URL | Notes |
| --- | --- | --- |
| [LiteLLM](https://docs.litellm.ai/docs/simple_proxy) | `http://localhost:4000/v1` (editable) | Your own proxy. The API key is optional. Fetch Models reads `/model/info` and keeps aliases whose mode is `chat`, falling back to `/v1/models` for virtual keys. |
| Custom OpenAI-compatible | user supplied | Any OpenAI-compatible endpoint. |

Both use the CLI's `openai` provider. Sending an API key to a non-loopback
`http://` endpoint shows a warning but is allowed, since a LAN server may be
deliberate.

### Adding a provider

Each LLxprt provider is one file in
[`frontend/src/providers/llxprt/`](frontend/src/providers/llxprt/), listed in
that directory's `index.ts`, plus a row in this file. Follow
[`.agents/skills/add-llxprt-provider/SKILL.md`](.agents/skills/add-llxprt-provider/SKILL.md).
