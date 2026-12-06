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
