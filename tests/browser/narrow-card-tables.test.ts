import { cardBodyMarkup } from "@shared/cardBodyMarkup";
import { FRAME_BRIDGE_VERSION } from "@shared/plugins/bridge";
import { frameCsp } from "@shared/plugins/containment";
import { buildFrameDocument } from "@shared/plugins/frameDocument";
import { expect, test } from "vitest";
import { commands } from "vitest/browser";
import { phoneTextRule } from "../../ios/Infinitary/CardRuntime/textSize";
import { cardStylesheet } from "../../src/renderer/src/cards/prototypeSrcdoc";

/**
 * Upstream issue #554 ("iPhone: wide tables and figures in cards cannot scroll sideways") and the captain's ask to fix
 * the phone's card display: on a card 480 px or narrower a wide table stacks, and a tradeoff question's boxes show their
 * radio circle. The card's real markup step and stylesheet, with the phone's own text rule, in a sandboxed frame as the
 * phone's card page draws it, at an iPhone's card width and above the narrow limit.
 */

const PATH = "~/projects/example-service/.worktrees/feature-branch-with-a-long-name/src/components";

const WIDE = `<table class="inf-grid">
<tr><th>Checkout</th><th>Path</th><th>Branch</th><th>Head</th><th>Remote</th><th>Status</th><th>Notes</th></tr>
<tr><td>Main</td><td><code>${PATH}</code></td><td>main</td><td>1a2b3c4</td><td>origin/main</td><td>in sync</td><td>The only full clone</td></tr>
<tr><td>Worktree</td><td><code>${PATH}/second</code></td><td>fix/example</td><td>5d6e7f8</td><td>origin/fix/example</td><td>ahead 2</td><td>A worktree of the same repository</td></tr>
</table>`;

const UNHEADED = `<table><tr><td>Key</td><td>${PATH}</td></tr><tr><td>Other key</td><td>${PATH}/second</td></tr></table>`;

const QUESTION = `<fieldset><legend>How much should the notes cover?</legend>
<label><input type="radio" name="breadth" value="map"> Map only: where the notes are</label>
<label><input type="radio" name="breadth" value="systems" data-inf-recommended> Map, systems and routines</label>
<label><input type="radio" name="breadth" value="all"> Everything, with people and projects</label>
<label><input type="radio" name="breadth" value="something-else" data-inf-write-in> Something else</label>
<table data-inf-tradeoff>
<tr><td></td><td>Stays accurate</td><td>Answers without a lookup</td></tr>
<tr data-inf-option="map"><td>Map only</td><td data-inf-level="high">few facts to age</td><td data-inf-level="low">needs a lookup</td></tr>
<tr data-inf-option="systems"><td>Map and systems</td><td data-inf-level="medium">some facts age</td><td data-inf-level="medium">common answers</td></tr>
<tr data-inf-option="all"><td>Everything</td><td data-inf-level="low">many facts age</td><td data-inf-level="high">most answers</td></tr>
</table></fieldset>`;

const FRAME = "narrow-card-tables";

type Answers = { type: string; answers?: { name?: string; value?: unknown }[] };
let heard: Answers[] = [];

function mount(html: string, width: number): void {
  heard = [];
  const frame = document.createElement("iframe");
  frame.name = FRAME;
  frame.setAttribute("sandbox", "allow-scripts");
  frame.style.cssText = `width:${width}px;height:900px;border:0`;
  addEventListener("message", (event) => {
    const data = event.data as { type?: string; document?: string };
    if (event.source !== frame.contentWindow) return;
    heard.push(event.data as Answers);
    if (data.type !== "ready") return;
    // The form reading is what turns a tap on a box into an answer.
    frame.contentWindow?.postMessage(
      { fm: FRAME_BRIDGE_VERSION, type: "form", fill: [], readOnly: false },
      "*",
    );
    frame.contentWindow?.postMessage(
      { fm: FRAME_BRIDGE_VERSION, type: "initialize", document: data.document },
      "*",
    );
  });
  frame.srcdoc = buildFrameDocument({
    csp: frameCsp([]),
    theme: "dark",
    style: `${cardStylesheet()}${phoneTextRule(17 / 14)}`,
    html: cardBodyMarkup(html).html,
  });
  document.body.replaceChildren(frame);
}

type Table = { display: string; headDisplay: string; past: number; labels: string[]; edge: string };

/** How the first table draws: its display, its header row, how far anything runs past the frame, and each cell's label. */
function readTable(): Promise<Table> {
  return commands.evaluateInFrame(
    FRAME,
    (() => {
      const table = document.querySelector("table") as HTMLElement;
      const head = table.querySelector("tr[data-inf-head]");
      const right = Math.max(
        ...[...document.querySelectorAll("table, table *")].map(
          (el) => el.getBoundingClientRect().right,
        ),
      );
      const rows = [...table.querySelectorAll("tr")];
      const last = rows[rows.length - 1] as HTMLElement;
      return {
        display: getComputedStyle(table).display,
        headDisplay: head ? getComputedStyle(head).display : "none-marked",
        past: Math.max(0, Math.round(right - document.documentElement.clientWidth)),
        labels: [...table.querySelectorAll("td")]
          .slice(0, 7)
          .map((cell) => getComputedStyle(cell, "::before").content),
        edge: getComputedStyle(last).borderBottomWidth,
      };
    }).toString(),
  ) as Promise<Table>;
}

test("a wide table on an iPhone-width card stacks, names each cell's column and runs past nothing", async () => {
  mount(WIDE, 338);
  await expect.poll(async () => (await readTable()).display).toBe("block");
  const table = await readTable();
  expect(table.past).toBe(0);
  expect(table.headDisplay).toBe("none");
  // The first cell is the row's title; the other six show their column.
  expect(table.labels).toEqual(
    ["none", "Path", "Branch", "Head", "Remote", "Status", "Notes"].map((label) =>
      label === "none" ? "none" : `"${label}"`,
    ),
  );
  expect(table.edge).toBe("0px");
});

test("above the narrow limit the same table keeps its columns and its header row", async () => {
  mount(WIDE, 700);
  await expect.poll(async () => (await readTable()).display).not.toBe("block");
  expect((await readTable()).headDisplay).not.toBe("none");
});

test("a table with no header row is left as written on a narrow card", async () => {
  mount(UNHEADED, 338);
  await expect.poll(async () => (await readTable()).display).toBe("table");
});

/** The ring of the option mark `option`: its size, and the edges of its ring and its box. */
function readRing(option: string): Promise<{ ring: string; ringEdge: string; boxEdge: string }> {
  return commands.evaluateInFrame(
    FRAME,
    ((value: string) => {
      const mark = document.querySelector(`[data-inf-tradeoff-pick="${value}"]`) as HTMLElement;
      const ring = mark.querySelector("[data-inf-tradeoff-ring]") as HTMLElement;
      const styles = getComputedStyle(ring);
      return {
        ring: `${styles.display} ${styles.width} ${styles.height}`,
        ringEdge: styles.borderTopColor,
        boxEdge: getComputedStyle(mark).borderTopColor,
      };
    }).toString(),
    option,
  ) as Promise<{ ring: string; ringEdge: string; boxEdge: string }>;
}

test("a tradeoff question on a narrow card shows each box's radio circle, an unpicked box in a brighter edge than the recommended one", async () => {
  mount(QUESTION, 338);
  await expect.poll(async () => (await readRing("map")).ring).toBe("inline-block 13px 13px");
  expect((await readRing("all")).ring).toBe("inline-block 13px 13px");
  const unpicked = await readRing("map");
  const recommended = await readRing("systems");
  expect(unpicked.boxEdge).not.toBe(recommended.boxEdge);
  expect(unpicked.ringEdge).not.toBe(unpicked.boxEdge);
});

type Cell = { display: string; head: string; before: string; after: string; col: string | null };

/** How the folded tradeoff table's cells draw once its fold is open. */
function readFold(): Promise<Cell[]> {
  return commands.evaluateInFrame(
    FRAME,
    (() => {
      (document.querySelector("details[data-inf-tradeoff-table]") as HTMLDetailsElement).open =
        true;
      const table = document.querySelector("details[data-inf-tradeoff-table] table") as HTMLElement;
      const head = table.querySelector("tr[data-inf-head]");
      return [...table.querySelectorAll("td[data-inf-col]")].map((cell) => ({
        display: getComputedStyle(cell).display,
        head: head ? getComputedStyle(head).display : "none-marked",
        before: getComputedStyle(cell, "::before").content,
        after: getComputedStyle(cell, "::after").content,
        col: cell.getAttribute("data-inf-col"),
      }));
    }).toString(),
  ) as Promise<Cell[]>;
}

test("the folded tradeoff table on a narrow card stacks with a column name and a level word on each cell", async () => {
  mount(QUESTION, 338);
  await expect.poll(async () => (await readFold()).length).toBe(6);
  const cells = await readFold();
  expect(cells.map((cell) => cell.display)).toEqual(Array(6).fill("block"));
  expect(cells.every((cell) => cell.head === "none")).toBe(true);
  expect(cells[0]).toMatchObject({
    col: "Stays accurate",
    before: '"Stays accurate"',
    after: '" · High"',
  });
  expect(cells[1]).toMatchObject({
    col: "Answers without a lookup",
    before: '"Answers without a lookup"',
    after: '" · Low"',
  });
});

test("the folded tradeoff table on a wide card keeps its columns and adds no level words", async () => {
  mount(QUESTION, 700);
  await expect.poll(async () => (await readFold()).length).toBe(6);
  const cells = await readFold();
  expect(cells.some((cell) => cell.display === "block")).toBe(false);
  expect(cells.map((cell) => cell.after)).toEqual(Array(6).fill("none"));
});

test("a tap on a tradeoff box picks its option and reports the answer", async () => {
  mount(QUESTION, 338);
  await expect.poll(async () => (await readRing("map")).ring).toBe("inline-block 13px 13px");
  await commands.evaluateInFrame(
    FRAME,
    (() =>
      (document.querySelector('[data-inf-tradeoff-pick="map"]') as HTMLElement).click()).toString(),
  );
  await expect
    .poll(async () =>
      commands.evaluateInFrame(
        FRAME,
        (() =>
          document
            .querySelector('[data-inf-tradeoff-pick="map"]')
            ?.hasAttribute("data-inf-tradeoff-picked")).toString(),
      ),
    )
    .toBe(true);
  await expect
    .poll(() =>
      JSON.stringify(heard.filter((message) => message.type === "answers").pop()?.answers ?? []),
    )
    .toContain('"map"');
});

test("a wide card leaves its tradeoff boxes' ring at the Mac's own size", async () => {
  mount(QUESTION, 700);
  await expect.poll(async () => (await readRing("map")).ring).not.toBe("");
  expect((await readRing("map")).ring).not.toBe("inline-block 13px 13px");
});
