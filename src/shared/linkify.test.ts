import { describe, expect, it } from "vitest";
import {
  addressHref,
  isSafeCardHref,
  splitCardBodyUrls,
  trimTrailingUrlPunctuation,
} from "./linkify";

describe("trimTrailingUrlPunctuation", () => {
  it("strips sentence punctuation", () => {
    expect(trimTrailingUrlPunctuation("https://example.com.")).toEqual({
      url: "https://example.com",
      trailing: ".",
    });
    expect(trimTrailingUrlPunctuation("https://example.com/path,")).toEqual({
      url: "https://example.com/path",
      trailing: ",",
    });
  });

  it("keeps balanced parentheses inside the path", () => {
    expect(trimTrailingUrlPunctuation("https://en.wikipedia.org/wiki/Foo_(bar)")).toEqual({
      url: "https://en.wikipedia.org/wiki/Foo_(bar)",
      trailing: "",
    });
  });

  it("strips an unmatched closing paren", () => {
    expect(trimTrailingUrlPunctuation("https://example.com)")).toEqual({
      url: "https://example.com",
      trailing: ")",
    });
  });
});

describe("splitCardBodyUrls", () => {
  it("splits a url from surrounding text", () => {
    expect(splitCardBodyUrls("See https://example.com for details.")).toEqual([
      { type: "text", value: "See " },
      { type: "url", value: "https://example.com" },
      { type: "text", value: " for details." },
    ]);
  });

  it("keeps newlines so pre-wrap still works", () => {
    expect(splitCardBodyUrls("one\nhttps://example.com\ntwo")).toEqual([
      { type: "text", value: "one\n" },
      { type: "url", value: "https://example.com" },
      { type: "text", value: "\ntwo" },
    ]);
  });

  it("finds multiple urls", () => {
    expect(splitCardBodyUrls("https://a.example/x and http://localhost:5173/y")).toEqual([
      { type: "url", value: "https://a.example/x" },
      { type: "text", value: " and " },
      { type: "url", value: "http://localhost:5173/y" },
    ]);
  });

  it("leaves trailing punctuation on the surrounding text", () => {
    expect(splitCardBodyUrls("PR is up: https://github.com/acme/repo.")).toEqual([
      { type: "text", value: "PR is up: " },
      { type: "url", value: "https://github.com/acme/repo" },
      { type: "text", value: "." },
    ]);
  });

  // INF-7046's review: a Chinese or Japanese card writes its punctuation right after an address.
  it("ends an address at full-width and CJK punctuation", () => {
    expect(
      splitCardBodyUrls(
        "打开 https://openrouter.ai/settings/keys。然后登录（https://openrouter.ai/docs）",
      ),
    ).toEqual([
      { type: "text", value: "打开 " },
      { type: "url", value: "https://openrouter.ai/settings/keys" },
      { type: "text", value: "。然后登录（" },
      { type: "url", value: "https://openrouter.ai/docs" },
      { type: "text", value: "）" },
    ]);
  });

  it("does not treat non-http schemes as urls", () => {
    const body = "js javascript:alert(1) file file:///etc/passwd ftp ftp://example.com";
    expect(splitCardBodyUrls(body)).toEqual([{ type: "text", value: body }]);
  });

  // INA-7: the captain saw appstoreconnect.apple.com stay words while an https address linked.
  it("links a bare domain on a common ending to https, words as written", () => {
    expect(
      splitCardBodyUrls(
        "Open appstoreconnect.apple.com, Cal.com and github.com/acme/repo. Then help.solidworks.com/makers.",
      ),
    ).toEqual([
      { type: "text", value: "Open " },
      { type: "url", value: "appstoreconnect.apple.com" },
      { type: "text", value: ", " },
      { type: "url", value: "Cal.com" },
      { type: "text", value: " and " },
      { type: "url", value: "github.com/acme/repo" },
      { type: "text", value: ". Then " },
      { type: "url", value: "help.solidworks.com/makers" },
      { type: "text", value: "." },
    ]);
  });

  it("keeps file names, emails, bundle ids, paths, bare localhost and unlisted endings as words", () => {
    const body =
      "AGENTS.md measure.sh 1Password.app run.py main.rs ops@openrouter.ai com.apple.Foo src/app.com localhost:3000 notes.txt a.b.zip user.name e.g. v1.2.3 http://example.com/plain";
    expect(splitCardBodyUrls(body)).toEqual([{ type: "text", value: body }]);
  });

  it("takes a country ending, a port and a second-level ending", () => {
    expect(splitCardBodyUrls("a.co:8080/x and shop.example.com.au")).toEqual([
      { type: "url", value: "a.co:8080/x" },
      { type: "text", value: " and " },
      { type: "url", value: "shop.example.com.au" },
    ]);
  });
});

describe("addressHref", () => {
  it("reads a bare domain as https and leaves a scheme address as written", () => {
    expect(addressHref("openrouter.ai/bare")).toBe("https://openrouter.ai/bare");
    expect(addressHref("HTTP://localhost:5173/")).toBe("HTTP://localhost:5173/");
  });
});

describe("isSafeCardHref", () => {
  it("allows https and http loopback", () => {
    expect(isSafeCardHref("https://example.com")).toBe(true);
    expect(isSafeCardHref("http://localhost:5173/x")).toBe(true);
  });

  it("allows http genuine localhost subdomains, single-level and nested", () => {
    expect(isSafeCardHref("http://app.localhost:1355/x?y=1")).toBe(true);
    expect(isSafeCardHref("http://task-c5db2568.soapbox.localhost:1355/reports/probe")).toBe(true);
    expect(isSafeCardHref("http://APP.LOCALHOST/")).toBe(true);
    expect(isSafeCardHref("https://app.localhost/")).toBe(true);
  });

  it("rejects localhost lookalikes and bare or missing-scheme addresses", () => {
    expect(isSafeCardHref("http://localhost.example.com/")).toBe(false);
    expect(isSafeCardHref("http://evillocalhost/")).toBe(false);
    expect(isSafeCardHref("http://evil-localhost:1355/")).toBe(false);
    expect(isSafeCardHref("http://foo.localhost.evil.com/")).toBe(false);
    expect(isSafeCardHref("http://app.localhost@evil.com/")).toBe(false);
    expect(isSafeCardHref("app.localhost:1355/x")).toBe(false);
    expect(isSafeCardHref("//app.localhost/x")).toBe(false);
  });

  it("rejects public http and non-http schemes", () => {
    expect(isSafeCardHref("http://example.com")).toBe(false);
    expect(isSafeCardHref("javascript:alert(1)")).toBe(false);
    expect(isSafeCardHref("file:///etc/passwd")).toBe(false);
  });
});

// INA-7's plan names three rules for bare-domain linking. Each case joins pieces real cards write, from a fixed seed.
describe("rules for linking words", () => {
  const LINKED_ENDINGS = ["com", "net", "org", "dev", "io", "ai", "co", "uk", "de", "au"];
  const UNLISTED_ENDINGS = [
    "md",
    "sh",
    "py",
    "rs",
    "ts",
    "json",
    "txt",
    "app",
    "zip",
    "mov",
    "yml",
    "swift",
    "lock",
  ];
  const LABELS = [
    "appstoreconnect",
    "help",
    "cal",
    "github",
    "AGENTS",
    "measure",
    "api-v2",
    "x1",
    "docs",
    "Open-Router",
  ];
  const PATHS = ["", "", "/", "/makers", "/a/b?c=d#e", "/wiki/Foo_(bar)"];
  const LEAD = ["", "see ", "(", "\n", "`", "open: ", "打开 "];
  const TAIL = ["", ".", ",", ")", " and more", "。", "!"];
  function sampler(seed: number) {
    let state = seed;
    return <T>(items: readonly T[]): T => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return items[state % items.length] as T;
    };
  }
  const cases = 2000;

  it("opens a link made from words only to https plus those words, or the scheme address as written (rule 1)", () => {
    const pick = sampler(7045);
    for (let i = 0; i < cases; i += 1) {
      const host = `${pick(LABELS)}.${pick(LABELS)}.${pick(LINKED_ENDINGS)}`;
      const scheme = pick(["", "", "https://", "http://localhost:3000/"]);
      const text = `${pick(LEAD)}${scheme}${scheme.startsWith("http://") ? "" : host}${pick(PATHS)}${pick(TAIL)}`;
      const parts = splitCardBodyUrls(text);
      if (scheme !== "http://localhost:3000/")
        expect(
          parts.some((part) => part.type === "url"),
          text,
        ).toBe(true);
      for (const part of parts) {
        if (part.type !== "url") continue;
        const href = addressHref(part.value);
        expect(isSafeCardHref(href), text).toBe(true);
        expect(href === part.value || href === `https://${part.value}`, text).toBe(true);
        expect(part.value.includes("://") || /^[a-z0-9]/i.test(part.value), text).toBe(true);
      }
    }
  });

  it("never changes the words shown: the parts read back as the text (rule 2)", () => {
    const pick = sampler(2);
    for (let i = 0; i < cases; i += 1) {
      const host = `${pick(LABELS)}.${pick([...LINKED_ENDINGS, ...UNLISTED_ENDINGS])}`;
      const text = `${pick(LEAD)}${host}${pick(PATHS)}${pick(TAIL)} ${pick(LEAD)}${pick(["https://", ""])}${host}${pick(TAIL)}`;
      expect(
        splitCardBodyUrls(text)
          .map((part) => part.value)
          .join(""),
        text,
      ).toBe(text);
    }
  });

  it("never links an ending off the list (rule 3)", () => {
    const pick = sampler(3);
    for (let i = 0; i < cases; i += 1) {
      const text = `${pick(LEAD)}${pick(LABELS)}.${pick(UNLISTED_ENDINGS)}${pick(TAIL)} ${pick(LABELS)}.${pick(LABELS)}.${pick(UNLISTED_ENDINGS)}`;
      expect(
        splitCardBodyUrls(text).some((part) => part.type === "url"),
        text,
      ).toBe(false);
    }
  });
});
