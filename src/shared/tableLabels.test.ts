import { describe, expect, it } from "vitest";
import { cardBodyMarkup } from "./cardBodyMarkup";
import { withTableLabels } from "./tableLabels";

// The captain's request for phone cards: a wide table must show cleanly on a
// narrow card. The table below is the shape of a real answer table (SCR-130's
// two checkouts), written with a header row and a class the author added.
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

  it("stacks a table with no header row without naming columns", () => {
    const out = withTableLabels("<table><tr><td>a</td><td>b</td></tr></table>");
    expect(out).toBe("<table data-inf-stack><tr><td>a</td><td>b</td></tr></table>");
  });

  it("reaches every reader through the card body markup", () => {
    expect(cardBodyMarkup(TABLE).html).toContain('data-inf-col="Path"');
  });
});
