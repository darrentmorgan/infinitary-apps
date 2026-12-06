/**
 * What counts as an address in a card's words, and which addresses a card
 * may open. A plain-text body and a thread message on the computer are split here
 * (`splitCardBodyUrls`); the card frame's
 * bridge links the addresses an HTML body writes as words
 * (src/shared/plugins/frameLinkScript.ts), and the phone links a reply's
 * (PhoneLinkedWords.swift in the phone's kit). Only the data below is spliced
 * into the bridge's text and generated into the phone's contract; each keeps
 * its own twins of the trimming and opener logic (the bridge's `addressIn`,
 * `unmatched` and `opens`; the phone's `PhoneLinkedWords`), which a change to
 * `trimTrailingUrlPunctuation` or `isSafeCardHref` must mirror. The phone's
 * kit tests read this file's own split of the same replies.
 */

export type CardBodyPart = { type: "text"; value: string } | { type: "url"; value: string };

const ADDRESS_CHARS =
  "[^\\s<>\"'`\\u3000-\\u303f\\uff01-\\uff0f\\uff1a-\\uff20\\uff3b-\\uff40\\uff5b-\\uff65]";

/** Generic web endings a bare domain may use. */
// i18n-exempt: not shown (web endings in a pattern)
const GENERIC_ENDINGS = [
  "com",
  "net",
  "org",
  "dev",
  "edu",
  "gov",
  "info",
  "biz",
  "xyz",
  "cloud",
  "tech",
  "online",
  "site",
  "store",
  "shop",
  "news",
  "blog",
  "live",
  "press",
  "media",
  "agency",
  "studio",
  "digital",
];
/**
 * Two-letter country endings a bare domain may use. Endings that are also file types or shell and
 * language names (md, sh, py, rs, pl, so, cc, mm, in, am, ac, ml, tf, gd, pm, tk, ps, st, sc, as)
 * are left out so "AGENTS.md" and "measure.sh" stay words.
 */
// i18n-exempt: not shown (web endings in a pattern)
const COUNTRY_ENDINGS = (
  "ad ae af ag ai al ao aq ar at au aw ax az ba bb bd be bf bg bh bi bj bm bn bo br bs bt bv bw by bz " +
  "ca cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz de dj dk dm do dz ec ee eg er es et eu fi fj fk " +
  "fm fo fr ga gb ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk hm hn hr ht hu id ie il im io iq ir " +
  "is it je jm jo jp ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly ma mc me mg mh mk " +
  "mn mo mp mq mr ms mt mu mv mw mx my mz na nc ne nf ng ni nl no np nr nu nz om pa pe pf pg ph pk pn pr " +
  "pt pw qa re ro ru rw sa sb sd se sg si sk sl sm sn sr ss sv sx sy sz tc td tg th tj tl tm tn to tr " +
  "tt tv tw tz ua ug uk us uy uz va vc ve vg vi vn vu wf ws ye yt za zm zw"
).split(" ");

/**
 * An address in words, as a case-blind pattern with two shapes. A scheme address is anchored on https:// or
 * http://, so javascript:, file: and friends never match. A bare domain (appstoreconnect.apple.com,
 * github.com/acme/repo) has no scheme: it ends in a common web ending, starts at a word edge (so an email's
 * host, a path's file name and a bundle id stay words), and links to https:// plus the words as written.
 * Both end at the CJK symbols and punctuation block and at full-width punctuation (not full-width letters or
 * digits), which Chinese and Japanese words write right after an address with no space between.
 */
export const URL_IN_TEXT =
  `https?:\\/\\/${ADDRESS_CHARS}+|` +
  "(?<![\\w@./:\\\\-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+" +
  `(?:${[...GENERIC_ENDINGS, ...COUNTRY_ENDINGS].join("|")})` +
  `(?::\\d{1,5})?(?![\\w@-]|\\.\\w)(?:[/?#]${ADDRESS_CHARS}*)?`;
/** Where an address in words opens: a bare domain is read as https. */
export function addressHref(address: string): string {
  return /^https?:\/\//i.test(address) ? address : `https://${address}`;
}
const URL_RE = new RegExp(URL_IN_TEXT, "gi");

/** Punctuation that ends a sentence around an address rather than the address itself. */
export const URL_TRAILING_PUNCTUATION = ".,;:!?'";
/** Each closing bracket an address keeps only when the address opened it: "(see https://x.dev/a)". */
export const URL_CLOSERS: Readonly<Record<string, string>> = { ")": "(", "]": "[", "}": "{" };
/** The hosts plain http may reach from a card: this computer, and genuine `.localhost` names under `LOCALHOST_SUFFIX`. */
export const LOOPBACK_HOSTS: readonly string[] = ["localhost", "127.0.0.1", "::1", "[::1]"];
export const LOCALHOST_SUFFIX = ".localhost";

function unmatchedCloser(value: string, open: string, close: string): boolean {
  let depth = 0;
  for (const char of value) {
    if (char === open) depth += 1;
    else if (char === close) depth -= 1;
  }
  return depth < 0;
}

export function trimTrailingUrlPunctuation(raw: string): { url: string; trailing: string } {
  let url = raw;
  let trailing = "";
  while (url.length > 0) {
    const last = url[url.length - 1];
    if (!last) break;
    const opener = URL_CLOSERS[last];
    const strip =
      URL_TRAILING_PUNCTUATION.includes(last) ||
      (opener !== undefined && unmatchedCloser(url, opener, last));
    if (!strip) break;
    url = url.slice(0, -1);
    trailing = last + trailing;
  }
  return { url, trailing };
}

/**
 * Card-link allowlist shared by the markdown renderer and main's
 * open-external gate: any https, plus http loopback and genuine
 * dot-delimited `.localhost` subdomains. javascript:, file:, and other
 * schemes stay closed.
 */
export function isSafeCardHref(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol === "https:") return true;
    if (url.protocol === "http:") {
      const host = url.hostname.toLowerCase();
      return LOOPBACK_HOSTS.includes(host) || host.endsWith(LOCALHOST_SUFFIX);
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * A card's words split at the addresses they write: only an address the safe
 * opener takes is a part of its own, so a link never stands where a press
 * would open nothing. A plain-text body and a thread message use it, and the
 * phone's kit tests replay its split.
 */
export function splitCardBodyUrls(body: string): CardBodyPart[] {
  const parts: CardBodyPart[] = [];
  let cursor = 0;
  for (const match of body.matchAll(URL_RE)) {
    const start = match.index ?? 0;
    const { url } = trimTrailingUrlPunctuation(match[0]);
    if (!url || !isSafeCardHref(addressHref(url))) continue;
    if (start > cursor) {
      parts.push({ type: "text", value: body.slice(cursor, start) });
    }
    parts.push({ type: "url", value: url });
    cursor = start + url.length;
  }
  if (cursor < body.length) {
    parts.push({ type: "text", value: body.slice(cursor) });
  }
  return parts;
}
