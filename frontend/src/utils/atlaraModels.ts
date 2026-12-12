/**
 * Atlara's /v1/models lists chat models next to image, speech, transcription,
 * embedding and rerank models. Only chat models are offered in the picker.
 */
const ATLARA_NON_CHAT_MODEL =
  /embed|image|flux|whisper|transcri|tts|speech|rerank/i;

export function isAtlaraChatModel(model: unknown): model is {
  id: string;
  name?: string;
  description?: string;
} {
  if (!model || typeof model !== "object" || !("id" in model)) {
    return false;
  }
  if (typeof model.id !== "string" || !model.id.trim()) {
    return false;
  }
  return !ATLARA_NON_CHAT_MODEL.test(model.id);
}
