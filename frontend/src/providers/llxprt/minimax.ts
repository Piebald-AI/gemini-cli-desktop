import type {
  LLxprtApiFormat,
  LLxprtConfig,
  LLxprtRegion,
} from "../../types/backend";
import { defineProvider } from "./types.ts";

export const MINIMAX_MODELS = [
  "MiniMax-M3.1-Flash",
  "MiniMax-M4",
  "MiniMax-M3",
] as const;

const ENDPOINTS: Record<LLxprtRegion, Record<LLxprtApiFormat, string>> = {
  global: {
    openai: "https://api.minimax.io/v1",
    anthropic: "https://api.minimax.io/anthropic",
  },
  cn: {
    openai: "https://api.minimaxi.com/v1",
    anthropic: "https://api.minimaxi.com/anthropic",
  },
};

/** The endpoint for a region and API format; unknown values use defaults. */
export function getMiniMaxEndpoint(
  region: LLxprtRegion = "global",
  apiFormat: LLxprtApiFormat = "openai"
): string {
  return ENDPOINTS[region === "cn" ? "cn" : "global"][
    apiFormat === "anthropic" ? "anthropic" : "openai"
  ];
}

/**
 * MiniMax serves OpenAI- and Anthropic-compatible APIs in two regions; the
 * pair picks the endpoint and the CLI provider.
 */
export default defineProvider({
  id: "minimax",
  name: "MiniMax",
  category: "first-party",
  cliProvider: "openai",
  baseUrl: getMiniMaxEndpoint(),
  defaultModel: MINIMAX_MODELS[0],
  modelPlaceholder: MINIMAX_MODELS[0],
  suggestedModels: MINIMAX_MODELS,
  options: [
    {
      key: "apiFormat",
      labelKey: "conversations.minimaxApiCompatibility",
      defaultValue: "openai",
      choices: [
        { value: "openai", labelKey: "conversations.minimaxApiFormatOpenai" },
        {
          value: "anthropic",
          labelKey: "conversations.minimaxApiFormatAnthropic",
        },
      ],
    },
    {
      key: "region",
      labelKey: "conversations.minimaxRegion",
      defaultValue: "global",
      choices: [
        { value: "global", labelKey: "conversations.minimaxRegionGlobal" },
        { value: "cn", labelKey: "conversations.minimaxRegionCn" },
      ],
    },
  ],
  endpointLabelKey: "conversations.minimaxEndpointUrl",
  connection: (config: LLxprtConfig) => ({
    cliProvider: config.apiFormat === "anthropic" ? "anthropic" : "openai",
    baseUrl: getMiniMaxEndpoint(config.region, config.apiFormat),
  }),
  onSelect: () => ({ apiFormat: "openai", region: "global" }),
});
