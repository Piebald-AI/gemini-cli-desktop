import { defineProvider } from "./types.ts";

export default defineProvider({
  id: "qwen",
  name: "Qwen/Alibaba Cloud",
  category: "first-party",
  cliProvider: "qwen",
  modelPlaceholder: "qwen-max",
  apiKey: { url: "https://dashscope.console.aliyun.com/apiKey" },
});
