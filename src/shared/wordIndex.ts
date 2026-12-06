import { z } from "zod";

/**
 * The word index (docs/composer.md, "Voice"): one line per word, "Word:
 * misheard, misheard", kept on the Mac and read by the phone and the Mac.
 * It steers the cleanup model and the exact replace that follows it.
 */
export const WORD_INDEX_MAX_WORDS = 100;
export const WORD_INDEX_MAX_FORMS = 8;
export const WORD_INDEX_MAX_CHARS = 20_000;

export const wordIndexTextSchema = z.string().max(WORD_INDEX_MAX_CHARS);

export type WordEntry = { word: string; forms: string[] };

/** What a line of the index yields; lines with no word, extra words or forms past the limits are dropped. */
export function parseWordIndex(text: string): WordEntry[] {
  const entries: WordEntry[] = [];
  for (const line of text.split(/\r?\n/)) {
    const [head = "", ...rest] = line.split(":");
    const word = head.trim();
    if (!word) continue;
    const forms = rest
      .join(":")
      .split(",")
      .map((form) => form.trim())
      .filter((form) => form.length > 0 && form.toLowerCase() !== word.toLowerCase())
      .slice(0, WORD_INDEX_MAX_FORMS);
    entries.push({ word, forms });
    if (entries.length === WORD_INDEX_MAX_WORDS) break;
  }
  return entries;
}

const NOT_IN_A_WORD = String.raw`(?<![\p{L}\p{N}_])`;
const NOT_BEFORE_A_WORD_CHAR = String.raw`(?![\p{L}\p{N}_])`;

function phrasePattern(phrase: string): string {
  return phrase
    .split(/\s+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(String.raw`\s+`);
}

/**
 * Replaces each listed misheard form with its word: whole words only, any
 * case, the longest phrase first, never inside a longer word. A word with no
 * forms still has its own casing restored. One pass, so a replacement is
 * never matched again.
 */
export function replaceWords(text: string, entries: WordEntry[]): string {
  const target = new Map<string, string>();
  for (const { word, forms } of entries) {
    for (const form of [word, ...forms]) {
      const key = form.toLowerCase().replace(/\s+/g, " ");
      if (!target.has(key)) target.set(key, word);
    }
  }
  if (target.size === 0) return text;
  const phrases = [...target.keys()].sort((a, b) => b.length - a.length);
  const pattern = new RegExp(
    `${NOT_IN_A_WORD}(?:${phrases.map(phrasePattern).join("|")})${NOT_BEFORE_A_WORD_CHAR}`,
    "giu",
  );
  return text.replace(
    pattern,
    (match) => target.get(match.toLowerCase().replace(/\s+/g, " ")) ?? match,
  );
}

/** The correct words alone, as the OpenAI request lists them. */
export function indexKeywords(entries: WordEntry[]): string[] {
  return entries.map((entry) => entry.word);
}
