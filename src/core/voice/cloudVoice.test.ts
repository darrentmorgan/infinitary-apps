import { mkdtempSync, rmSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CLEANUP_INSTRUCTIONS } from "@shared/cloudVoice";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CloudVoice, OPENAI_TRANSCRIBE_MODEL, wavFromPcm } from "./cloudVoice";

// Intent: INA-13's approved plan - the OpenAI request with the index's words as
// keywords, the low-slot cleanup, the exact replace, and a named failure.
type Seen = { auth?: string; body: string };

let dir: string;
let server: Server;
let seen: Seen[];
let reply: { status: number; body: unknown };
let url: string;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "cloud-voice-"));
  seen = [];
  reply = { status: 200, body: { text: "ask cloud code about in finitary um" } };
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      seen.push({
        auth: req.headers.authorization,
        body: Buffer.concat(chunks).toString("latin1"),
      });
      res.writeHead(reply.status, { "content-type": "application/json" });
      res.end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/audio/transcriptions`;
});

afterEach(async () => {
  await new Promise((ok) => server.close(ok));
  rmSync(dir, { recursive: true, force: true });
});

const clip = { pcm: Buffer.alloc(3200).toString("base64") };

function voice(
  answer: (text: string) => { text: string } | { failed: string } = () => ({
    text: JSON.stringify({ text: "Ask cloud code about Infinitary" }),
  }),
  base: string = url,
) {
  const prompts: string[] = [];
  const v = new CloudVoice({
    userData: dir,
    url: base,
    questions: {
      answerJson: async (_caller, _instruction, text) => {
        prompts.push(text);
        return answer(text);
      },
    },
  });
  v.edit({ words: "Infinitary: in finitary\nClaude Code: cloud code" });
  return { v, prompts };
}

describe("CloudVoice", () => {
  it("keeps the key in a 0600 file in a 0700 folder and never in its view", () => {
    const { v } = voice();
    const view = v.setKey("  sk-test-123  ");
    expect(view.keySaved).toBe(true);
    expect(JSON.stringify(view)).not.toContain("sk-test");
    expect(statSync(join(dir, "voice-cloud", "openai-key")).mode & 0o777).toBe(0o600);
    expect(statSync(join(dir, "voice-cloud")).mode & 0o777).toBe(0o700);
    expect(v.setKey("").keySaved).toBe(false);
  });

  it("posts the audio with the index's words as keywords, trusts a cleanup that worked", async () => {
    const { v, prompts } = voice(() => ({
      text: JSON.stringify({ text: "Ask Claude Code about Infinitary" }),
    }));
    v.setKey("sk-test-123");
    const out = await v.transcribe(clip, AbortSignal.timeout(5000));
    expect(out).toEqual({ ok: true, text: "Ask Claude Code about Infinitary" });
    expect(seen[0]?.auth).toBe("Bearer sk-test-123");
    expect(seen[0]?.body).toContain(OPENAI_TRANSCRIBE_MODEL);
    expect(seen[0]?.body).toContain('name="keywords[]"');
    expect(seen[0]?.body).toMatch(/Infinitary/);
    expect(seen[0]?.body).toMatch(/Claude Code/);
    expect(seen[0]?.body).not.toContain("in finitary");
    expect(prompts[0]).toContain("Infinitary: in finitary");
    expect(prompts[0]).toContain("ask cloud code about in finitary um");
  });

  it("keeps Luna's rewrite as it is, with no exact replace after it", async () => {
    const { v } = voice(() => ({
      text: JSON.stringify({ text: "Start the cloud runs task, then have an apple pie" }),
    }));
    v.edit({ words: "Claude: cloud\nPi: pie" });
    expect(await v.tidy("start the cloud runs task um apple pie", AbortSignal.timeout(5000))).toBe(
      "Start the cloud runs task, then have an apple pie",
    );
  });

  it("falls back to the raw words, still replaced, when cleanup fails", async () => {
    const { v } = voice(() => ({ failed: "timeout" }));
    v.setKey("sk-test-123");
    expect(await v.transcribe(clip, AbortSignal.timeout(5000))).toEqual({
      ok: true,
      text: "ask Claude Code about Infinitary um",
    });
  });

  it("falls back to the raw words when cleanup answers something that is not the JSON asked for", async () => {
    const { v } = voice(() => ({ text: "sure thing" }));
    v.setKey("sk-test-123");
    const out = await v.transcribe(clip, AbortSignal.timeout(5000));
    expect(out).toEqual({ ok: true, text: "ask Claude Code about Infinitary um" });
  });

  it.each([
    [401, "rejected-key"],
    [403, "rejected-key"],
    [429, "rate-limit"],
    [500, "failed"],
  ] as const)("names a %i answer %s", async (status, reason) => {
    reply = { status, body: { error: "x" } };
    const { v } = voice();
    v.setKey("sk-test-123");
    expect(await v.transcribe(clip, AbortSignal.timeout(5000))).toEqual({ ok: false, reason });
  });

  it("tidies the Mac's own local text with the same cleanup and index, with no request to OpenAI", async () => {
    const { v, prompts } = voice(() => ({
      text: JSON.stringify({ text: "Ask Claude Code about Infinitary" }),
    }));
    expect(await v.tidy("ask cloud code about in finitary um", AbortSignal.timeout(5000))).toBe(
      "Ask Claude Code about Infinitary",
    );
    expect(prompts).toHaveLength(1);
    expect(seen).toHaveLength(0);
  });

  it("keeps the local words, still replaced, when their cleanup fails", async () => {
    const { v } = voice(() => ({ failed: "down" }));
    expect(await v.tidy("open in finitary", AbortSignal.timeout(5000))).toBe("open Infinitary");
  });

  it("says no-key without a request when none is saved", async () => {
    const { v } = voice();
    expect(await v.transcribe(clip, AbortSignal.timeout(5000))).toEqual({
      ok: false,
      reason: "no-key",
    });
    expect(seen).toHaveLength(0);
  });

  it("says offline when nothing answers", async () => {
    const { v } = voice(undefined, "http://127.0.0.1:1/v1/audio/transcriptions");
    v.setKey("sk-test-123");
    expect(await v.transcribe(clip, AbortSignal.timeout(5000))).toEqual({
      ok: false,
      reason: "offline",
    });
  });

  it("restores the default cleanup instructions from an empty edit", () => {
    const { v } = voice();
    const custom = v.edit({ cleanup: "Keep every um." });
    expect(custom.cleanup).toBe("Keep every um.");
    expect(v.edit({ cleanup: "" }).cleanup).toBe(DEFAULT_CLEANUP_INSTRUCTIONS);
  });
});

describe("wavFromPcm", () => {
  it("writes a 16 kHz mono 16-bit header over the samples", () => {
    const wav = wavFromPcm(Buffer.alloc(640));
    expect(wav.subarray(0, 4).toString()).toBe("RIFF");
    expect(wav.readUInt32LE(24)).toBe(16_000);
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.readUInt32LE(40)).toBe(640);
    expect(wav.length).toBe(684);
  });
});
