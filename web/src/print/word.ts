// SPDX-License-Identifier: AGPL-3.0-or-later
// Export as Word (ADR 0142): the note as print draws it, read from the page into plain HTML, and turned into a .docx by
// docx's own HTML reader, which writes headings, lists, quotes and footnotes in Word's own styles and maths as Word's
// equations. Loaded only when asked for: docx stays out of the app's first load.
import { Document, Packer } from "docx";
import { htmlToContent } from "docx/html";

/** A picture drawn as PNG (a data URL) at its size on the page in CSS pixels, or null where it couldn't be. */
export type Picture = { src: string; width: number; height: number; alt?: string } | null;
export type Rasterise = (element: Element) => Promise<Picture>;

/**
 * What does nothing on paper, as print's CSS (index.css) leaves out: controls (a button whose words are the note's says
 * so with data-print="keep", a task's box is written as a checkbox), what print hides, what only screen readers or only
 * the screen read (KaTeX's drawing: its MathML is the maths), icons, and the note's properties.
 */
const DROPPED = [
  'button:not([role="checkbox"], [data-print="keep"])',
  'input:not([type="checkbox"])',
  "select",
  "textarea",
  "[hidden]",
  ".sr-only",
  '[class~="print:hidden"]',
  '[aria-hidden="true"]:not(svg)',
  "svg.lucide",
  "script",
  "style",
  "template",
  "[data-word-skip]",
].join(", ");

/** Smaller than this either way, an SVG is an icon, not a drawing. */
const ICON = 24;
const SHADE = "#F2F2F2";
const STYLESHEET = `pre, .k-word-callout p, .k-word-callout li, .k-word-callout pre { background-color: ${SHADE}; } li.k-task { list-style-type: none; }`;

/**
 * The note (marked and drawn by print's `whileDrawn`) as HTML for docx: a copy without what print leaves out, its
 * diagrams, charts and pictures as PNGs, its tasks as checkboxes, its callouts as shaded blocks with their titles in bold.
 */
export async function noteHtml(root: HTMLElement, rasterise: Rasterise = toPng): Promise<string> {
  const copy = root.cloneNode(true) as HTMLElement;
  // The copy's pictures stand where the page's do, in the same order: each is drawn from the page's, which has a size.
  const live = [...root.querySelectorAll("svg, canvas, img")];
  const copied = [...copy.querySelectorAll("svg, canvas, img")];
  for (const [i, element] of live.entries()) {
    if (element.closest(DROPPED) || element.parentElement?.closest("svg")) continue;
    const box = element.getBoundingClientRect();
    if (element.tagName.toLowerCase() === "svg" && box.width > 0 && box.width < ICON && box.height < ICON) continue;
    const picture = await rasterise(element).catch(() => null);
    copied[i].replaceWith(picture ? image(picture, element) : missing(element));
  }
  copy.querySelectorAll(DROPPED).forEach((e) => e.remove());
  copy.querySelectorAll("svg").forEach((e) => e.remove());

  copy.querySelectorAll('button[role="checkbox"]').forEach((box) => {
    const input = document.createElement("input");
    input.type = "checkbox";
    if (box.getAttribute("aria-checked") === "true") input.setAttribute("checked", "");
    box.replaceWith(input, " ");
  });
  // A task's text sits in a box of its own beside the checkbox, often in a paragraph: on the checkbox's line in Word.
  copy.querySelectorAll(".k-task > div").forEach((text) => {
    const first = text.firstElementChild;
    if (first?.tagName === "P") first.replaceWith(...first.childNodes);
    text.replaceWith(...text.childNodes);
  });
  copy.querySelectorAll('button[data-print="keep"]').forEach((button) => button.replaceWith(...button.childNodes));

  copy.querySelectorAll("[data-callout]").forEach((callout) => {
    const box = document.createElement("div");
    box.className = "k-word-callout";
    const title = callout.querySelector(":scope > summary") ?? callout.querySelector("[data-callout-title]");
    if (title) {
      const p = document.createElement("p");
      const bold = document.createElement("b");
      bold.textContent = (title.textContent ?? "").trim();
      p.append(bold);
      title.replaceWith(p);
    }
    box.append(...callout.childNodes);
    callout.replaceWith(box);
  });
  // Folds print open: their content is the note's.
  copy.querySelectorAll("details, summary").forEach((e) => {
    const div = document.createElement("div");
    div.append(...e.childNodes);
    e.replaceWith(div);
  });
  copy.querySelectorAll('[class~="print:break-before-page"]').forEach((e) => e.setAttribute("style", "break-before: page"));
  return copy.innerHTML;
}

function image(picture: NonNullable<Picture>, from: Element) {
  const img = document.createElement("img");
  img.src = picture.src;
  img.width = picture.width;
  img.height = picture.height;
  img.alt = picture.alt ?? nameOf(from);
  return img;
}

/** Where a picture can't be drawn (an SVG with HTML in it taints the canvas): its name, in brackets. */
function missing(from: Element) {
  const name = nameOf(from);
  return document.createTextNode(name ? `[${name}]` : "");
}

const nameOf = (e: Element) => e.getAttribute("alt") ?? e.getAttribute("aria-label") ?? e.closest("[aria-label]")?.getAttribute("aria-label") ?? "";

/** A picture Word reads as it is, already in the page as a data URL. */
const PASSED = /^data:image\/(png|jpeg|gif)[;,]/;
/** Above this, a picture drawn to PNG is a photo: JPEG keeps it small. */
const PHOTO_BYTES = 1_500_000;

function loaded(src: string) {
  const img = new Image();
  img.src = src;
  return img.decode().then(() => img);
}

/**
 * A picture of the page as PNG at twice its size there: charts and diagrams (SVG drawn in the page, or as a picture
 * of an SVG), canvases, and pictures, no larger than they are. Nothing is fetched: the page's policy lets it fetch
 * from its own server only, and every picture here is already drawn.
 */
async function toPng(element: Element): Promise<Picture> {
  const box = element.getBoundingClientRect();
  if (box.width < 1 || box.height < 1) return null;
  const size = { width: Math.round(box.width), height: Math.round(box.height) };
  let source: CanvasImageSource = element as HTMLCanvasElement;
  let scale = 2;
  let drop = () => {};
  if (element instanceof HTMLImageElement) {
    const src = element.currentSrc || element.src;
    if (PASSED.test(src)) return { src, ...size };
    await element.decode().catch(() => {});
    source = element;
    // A photo is not drawn larger than it is; an SVG is drawn at any size.
    if (!src.startsWith("data:image/svg") && element.naturalWidth > 0) scale = Math.min(2, element.naturalWidth / box.width);
  } else if (element instanceof SVGSVGElement) {
    const svg = element.cloneNode(true) as SVGSVGElement;
    svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    svg.setAttribute("width", String(box.width));
    svg.setAttribute("height", String(box.height));
    // What the page gave it through CSS: its colour (for currentColor) and font.
    const style = getComputedStyle(element);
    svg.style.color = style.color;
    svg.style.fontFamily = style.fontFamily;
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" }));
    drop = () => URL.revokeObjectURL(url);
    source = await loaded(url).catch((e) => (drop(), Promise.reject(e)));
  }
  try {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(box.width * scale));
    canvas.height = Math.max(1, Math.round(box.height * scale));
    const context = canvas.getContext("2d")!;
    // White behind a transparent picture: Word on a dark page would show the page through it.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL("image/png");
    return { src: png.length > PHOTO_BYTES ? canvas.toDataURL("image/jpeg", 0.9) : png, ...size };
  } finally {
    drop();
  }
}

/** Page sizes in twentieths of a point, and the text's width on them in CSS pixels (docx's margins: an inch a side). */
const PAGES = {
  a4: { width: 11906, height: 16838 },
  letter: { width: 12240, height: 15840 },
};

/** The .docx: `html` (from `noteHtml`) on A4, or US Letter, titled `title` in its properties. */
export async function wordFile(html: string, title: string, letter: boolean): Promise<Blob> {
  const page = PAGES[letter ? "letter" : "a4"];
  const children = htmlToContent(html, {
    stylesheet: STYLESHEET,
    styleMap: { "blockquote p": "Quote" },
    baseUrl: `${location.origin}/`,
    maxImageWidth: Math.floor((page.width - 2 * 1440) / 15),
  });
  const doc = new Document({
    title,
    // Word's own defaults for a new document (Calibri 11, 8 pt after a paragraph), which docx leaves
    // unset, and Word's own Quote, which docx's styles lack: a publisher's template restyles both.
    styles: {
      default: { document: { run: { font: "Calibri", size: 22 }, paragraph: { spacing: { after: 160 } } } },
      paragraphStyles: [{ id: "Quote", name: "Quote", basedOn: "Normal", next: "Normal", quickFormat: true, run: { italics: true } }],
    },
    sections: [{ properties: { page: { size: page } }, children: [...children] }],
  });
  return Packer.toBlob(doc);
}
