import { z } from "zod";
import { VOICE_CLIP_MAX_SAMPLES } from "./voice";
import { wordIndexTextSchema } from "./wordIndex";

/**
 * Transcribing with OpenAI from a view (docs/composer.md, "Voice"): the
 * phone sends one recording to the Mac, which holds the key.
 */

/** The cleanup instructions until the person writes their own. */
// i18n-exempt: served to a model, which stays English
export const DEFAULT_CLEANUP_INSTRUCTIONS =
  "Fix the transcript of a dictated message. Keep the speaker's wording and meaning. Drop filler sounds such as um and ah. Use the listed words with their exact spelling and casing wherever the speaker meant them.";

export const CLEANUP_INSTRUCTIONS_MAX_CHARS = 2_000;

export const cloudVoiceViewSchema = z.object({
  /** Whether an OpenAI key is saved on the Mac; the key itself never leaves it. */
  keySaved: z.boolean(),
  /** The word index, one line per word. */
  words: z.string(),
  cleanup: z.string(),
  defaultCleanup: z.string(),
});
export type CloudVoiceView = z.infer<typeof cloudVoiceViewSchema>;

export const cloudVoiceEditSchema = z.object({
  words: wordIndexTextSchema.optional(),
  /** An empty string restores the default instructions. */
  cleanup: z.string().max(CLEANUP_INSTRUCTIONS_MAX_CHARS).optional(),
});
export type CloudVoiceEdit = z.infer<typeof cloudVoiceEditSchema>;

/** One recording: 16 kHz mono 16-bit little-endian PCM, base64, held in memory only. */
export const cloudClipSchema = z.object({
  pcm: z.string().max(Math.ceil((VOICE_CLIP_MAX_SAMPLES * 2 * 4) / 3) + 4),
  /** The language of the recording as an ISO 639-1 code, when the person set one. */
  language: z
    .string()
    .regex(/^[a-z]{2}$/)
    .optional(),
});
export type CloudClip = z.infer<typeof cloudClipSchema>;

/** Why a recording came back with no words; the draft is kept either way. */
export const cloudFailureSchema = z.enum([
  "no-key",
  "rejected-key",
  "rate-limit",
  "offline",
  "failed",
]);
export type CloudFailure = z.infer<typeof cloudFailureSchema>;

export const cloudTranscriptSchema = z.union([
  z.object({ ok: z.literal(true), text: z.string() }),
  z.object({ ok: z.literal(false), reason: cloudFailureSchema }),
]);
export type CloudTranscript = z.infer<typeof cloudTranscriptSchema>;
