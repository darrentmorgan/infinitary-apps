import { describe, expect, it } from "vitest";
import {
  indexKeywords,
  indexLimitBreak,
  parseWordIndex,
  replaceWords,
  wordIndexTextSchema,
} from "./wordIndex";

// Intent: the captain's index of words with what they get misheard as
// (task INA-13's answer, plan step 4 and #535 criterion 4).
const INDEX = [
  "Infinitary: infinitary, in finitary, infinity terry",
  "Claude Code: cloud code, clawed code",
  "pnpm: p n p m",
  "Darren",
].join("\n");

describe("parseWordIndex", () => {
  it("reads one word per line with its misheard forms", () => {
    expect(parseWordIndex(INDEX)).toEqual([
      { word: "Infinitary", forms: ["in finitary", "infinity terry"] },
      { word: "Claude Code", forms: ["cloud code", "clawed code"] },
      { word: "pnpm", forms: ["p n p m"] },
      { word: "Darren", forms: [] },
    ]);
  });

  it("keeps 100 words and 8 forms each", () => {
    const text = Array.from({ length: 120 }, (_, i) => `W${i}: ${"a,b,c,d,e,f,g,h,i,j"}`).join(
      "\n",
    );
    const entries = parseWordIndex(text);
    expect(entries).toHaveLength(100);
    expect(entries[0]?.forms).toHaveLength(8);
  });
});

describe("replaceWords", () => {
  const entries = parseWordIndex(INDEX);

  it("replaces whole phrases in any case with the listed casing", () => {
    expect(replaceWords("Ask Cloud Code about in finitary, then run P N P M.", entries)).toBe(
      "Ask Claude Code about Infinitary, then run pnpm.",
    );
  });

  it("restores the casing of a word that is already right but cased wrong", () => {
    expect(replaceWords("tell darren to open INFINITARY", entries)).toBe(
      "tell Darren to open Infinitary",
    );
  });

  it("never replaces inside a longer word", () => {
    expect(replaceWords("Darrenville, xinfinitary and mydarren stay", entries)).toBe(
      "Darrenville, xinfinitary and mydarren stay",
    );
  });

  it("prefers the longest phrase", () => {
    const longest = parseWordIndex("Ana Lee: ana\nAna: ana lee");
    expect(replaceWords("ana lee", longest)).toBe("Ana Lee");
  });

  it("leaves text alone with an empty index", () => {
    expect(replaceWords("hello", [])).toBe("hello");
  });
});

describe("indexKeywords", () => {
  it("lists the correct words only", () => {
    expect(indexKeywords(parseWordIndex(INDEX))).toEqual([
      "Infinitary",
      "Claude Code",
      "pnpm",
      "Darren",
    ]);
  });
});

// Intent: the approved plan's limits - 100 words, 8 forms, 50 characters each, no duplicates.
describe("index limits", () => {
  it("accepts the index the limits allow, at its edge", () => {
    const forms = Array.from({ length: 8 }, (_, i) => `f${i}`).join(", ");
    const text = Array.from({ length: 100 }, (_, i) => `W${i}: ${forms}`).join("\n");
    expect(indexLimitBreak(text)).toBeNull();
    expect(wordIndexTextSchema.safeParse(text).success).toBe(true);
  });

  it("names the 101st word as one too many", () => {
    const text = Array.from({ length: 101 }, (_, i) => `W${i}`).join("\n");
    expect(indexLimitBreak(text)).toEqual({ line: 101, reason: "count" });
    expect(wordIndexTextSchema.safeParse(text).success).toBe(false);
  });

  it("names the line with a ninth form", () => {
    const text = `Fine: a\nMany: ${Array.from({ length: 9 }, (_, i) => `f${i}`).join(", ")}`;
    expect(indexLimitBreak(text)).toEqual({ line: 2, reason: "line" });
  });

  it("names the line with a form over 50 characters, and allows exactly 50", () => {
    expect(indexLimitBreak(`Word: ${"x".repeat(51)}`)).toEqual({ line: 1, reason: "line" });
    expect(indexLimitBreak(`Word: ${"x".repeat(50)}`)).toBeNull();
    expect(indexLimitBreak(`${"y".repeat(51)}`)).toEqual({ line: 1, reason: "line" });
  });

  it("names the line that lists a word twice, in any case", () => {
    expect(indexLimitBreak("Claude: a\nOther\nclaude: b")).toEqual({ line: 3, reason: "line" });
  });
});

// Intent: docs/composer.md, "OpenAI dictation and the word index" - the replace holds for every text,
// not only the examples above. Bounded check: every text of up to 4 tokens over a 5-token vocabulary
// (a form that nests another, one that sits inside a longer token, and a cased word), against three
// indexes. The expected text comes from a token scan that never touches a pattern.
describe("replaceWords, every short text", () => {
  const VOCAB = ["in", "finitary", "INFINITARY", "a", "ab"];
  const INDEXES = [
    "Infinitary: in finitary\nA Thing: a",
    "In finitary: ab\nInfinitary: in finitary, in",
    "Ab: a, a ab\nIn: in\nFinitary: finitary",
  ];

  function expected(text: string, index: string): string {
    const target = new Map<string, string>();
    for (const { word, forms } of parseWordIndex(index)) {
      for (const form of [word, ...forms]) {
        const key = form.toLowerCase();
        if (!target.has(key)) target.set(key, word);
      }
    }
    const tokens = text.split(" ");
    const out: string[] = [];
    for (let at = 0; at < tokens.length; ) {
      let took = 0;
      for (let length = tokens.length - at; length >= 1 && !took; length--) {
        const hit = target.get(
          tokens
            .slice(at, at + length)
            .join(" ")
            .toLowerCase(),
        );
        if (hit !== undefined) {
          out.push(hit);
          took = length;
        }
      }
      if (!took) out.push(tokens[at] as string);
      at += took || 1;
    }
    return out.join(" ");
  }

  function* texts(longest: number, prefix: string[] = []): Generator<string> {
    if (prefix.length > 0) yield prefix.join(" ");
    if (prefix.length === longest) return;
    for (const token of VOCAB) yield* texts(longest, [...prefix, token]);
  }

  it("matches the token scan for every text, whatever the case", () => {
    let checked = 0;
    for (const index of INDEXES) {
      const entries = parseWordIndex(index);
      for (const text of texts(4)) {
        expect(
          replaceWords(text, entries),
          `${JSON.stringify(text)} over ${JSON.stringify(index)}`,
        ).toBe(expected(text, index));
        checked++;
      }
    }
    expect(checked).toBe(3 * (5 + 25 + 125 + 625));
  });
});
