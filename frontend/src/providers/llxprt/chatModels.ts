/**
 * Keeps image, video, audio, speech, embedding, moderation and rerank
 * models out of Fetch Models: LLxprt runs a chat agent, which none of them
 * can serve. Applies to every provider's catalogue; a preset's own
 * `catalog.isChatModel` can only narrow the result further.
 *
 * Suggestions only: a model id typed by hand is never blocked.
 */
import type { CatalogEntry } from "./types.ts";

/** Values of a catalogue's `type` field that are not chat models (Together). */
const NON_CHAT_TYPES = new Set([
  "audio",
  "embedding",
  "embeddings",
  "image",
  "images",
  "moderation",
  "rerank",
  "speech",
  "transcribe",
  "transcription",
  "tts",
  "video",
]);

/** Words that, as a part of a model id, mark a non-chat model. */
const NON_CHAT_WORDS = [
  "audio",
  "dall-e",
  "embed",
  "embeds",
  "embedding",
  "embeddings",
  "flux",
  "image",
  "images",
  "imagen",
  "kling",
  "lyria",
  "moderation",
  "moderations",
  "music",
  "nano-banana",
  "realtime",
  "rerank",
  "reranker",
  "sdxl",
  "seedance",
  "seedream",
  "sora",
  "speech",
  "stable-diffusion",
  "transcribe",
  "transcription",
  "tts",
  "veo",
  "video",
  "whisper",
];

// A word counts only between separators: `image` in `gpt-image-1`, not in
// `imagine-chat`; a version may follow directly (`veo3`).
const NON_CHAT_ID = new RegExp(
  `(?:^|[-_.:/])(?:${NON_CHAT_WORDS.join("|")})(?=$|[-_.:/\\d])`,
  "i"
);

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : undefined;

/** True if the entry's own metadata says it produces something other than text. */
function metadataSaysNonChat(entry: CatalogEntry): boolean {
  // LiteLLM: `mode` is chat, embedding, image_generation, audio_speech, ...
  const mode = entry.mode ?? record(entry.model_info)?.mode;
  if (typeof mode === "string" && mode !== "chat") return true;

  if (
    typeof entry.type === "string" &&
    NON_CHAT_TYPES.has(entry.type.toLowerCase())
  ) {
    return true;
  }

  // OpenRouter nests modalities in `architecture`; Runcrate does not
  const architecture = record(entry.architecture);
  const outputs = entry.output_modalities ?? architecture?.output_modalities;
  if (Array.isArray(outputs) && !outputs.includes("text")) return true;

  // "text+image->image"
  const modality = architecture?.modality;
  if (typeof modality === "string" && modality.includes("->")) {
    const output = modality.split("->").pop() ?? "";
    if (!output.split("+").includes("text")) return true;
  }
  return false;
}

/** True if the entry's own metadata explicitly classifies it as chat. */
function metadataSaysChat(entry: CatalogEntry): boolean {
  const mode = entry.mode ?? record(entry.model_info)?.mode;
  return (
    mode === "chat" ||
    (typeof entry.type === "string" && entry.type.toLowerCase() === "chat")
  );
}

/**
 * True if a catalogue entry looks like a chat model. Metadata wins; the id is
 * only a guess, used when the entry is not explicitly classified.
 */
export function isChatModel(entry: CatalogEntry): boolean {
  if (metadataSaysNonChat(entry)) return false;
  if (metadataSaysChat(entry)) return true;
  const id = typeof entry.id === "string" ? entry.id : "";
  return !NON_CHAT_ID.test(id);
}
