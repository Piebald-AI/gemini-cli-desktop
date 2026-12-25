import assert from "node:assert/strict";
import test from "node:test";

import { isChatModel } from "./chatModels.ts";

test("chat model ids pass", () => {
  for (const id of [
    "gpt-4o",
    "gpt-5.4-mini",
    "claude-sonnet-4-6",
    "anthropic/claude-sonnet-4.5",
    "minimax/minimax-m3.1-flash:free",
    "z-ai/glm-5.3-flash-uncensored",
    "deepseek-ai/DeepSeek-V4.1-Flash",
    "meta-llama/Llama-3.2-11B-Vision-Instruct",
    "qwen/qwen-vl-max",
    "StandardCompute",
    "imagine-chat",
    "embedded-agent-7b",
  ]) {
    assert.equal(isChatModel({ id }), true, id);
  }
});

test("image, video, audio, speech, embedding, moderation and rerank ids fail", () => {
  for (const id of [
    "gpt-image-1",
    "dall-e-3",
    "imagen-4.0-generate",
    "google/gemini-2.5-flash-image-preview",
    "black-forest-labs/FLUX.1-schnell",
    "stabilityai/stable-diffusion-xl",
    "nano-banana-pro",
    "sora-2",
    "veo3",
    "minimax/video-01",
    "bytedance/seedance-1-pro",
    "whisper-1",
    "gpt-4o-transcribe",
    "tts-1-hd",
    "gpt-4o-mini-tts",
    "minimax/speech-02-hd",
    "gpt-4o-audio-preview",
    "gpt-realtime",
    "text-embedding-3-small",
    "nomic-ai/nomic-embed-text-v1.5",
    "mistral-embed",
    "omni-moderation-latest",
    "cohere/rerank-v3.5",
    "lyria-002",
  ]) {
    assert.equal(isChatModel({ id }), false, id);
  }
});

test("catalogue metadata overrides a chat-looking id", () => {
  const id = "vendor/model";
  assert.equal(isChatModel({ id }), true);
  for (const entry of [
    { id, mode: "embedding" },
    { id, mode: "chat", output_modalities: ["image"] },
    { id, model_info: { mode: "image_generation" } },
    { id, type: "image" },
    { id, type: "Embedding" },
    { id, output_modalities: ["image"] },
    { id, architecture: { output_modalities: ["audio"] } },
    { id, architecture: { modality: "text+image->image" } },
  ]) {
    assert.equal(isChatModel(entry), false, JSON.stringify(entry));
  }
  for (const entry of [
    { id, mode: "chat" },
    { id: "audio-support", model_info: { mode: "chat" } },
    { id: "video-helper", type: "chat" },
    { id, type: "chat" },
    { id, type: "model" },
    { id, output_modalities: ["text", "image"] },
    { id, architecture: { modality: "text+image->text" } },
  ]) {
    assert.equal(isChatModel(entry), true, JSON.stringify(entry));
  }
});
