import { describe, expect, it } from "vitest";
import { cardBodyMarkup } from "./cardBodyMarkup";
import { withTableLabels } from "./tableLabels";

// The captain's request for phone cards (INA-40's approved plan): a wide table
// must show cleanly on a narrow card, naming each cell's column. The table below
// is the shape of a real answer table, two checkouts of one repository, written
// with a header row and a class the author added.
const TABLE = `<table class="inf-grid"><tr><th>Where</th><th>Path</th><th>Kind</th></tr>
<tr><td>Main</td><td><code>~/developer/github.com/owner/repo</code></td><td>Full clone &amp; origin</td></tr>
<tr><td>Worktree</td><td>.../repo/.claude/worktrees/ci-fix</td><td>Worktree</td></tr></table>`;

describe("table labels for a narrow card", () => {
  it("names each cell's column from the header row, marks the header and the table", () => {
    const out = withTableLabels(TABLE);
    expect(out).toContain('<table data-inf-stack class="inf-grid">');
    expect(out).toContain("<tr data-inf-head><th>Where</th>");
    expect(out).toContain('<td data-inf-col="Where">Main</td>');
    expect(out).toContain('<td data-inf-col="Path"><code>');
    expect(out).toContain('<td data-inf-col="Kind">Worktree</td>');
  });

  it("escapes a heading with markup in its words", () => {
    const out = withTableLabels(
      `<table><tr><th>A "quoted" <b>&amp;</b></th></tr><tr><td>x</td></tr></table>`,
    );
    expect(out).toContain('<td data-inf-col="A &quot;quoted&quot; &amp;">x</td>');
  });

  it("leaves a table with a spanning cell as written", () => {
    const spanning = `<table><tr><th>A</th><th>B</th></tr><tr><td colspan="2">both</td></tr></table>`;
    expect(withTableLabels(spanning)).toBe(spanning);
  });

  it("leaves a table with no header row as written", () => {
    const keyValue = "<table><tr><td>Key</td><td>words</td></tr></table>";
    expect(withTableLabels(keyValue)).toBe(keyValue);
  });

  it("reads a first row in a thead as the header, whatever its cells", () => {
    const out = withTableLabels(
      "<table><thead><tr><td>Name</td><td>Size</td></tr></thead><tbody><tr><td>a</td><td>1</td></tr></tbody></table>",
    );
    expect(out).toContain("<tr data-inf-head><td>Name</td>");
    expect(out).toContain('<td data-inf-col="Size">1</td>');
  });

  it("reads a first row with an empty corner cell as the header", () => {
    const out = withTableLabels(
      "<table><tr><td></td><th>Size</th></tr><tr><th>a</th><td>1</td></tr></table>",
    );
    expect(out).toContain("<tr data-inf-head><td></td>");
    expect(out).toContain('<td data-inf-col="Size">1</td>');
  });

  it("names the columns of a tradeoff table written with td cells and says each level in words", () => {
    const out = withTableLabels(
      `<table data-inf-tradeoff><tr><td></td><td>Speed</td></tr><tr data-inf-option="a"><td>A</td><td data-inf-level="high">fast</td></tr><tr data-inf-option="b"><td>B</td><td data-inf-level="low">slow</td></tr></table>`,
    );
    expect(out).toContain(
      '<td data-inf-level-word="High" data-inf-level-high data-inf-col="Speed" data-inf-level="high">fast</td>',
    );
    expect(out).toContain(
      '<td data-inf-level-word="Low" data-inf-col="Speed" data-inf-level="low">slow</td>',
    );
  });

  it("does not mark a table twice", () => {
    const once = withTableLabels(TABLE);
    expect(withTableLabels(once)).toBe(once);
  });

  it("reaches every reader through the card body markup", () => {
    expect(cardBodyMarkup(TABLE).html).toContain('data-inf-col="Path"');
  });
});
