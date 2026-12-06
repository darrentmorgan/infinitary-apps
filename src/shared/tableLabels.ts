import { DomUtils, parseDocument } from "htmlparser2";
import { escapeHtml } from "./cardBodyMarkup";

/**
 * A narrow card stacks each table row (docs/card-authoring.md, "Tables on a
 * narrow card"): the card cannot scroll sideways, so a wide table would be cut
 * off at its edge. Stacking loses the column headers, so this step, run by every
 * reader when it builds the body's markup, names each cell's column in
 * `data-inf-col` and marks the header row `data-inf-head`, which the narrow-card
 * rule shows over each cell's words. The table takes `data-inf-stack`.
 *
 * A table with a spanning cell keeps its columns: a cell's place in its row no
 * longer names its column, so it is left as written.
 */
type Node = {
  type: string;
  name?: string;
  attribs?: Record<string, string>;
  children?: Node[];
  startIndex?: number | null;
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

export function withTableLabels(html: string): string {
  if (!/<table[\s>]/i.test(html)) return html;
  const edits: { at: number; put: string }[] = [];
  const tables = DomUtils.findAll(
    (el) => el.name === "table",
    parseDocument(html, { withStartIndices: true }).children,
  ) as unknown as Node[];
  for (const table of tables) {
    const rows = rowsOf(table);
    const all = rows.flatMap(cellsOf);
    if (
      all.length === 0 ||
      all.some((c) => Number(c.attribs?.colspan ?? 1) > 1 || Number(c.attribs?.rowspan ?? 1) > 1)
    )
      continue;
    edits.push({ at: (table.startIndex ?? 0) + "<table".length, put: " data-inf-stack" });
    const head = rows[0];
    const headCells = head ? cellsOf(head) : [];
    if (!head || headCells.length === 0 || !headCells.every((c) => c.name === "th")) continue;
    edits.push({ at: (head.startIndex ?? 0) + "<tr".length, put: " data-inf-head" });
    const names = headCells.map((c) =>
      DomUtils.textContent(c as never)
        .replace(/\s+/g, " ")
        .trim(),
    );
    for (const row of rows.slice(1))
      cellsOf(row).forEach((cell, i) => {
        if (names[i])
          edits.push({
            at: (cell.startIndex ?? 0) + `<${cell.name}`.length,
            put: ` data-inf-col="${escapeHtml(names[i])}"`,
          });
      });
  }
  edits.sort((a, b) => b.at - a.at);
  let out = html;
  for (const e of edits) out = `${out.slice(0, e.at)}${e.put}${out.slice(e.at)}`;
  return out;
}
