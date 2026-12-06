import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReportText } from "./ReportText";

// Source: upstream issue 243, "Show crewmate reports as formatted text".
const html = (text: string) => renderToStaticMarkup(<ReportText text={text} />);

describe("a crewmate report's text", () => {
  it("shows headings, bold, inline code and lists without their marks", () => {
    const out = html(
      "### Verified\nRan **pnpm check** and `vitest`.\n\n- first\n- second\n1. one\n2. two",
    );
    expect(out).toContain("<strong>pnpm check</strong>");
    expect(out).toContain("<code>vitest</code>");
    expect(out).toContain("<ul><li>first</li><li>second</li></ul>");
    expect(out).toContain("<ol><li>one</li><li>two</li></ol>");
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
});
