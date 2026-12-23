import { describe, expect, it } from "bun:test";
import { standaloneHtml } from "./html";

describe("the exported page", () => {
  it("keeps whatever the transcript says inside its data", () => {
    // An open comment and an open script would swallow the rest of the page.
    const data = { title: "</script><!--<script>", words: ["a < b", "\u2028"] };
    const html = standaloneHtml(data.title, JSON.stringify(data), "", "");
    const json = html.split('id="takeone-data">')[1]?.split("</script>")[0] ?? "";
    expect(json).not.toContain("<");
    expect(JSON.parse(json)).toEqual(data);
    expect(html).toContain("<title>&lt;/script&gt;&lt;!--&lt;script&gt;</title>");
  });
});
