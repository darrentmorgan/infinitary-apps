import type { CrewLine } from "@shared/crewTranscript";
import type { TaskDetail } from "@shared/tasks";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CrewmateLines } from "./CrewmateLines";
import { ReportText } from "./ReportText";

// Source: issue #243, "Show crewmate reports as formatted text".
const html = (text: string) => renderToStaticMarkup(<ReportText text={text} />);

describe("a crewmate report's text", () => {
  it("shows headings, bold, inline code and lists without their marks", () => {
    const out = html(
      "### Verified\nRan **pnpm check** and `vitest`.\n\n- first\n- second\n1. one\n2. two",
    );
    expect(out).toContain("<strong>pnpm check</strong>");
    expect(out).toContain("<code>vitest</code>");
    expect(out).toContain("<ul><li>first</li><li>second</li></ul>");
    expect(out).toContain('<ol start="1"><li>one</li><li>two</li></ol>');
    expect(out).toContain(">Verified</div>");
    expect(out).not.toMatch(/\*\*|`|###|- first/);
  });

  it("keeps a lone mark and a tag as the text they were", () => {
    const out = html("a ** b `c and <script>x</script>");
    expect(out).toContain("a ** b `c and &lt;script&gt;x&lt;/script&gt;");
    expect(out).not.toContain("<script>");
  });

  it("keeps plain prose and its line breaks as they were", () => {
    const out = html("Done.\nSee | a | b |\n[link](x)");
    expect(out).toContain("Done.\nSee | a | b |\n[link](x)");
  });

  it("splits paragraphs on a blank line and draws no empty block", () => {
    const out = html("## Intent\n\nOne.\n\n\nTwo.\n\n- a");
    expect(out.match(/<p /g)).toHaveLength(2);
    expect(out).not.toContain('<p class="p"></p>');
    expect(out).toContain('<p class="p">One.</p>');
  });

  it("numbers a list from where it starts", () => {
    expect(html("Steps:\n3. third\n4. fourth")).toContain('<ol start="3"><li>third</li>');
  });

  it("reads Windows line endings the same as Unix ones", () => {
    const out = html("### Done\r\n- **a**\r\n- `b`\r\n");
    expect(out).toContain(">Done</div>");
    expect(out).toContain("<ul><li><strong>a</strong></li><li><code>b</code></li></ul>");
    expect(out).not.toContain("\r");
  });

  it("does not turn a run of asterisks into bold", () => {
    expect(html("*****")).toContain("*****");
    expect(html("*****")).not.toContain("<strong>");
    expect(html("***word***")).not.toContain("<strong></strong>");
  });
});

describe("the Crewmate tab's opened report", () => {
  const report: CrewLine = {
    kind: "report",
    id: "r1",
    at: 1,
    summary: "Fixed it",
    text: "Fixed it\n\n- **one** change",
  };
  const draw = (opened: string[]) =>
    renderToStaticMarkup(
      <CrewmateLines
        taskId="t1"
        detail={{ id: "t1", cards: [] } as unknown as TaskDetail}
        facts={null}
        lines={[report]}
        earlier={0}
        running={new Set()}
        live=""
        opened={new Set(opened)}
        onStage={new Set()}
        onToggle={() => {}}
        onShowCard={() => {}}
        onOpenChange={() => {}}
        log={{ current: null }}
        atEnd={() => true}
      />,
    );

  it("draws the whole text as formatted text once opened", () => {
    expect(draw(["r1"])).toContain("<li><strong>one</strong> change</li>");
  });

  it("shows only the headline while folded", () => {
    expect(draw([])).not.toContain("<strong>");
  });
});
