import type React from "react";

/**
 * A crewmate's report on the Crewmate tab, drawn from the Markdown models
 * write by default (upstream issue 243). It reads a small subset - headings,
 * bullet and numbered lists, **bold**, `inline code` - and shows everything
 * else, a lone mark included, as the text it was. It builds React elements
 * and never HTML, so a tag in a report stays a word on screen.
 */

type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "text"; text: string };

const HEADING = /^(#{1,6})\s+(\S.*)$/;
const BULLET = /^\s*[-*]\s+(\S.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(\S.*)$/;

export function parseReport(text: string): Block[] {
  const blocks: Block[] = [];
  let prose: string[] = [];
  const endProse = () => {
    if (prose.length) blocks.push({ kind: "text", text: prose.join("\n") });
    prose = [];
  };
  for (const row of text.split("\n")) {
    const heading = HEADING.exec(row);
    const bullet = BULLET.exec(row);
    const numbered = bullet ? null : NUMBERED.exec(row);
    if (heading) {
      endProse();
      blocks.push({ kind: "heading", level: (heading[1] ?? "").length, text: heading[2] ?? "" });
    } else if (bullet || numbered) {
      endProse();
      const ordered = numbered !== null;
      const item = (bullet ?? numbered)?.[1] ?? "";
      const last = blocks[blocks.length - 1];
      if (last?.kind === "list" && last.ordered === ordered) last.items.push(item);
      else blocks.push({ kind: "list", ordered, items: [item] });
    } else {
      prose.push(row);
    }
  }
  endProse();
  return blocks;
}

/** A pair of marks closes only when something sits between them. */
const INLINE = /\*\*(\S(?:[^*]*\S)?)\*\*|`([^`\n]+)`/g;

function inline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let from = 0;
  for (const match of text.matchAll(INLINE)) {
    if (match.index > from) nodes.push(text.slice(from, match.index));
    const key = `${match.index}`;
    nodes.push(
      match[1] === undefined ? (
        <code key={key}>{match[2]}</code>
      ) : (
        <strong key={key}>{match[1]}</strong>
      ),
    );
    from = match.index + match[0].length;
  }
  if (from < text.length) nodes.push(text.slice(from));
  return nodes;
}

export function ReportText({ text }: { text: string }) {
  return (
    <div className="text" data-report-text="">
      {parseReport(text).map((block, at) => {
        const key = `${block.kind}-${at}`;
        if (block.kind === "heading")
          return (
            <div key={key} className="h" data-level={block.level}>
              {inline(block.text)}
            </div>
          );
        if (block.kind === "list") {
          const List = block.ordered ? "ol" : "ul";
          return (
            <List key={key}>
              {block.items.map((item, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a static list that never reorders
                <li key={index}>{inline(item)}</li>
              ))}
            </List>
          );
        }
        return (
          <p key={key} className="p">
            {inline(block.text)}
          </p>
        );
      })}
    </div>
  );
}
