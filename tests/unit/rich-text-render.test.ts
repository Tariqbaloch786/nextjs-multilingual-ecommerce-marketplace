import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RichText } from "@/components/RichText";
import { parseRichText, safeRichTextHref } from "@/lib/rich-text";

/** The storefront renderer's HTML for a stored description. */
const render = (text: string) => renderToStaticMarkup(createElement(RichText, { text }));

/** Every href in the markup. */
const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]);

/** The real tags of the markup (escaped text such as "&lt;img" is not a tag). */
const tags = (html: string) => [...html.matchAll(/<[^>]*>/g)].map((match) => match[0]);
const ALLOWED_TAG = /^<\/?(div|p|strong|em|a|h[2-6]|ul|ol|li)(\s|>)/;

// Text that could have been stored before the editor validated links (imports, old rows, direct DB edits).
const HOSTILE = [
  "<script>alert(1)</script>",
  "<img src=x onerror=alert(1)>",
  '<a href="javascript:alert(1)">x</a>',
  "[click](javascript:alert(1))",
  "[click](JaVaScRiPt:alert(1))",
  "[click](javascript:void)",
  "[click](JAVASCRIPT:void)",
  "[click](java\tscript:alert(1))",
  "[click](javascript&colon;alert(1))",
  "[click](%6a%61%76%61script:alert(1))",
  "[click](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)",
  "[click](vbscript:msgbox(1))",
  "[click](//evil.example/x)",
  "[click](/\\evil.example)",
  '[click](https://ok.example/"onmouseover="alert(1))',
  "[click](https://ok.example/<script>)",
  "[click](\u0000javascript:alert(1))",
  "**[bold link](javascript:alert(1))**",
  "&lt;script&gt;alert(1)&lt;/script&gt;",
  "</div><script>alert(1)</script>",
];

describe("RichText render path", () => {
  it.each(HOSTILE)("never emits markup or script URLs: %s", (text) => {
    const html = render(text);
    for (const tag of tags(html)) {
      expect(tag).toMatch(ALLOWED_TAG);
      expect(tag).not.toMatch(/\son[a-z]+=/i);
    }
    for (const href of hrefs(html)) {
      expect(href).toMatch(/^(https?:\/\/|\/(?!\/)|#)/);
      expect(href).not.toMatch(/javascript|vbscript|data:/i);
    }
  });

  it("keeps raw HTML as visible, escaped text", () => {
    expect(render("<b>hi</b> & <i>you</i>")).toBe('<div><p class="leading-relaxed">&lt;b&gt;hi&lt;/b&gt; &amp; &lt;i&gt;you&lt;/i&gt;</p></div>');
  });

  it("renders the label of a rejected link as plain text", () => {
    expect(render("[click me](javascript:void)")).toBe('<div><p class="leading-relaxed">click me</p></div>');
    expect(render("[click me](data:text/html,x)")).toBe('<div><p class="leading-relaxed">click me</p></div>');
  });

  it("still renders safe links (absolute ones in a new tab, all with rel)", () => {
    const html = render("[site](https://example.com/a?b=1) and [specs](#specs) and [p](/p/x)");
    expect(hrefs(html)).toEqual(["https://example.com/a?b=1", "#specs", "/p/x"]);
    expect(html.match(/rel="nofollow ugc noopener"/g)).toHaveLength(3);
    expect(html.match(/target="_blank"/g)).toHaveLength(1);
  });

  it("re-validates hrefs at render time even when handed an unsafe AST", () => {
    // parseRichText never produces this, but the renderer must not trust it either.
    const doc = parseRichText("[x](https://example.com)");
    const block = doc.blocks[0];
    if (block.type !== "paragraph" || block.children[0]?.type !== "link") throw new Error("unexpected parse");
    block.children[0].href = "javascript:alert(1)";
    expect(safeRichTextHref(block.children[0].href)).toBeNull();
  });

  it("parses plain stored text exactly as before", () => {
    expect(render("First paragraph.\n\nSecond one.")).toBe('<div><p class="leading-relaxed">First paragraph.</p><p class="leading-relaxed">Second one.</p></div>');
  });
});
