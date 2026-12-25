import { defineProvider } from "./types.ts";

/** Any OpenAI-compatible endpoint. The user supplies the base URL. */
export default defineProvider({
  id: "custom",
  name: "Custom OpenAI-compatible",
  category: "custom",
  cliProvider: "openai",
  editableBaseUrl: true,
  baseUrlPlaceholder: "https://api.example.com/v1",
  modelPlaceholder: "model-name",
});
