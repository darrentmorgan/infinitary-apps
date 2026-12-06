import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type CloudClip,
  type CloudFailure,
  type CloudTranscript,
  type CloudVoiceEdit,
  type CloudVoiceView,
  DEFAULT_CLEANUP_INSTRUCTIONS,
} from "@shared/cloudVoice";
import { indexKeywords, parseWordIndex, replaceWords } from "@shared/wordIndex";
import type { ProgramQuestions } from "../program/programQuestions";

export const OPENAI_TRANSCRIPTIONS_URL = "https://api.openai.com/v1/audio/transcriptions";
export const OPENAI_TRANSCRIBE_MODEL = "gpt-transcribe";
const SAMPLE_RATE = 16_000;

type KeptWords = { words: string; cleanup: string };

/**
 * Dictation through OpenAI (docs/composer.md, "Voice"): one recording goes
 * to OpenAI's transcription route with the index's words as keywords, the
 * raw text goes through the low-slot question session for cleanup, and an
 * exact replace of the listed words runs last. The key is a 0600 file in a
 * 0700 folder of its own and only `has()`-style facts leave this class; the
 * audio is held in memory and never written (D-13).
 */
export class CloudVoice {
  constructor(
    private readonly options: {
      userData: string;
      questions: Pick<ProgramQuestions, "answerJson">;
      /** Replaced by a stand-in server in tests. */
      url?: string;
      fetch?: typeof fetch;
    },
  ) {}

  private get dir(): string {
    return join(this.options.userData, "voice-cloud");
  }
  private get keyFile(): string {
    return join(this.dir, "openai-key");
  }
  private get wordsFile(): string {
    return join(this.dir, "words.json");
  }

  private ensureDir(): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    chmodSync(this.dir, 0o700);
  }

  private kept(): KeptWords {
    try {
      const raw = JSON.parse(readFileSync(this.wordsFile, "utf8")) as Partial<KeptWords>;
      return {
        words: typeof raw.words === "string" ? raw.words : "",
        cleanup: typeof raw.cleanup === "string" ? raw.cleanup : "",
      };
    } catch {
      return { words: "", cleanup: "" };
    }
  }

  private readKey(): string | undefined {
    try {
      return readFileSync(this.keyFile, "utf8").trim() || undefined;
    } catch {
      return undefined;
    }
  }

  view(): CloudVoiceView {
    const kept = this.kept();
    return {
      keySaved: this.readKey() !== undefined,
      words: kept.words,
      cleanup: kept.cleanup || DEFAULT_CLEANUP_INSTRUCTIONS,
      defaultCleanup: DEFAULT_CLEANUP_INSTRUCTIONS,
    };
  }

  edit(change: CloudVoiceEdit): CloudVoiceView {
    const kept = this.kept();
    const next: KeptWords = {
      words: change.words ?? kept.words,
      cleanup:
        change.cleanup === undefined
          ? kept.cleanup
          : change.cleanup.trim() === DEFAULT_CLEANUP_INSTRUCTIONS
            ? ""
            : change.cleanup.trim(),
    };
    this.ensureDir();
    writeFileSync(this.wordsFile, JSON.stringify(next), { mode: 0o600 });
    return this.view();
  }

  /** An empty key removes the saved one. */
  setKey(key: string): CloudVoiceView {
    const trimmed = key.trim();
    if (!trimmed) {
      rmSync(this.keyFile, { force: true });
      return this.view();
    }
    this.ensureDir();
    writeFileSync(this.keyFile, trimmed, { mode: 0o600 });
    chmodSync(this.keyFile, 0o600);
    return this.view();
  }

  async transcribe(clip: CloudClip, signal: AbortSignal): Promise<CloudTranscript> {
    const key = this.readKey();
    if (!key) return { ok: false, reason: "no-key" };
    const kept = this.kept();
    const entries = parseWordIndex(kept.words);
    const raw = await this.openai(key, clip, indexKeywords(entries), signal);
    if ("reason" in raw) return { ok: false, reason: raw.reason };
    return { ok: true, text: await this.tidyWith(raw.text, kept, entries, signal) };
  }

  /** The same cleanup and word replacement for text another transcriber made, such as the Mac's local Whisper. */
  tidy(text: string, signal: AbortSignal): Promise<string> {
    const kept = this.kept();
    return this.tidyWith(text, kept, parseWordIndex(kept.words), signal);
  }

  private async tidyWith(
    text: string,
    kept: KeptWords,
    entries: ReturnType<typeof parseWordIndex>,
    signal: AbortSignal,
  ): Promise<string> {
    if (!text.trim()) return text.trim();
    const cleaned = await this.cleanup(text, kept, entries, signal);
    // A cleanup that worked already saw the index and chose each word in context; an exact replace
    // after it would undo that ("cloud runs" to "Claude runs"), so it is the fallback for a failure.
    return (cleaned === undefined ? replaceWords(text, entries) : cleaned).trim();
  }

  private async openai(
    key: string,
    clip: CloudClip,
    keywords: string[],
    signal: AbortSignal,
  ): Promise<{ text: string } | { reason: CloudFailure }> {
    const form = new FormData();
    const wav = wavFromPcm(Buffer.from(clip.pcm, "base64"));
    form.append("file", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "clip.wav");
    form.append("model", OPENAI_TRANSCRIBE_MODEL);
    form.append("response_format", "json");
    for (const word of keywords) form.append("keywords[]", word);
    let response: Response;
    try {
      // i18n-exempt: an HTTP header value
      const authorization = `Bearer ${key}`;
      response = await (this.options.fetch ?? fetch)(
        this.options.url ?? OPENAI_TRANSCRIPTIONS_URL,
        { method: "POST", headers: { Authorization: authorization }, body: form, signal },
      );
    } catch {
      return { reason: "offline" };
    }
    if (response.status === 401 || response.status === 403) return { reason: "rejected-key" };
    if (response.status === 429) return { reason: "rate-limit" };
    if (!response.ok) return { reason: "failed" };
    try {
      const body = (await response.json()) as { text?: unknown };
      return typeof body.text === "string" ? { text: body.text } : { reason: "failed" };
    } catch {
      return { reason: "failed" };
    }
  }

  /** Undefined on any failure, so the caller falls back to an exact replace of the raw words. */
  private async cleanup(
    raw: string,
    kept: KeptWords,
    words: ReturnType<typeof parseWordIndex>,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    const instructions = kept.cleanup || DEFAULT_CLEANUP_INSTRUCTIONS;
    // i18n-exempt: served to a model, which stays English
    const heading = 'Words to use, as "Word: forms it gets misheard as":';
    // i18n-exempt: served to a model, which stays English
    const noWords = "There are no listed words.";
    const listed = words.length
      ? `${heading}\n${words
          .map((e) => (e.forms.length ? `${e.word}: ${e.forms.join(", ")}` : e.word))
          .join("\n")}`
      : noWords;
    // i18n-exempt: served to a model, which stays English
    const transcript = `Transcript:\n${raw}`;
    // i18n-exempt: served to a model, which stays English
    const shape = 'Answer with JSON: {"text": "<the corrected transcript>"}.';
    const prompt = [instructions, "", listed, "", transcript, "", shape].join("\n");
    try {
      const answer = await this.options.questions.answerJson(
        { purpose: "voice-cleanup" },
        // i18n-exempt: served to a model, which stays English
        "You correct one dictated transcript and answer with one JSON value and nothing else.",
        prompt,
        signal,
      );
      if ("failed" in answer) return undefined;
      const body = JSON.parse(answer.text.replace(/^```(?:json)?\s*|\s*```$/g, "")) as {
        text?: unknown;
      };
      return typeof body.text === "string" && body.text.trim() ? body.text : undefined;
    } catch {
      return undefined;
    }
  }
}

/** A RIFF/WAVE wrapper for 16 kHz mono 16-bit PCM. */
export function wavFromPcm(pcm: Buffer): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  // i18n-exempt: a file format tag
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}
