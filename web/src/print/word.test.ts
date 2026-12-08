// SPDX-License-Identifier: AGPL-3.0-or-later
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { noteHtml, wordFile, type Rasterise } from "./word";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/** Each picture as a 1×1 PNG, 300 by 150, named by what it was. */
const drawn: Rasterise = async (element) => ({ src: PNG, width: 300, height: 150, alt: element.tagName.toLowerCase() });

function note(html: string) {
  document.body.innerHTML = `<div data-note-scroller>${html}</div>`;
  return document.querySelector<HTMLElement>("[data-note-scroller]")!;
}

const parse = (html: string) => new DOMParser().parseFromString(`<body>${html}</body>`, "text/html").body;

describe("noteHtml", () => {
  it("leaves out what does nothing on paper, as print does, and keeps the buttons whose words are the note's", async () => {
    const html = await noteHtml(
      note(`
        <h1>Plan</h1>
        <p>Read <button type="button" data-print="keep">#idea</button> and <button type="button" aria-label="Copy">Copy</button>.</p>
        <p class="print:hidden">Only on screen</p>
        <p hidden>Hidden</p>
        <h2 class="sr-only">For screen readers</h2>
        <span class="katex"><span class="katex-mathml"><math><mi>x</mi></math></span><span class="katex-html" aria-hidden="true">x drawn</span></span>
        <input type="text" value="field"><select><option>pick</option></select><textarea>typed</textarea>
        <div data-word-skip><p>Properties</p></div>`),
      drawn,
    );
    const body = parse(html);
    expect(body.textContent).toContain("Plan");
    expect(body.textContent).toContain("#idea");
    expect(body.textContent).not.toMatch(/Copy|Only on screen|Hidden|For screen readers|x drawn|field|pick|typed|Properties/);
    expect(body.querySelector("button")).toBeNull();
    expect(body.querySelector("math")).not.toBeNull();
  });

  it("writes a task's box as a checkbox, ticked as it is", async () => {
    const html = await noteHtml(
      note(`<ul><li class="k-task"><button type="button" role="checkbox" aria-checked="true" aria-label="Done"><span></span></button><div><p>Done</p></div></li>
            <li class="k-task"><button type="button" role="checkbox" aria-checked="false" aria-label="Open"></button><div>Open</div></li></ul>`),
      drawn,
    );
    const boxes = [...parse(html).querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes.map((b) => b.hasAttribute("checked"))).toEqual([true, false]);
    // On the checkbox's line, not a paragraph of its own.
    expect([...parse(html).querySelectorAll("li")].map((li) => li.innerHTML.replace(/\s+/g, " ").trim())).toEqual(['<input type="checkbox" checked=""> Done', '<input type="checkbox"> Open']);
  });

  it("turns a callout into a shaded block with its title in bold, folded or not", async () => {
    const html = await noteHtml(
      note(`<aside data-callout="warning"><p data-callout-title="true"><svg class="lucide" width="16" height="16"></svg><span>Mind the gap</span></p><p>Body</p></aside>
            <details data-callout="tip"><summary><span data-callout-title="true">Folded</span></summary><p>Inside</p></details>`),
      drawn,
    );
    const body = parse(html);
    const boxes = [...body.querySelectorAll(".k-word-callout")];
    expect(boxes).toHaveLength(2);
    expect(boxes.map((b) => b.querySelector("p > b")?.textContent)).toEqual(["Mind the gap", "Folded"]);
    expect(boxes[1].textContent).toContain("Inside");
    expect(body.querySelector("details, summary, svg")).toBeNull();
  });

  it("draws diagrams, charts and pictures as PNG, and leaves out icons", async () => {
    const html = await noteHtml(
      note(`<div data-diagram><svg width="400" height="200"><svg width="10" height="10"></svg></svg></div>
            <div role="img" aria-label="Sales"><svg aria-hidden="true" width="400" height="300"></svg></div>
            <img src="blob:x" alt="shot"><canvas></canvas>
            <button type="button"><svg class="lucide"></svg></button>`),
      drawn,
    );
    const images = [...parse(html).querySelectorAll("img")];
    expect(images.map((i) => i.getAttribute("alt"))).toEqual(["svg", "svg", "img", "canvas"]);
    expect(images.every((i) => i.getAttribute("src") === PNG && i.getAttribute("width") === "300")).toBe(true);
  });

  it("says what a picture was where it can't be drawn", async () => {
    const html = await noteHtml(note(`<p>See <img src="blob:x" alt="the plan"></p>`), async () => null);
    expect(parse(html).textContent).toContain("[the plan]");
  });

  it("starts a manuscript's chapter on a new page", async () => {
    const html = await noteHtml(note(`<section class="print:break-before-page"><h1>Two</h1></section>`), drawn);
    expect(parse(html).querySelector("section")!.getAttribute("style")).toContain("break-before: page");
  });
});

function documentXml(file: Uint8Array) {
  const parts = unzipSync(file);
  return { document: strFromU8(parts["word/document.xml"]), footnotes: strFromU8(parts["word/footnotes.xml"]), core: strFromU8(parts["docProps/core.xml"]) };
}

describe("wordFile", () => {
  const bytes = async (html: string, letter = false) => new Uint8Array(await (await wordFile(html, "Plan", letter)).arrayBuffer());

  it("writes headings, quotes and lists in Word's own styles, and the title into the document's properties", async () => {
    const { document, core } = documentXml(await bytes("<h1>Plan</h1><h2>Goals</h2><blockquote><p>Said</p></blockquote><ul><li>One</li></ul>"));
    expect(document).toContain('<w:pStyle w:val="Heading1"/>');
    expect(document).toContain('<w:pStyle w:val="Heading2"/>');
    expect(document).toContain('<w:pStyle w:val="Quote"/>');
    expect(document).toContain('<w:pStyle w:val="ListParagraph"/>');
    expect(core).toContain("<dc:title>Plan</dc:title>");
  });

  it("makes maths a Word equation, footnotes Word's footnotes, checkboxes Word's checkboxes", async () => {
    const { document, footnotes } = documentXml(
      await bytes(
        `<p>Area <math><mi>π</mi><msup><mi>r</mi><mn>2</mn></msup></math><sup><a href="#user-content-fn-1" data-footnote-ref id="user-content-fnref-1">1</a></sup></p>
         <ul><li><input type="checkbox" checked> Done</li></ul>
         <section data-footnotes><ol><li id="user-content-fn-1"><p>Euclid. <a href="#user-content-fnref-1" data-footnote-backref>↩</a></p></li></ol></section>`,
      ),
    );
    expect(document).toContain("<m:oMath>");
    expect(document).toContain("<m:sSup>");
    expect(document).toContain('<w:footnoteReference w:id="1"/>');
    expect(footnotes).toContain("Euclid.");
    expect(document).toContain("<w14:checkbox>");
  });

  it("shades code and callouts, and sets code in a monospace font", async () => {
    const { document } = documentXml(await bytes('<pre><code>let x = 1;</code></pre><div class="k-word-callout"><p><b>Tip</b></p><p>Body</p></div>'));
    expect(document.match(/<w:shd [^>]*w:fill="F2F2F2"/g)).toHaveLength(3);
    expect(document).toContain('w:ascii="Courier New"');
  });

  it("embeds pictures and starts chapters on new pages", async () => {
    const { document } = documentXml(await bytes(`<p><img src="${PNG}" width="300" height="150" alt="chart"></p><section style="break-before: page"><h1>Two</h1></section>`));
    expect(document).toContain("<w:drawing>");
    expect(document).toContain("<w:pageBreakBefore/>");
  });

  it("is A4, or US Letter where asked", async () => {
    expect(documentXml(await bytes("<p>x</p>")).document).toContain('<w:pgSz w:w="11906" w:h="16838"');
    expect(documentXml(await bytes("<p>x</p>", true)).document).toContain('<w:pgSz w:w="12240" w:h="15840"');
  });
});
