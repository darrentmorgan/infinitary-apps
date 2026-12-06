import { DomUtils, parseDocument } from "htmlparser2";
import { escapeHtml } from "./cardBodyMarkup";
import { hasHook, hookValue } from "./codeNames";
import * as m from "./i18n/messages.generated.ts";

/**
 * A narrow card stacks each table row (docs/card-authoring.md, "Tables on a
 * narrow card"): the card cannot scroll sideways, so a wide table would be cut
 * off at its edge. Stacking loses the column headers, so this step, run by every
 * reader when it builds the body's markup, names each cell's column in
 * `data-inf-col` and marks the header row `data-inf-head`, which the narrow-card
 * rule shows over each cell's words. The table takes `data-inf-stack`.
 *
 * A table with a spanning cell keeps its columns: a cell's place in its row no
 * longer names its column, so it is left as written. So is a table with no
 * header row, which has no column names to show. The header row is the first
 * row of a `thead`, the first row of a `<table data-inf-tradeoff>`, or a first
 * row whose cells are `th` or empty with at least one heading in words, such
 * as the empty corner a tradeoff table starts with. A tradeoff table's level
 * cells also take their level's catalog word in `data-inf-level-word`, which
 * the stylesheet shows after the author's words.
 */
type Node = {
  type: string;
  name?: string;
  attribs?: Record<string, string>;
  children?: Node[];
  startIndex?: number | null;
  parent?: Node | null;
};

const CELLS = new Set(["td", "th"]);
const SECTIONS = new Set(["thead", "tbody", "tfoot"]);

function rowsOf(table: Node): Node[] {
  const rows: Node[] = [];
  for (const child of table.children ?? []) {
    if (child.name === "tr") rows.push(child);
    else if (child.name && SECTIONS.has(child.name))
      for (const row of child.children ?? []) if (row.name === "tr") rows.push(row);
  }
  return rows;
}

const cellsOf = (row: Node): Node[] =>
  (row.children ?? []).filter((c) => c.name && CELLS.has(c.name));

function levelWord(level: string | undefined): string | undefined {
  switch (level?.toLowerCase()) {
    case "high":
      return m.cardTradeoffLevelHigh();
    case "medium":
      return m.cardTradeoffLevelMedium();
    case "low":
      return m.cardTradeoffLevelLow();
    default:
      return undefined;
  }
}

const textOf = (cell: Node): string =>
  DomUtils.textContent(cell as never)
    .replace(/\s+/g, " ")
    .trim();

function headerRow(table: Node, rows: Node[]): Node | undefined {
  const first = rows[0];
  if (!first) return undefined;
  const cells = cellsOf(first);
  if (cells.length === 0) return undefined;
  if (first.parent?.name === "thead" || hasHook(table.attribs, "tradeoff")) return first;
  const headings = cells.every((c) => c.name === "th" || textOf(c) === "");
  return headings && cells.some((c) => c.name === "th" && textOf(c) !== "") ? first : undefined;
}

export function withTableLabels(html: string): string {
  if (!/<table[\s>]/i.test(html)) return html;
  const edits = new Map<number, string>();
  const put = (at: number, text: string) => edits.set(at, (edits.get(at) ?? "") + text);
  const tables = DomUtils.findAll(
    (el) => el.name === "table",
    parseDocument(html, { withStartIndices: true }).children,
  ) as unknown as Node[];
  for (const table of tables) {
    if (table.attribs && Object.hasOwn(table.attribs, "data-inf-stack")) continue;
    const rows = rowsOf(table);
    const all = rows.flatMap(cellsOf);
    if (
      all.length === 0 ||
      all.some((c) => Number(c.attribs?.colspan ?? 1) > 1 || Number(c.attribs?.rowspan ?? 1) > 1)
    )
      continue;
    if (hasHook(table.attribs, "tradeoff"))
      for (const cell of all) {
        const word = levelWord(hookValue(cell.attribs, "level"));
        if (word)
          put(
            (cell.startIndex ?? 0) + `<${cell.name}`.length,
            ` data-inf-level-word="${escapeHtml(word)}"${hookValue(cell.attribs, "level")?.toLowerCase() === "high" ? " data-inf-level-high" : ""}`,
          );
      }
    const head = headerRow(table, rows);
    if (!head) continue;
    put((table.startIndex ?? 0) + "<table".length, " data-inf-stack");
    put((head.startIndex ?? 0) + "<tr".length, " data-inf-head");
    const names = cellsOf(head).map(textOf);
    for (const row of rows) {
      if (row === head) continue;
      cellsOf(row).forEach((cell, i) => {
        if (names[i])
          put(
            (cell.startIndex ?? 0) + `<${cell.name}`.length,
            ` data-inf-col="${escapeHtml(names[i])}"`,
          );
      });
    }
  }
  let out = html;
  for (const [at, text] of [...edits].sort((a, b) => b[0] - a[0]))
    out = `${out.slice(0, at)}${text}${out.slice(at)}`;
  return out;
}
