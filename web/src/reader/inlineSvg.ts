// SPDX-License-Identifier: AGPL-3.0-or-later
// An SVG file drawn in the page itself (inline SVG design, ADR 0095): parsed as XML and rebuilt in the page's document
// from an allowlist, element by element and attribute by attribute. Nothing of the parsed file is adopted, and nothing
// is serialised and parsed again, so what isn't listed here can't reach the page.

const SVG = "http://www.w3.org/2000/svg";
const XLINK = "http://www.w3.org/1999/xlink";

/**
 * More elements than this, every `<use>` counted with what it draws (L10-13), and the file is shown as an image:
 * inline, it is laid out with the note on every change.
 */
export const MAX_ELEMENTS = 10_000;

/**
 * More than this, `<use>` elements counted as above, and the file isn't shown as an image either: the browser expands
 * them there as well, and a small file of nested uses would keep the tab busy for good.
 */
export const MAX_IMAGE_ELEMENTS = 100_000;

/** What `inlineSvg` answers for a file too complex to draw at all. */
export const TOO_COMPLEX = "too-complex";

/** The most a filter primitive's size may ask for (L10-13): beyond these the cost per pixel grows, the picture hardly. */
const FILTER_CAPS: Record<string, number> = { stdDeviation: 100, radius: 100, order: 9, numOctaves: 10 };

/** Drawn, with their content. Every one loads nothing and runs nothing; `image` only with a base64 raster picture. */
const ELEMENTS = new Set([
  "svg", "g", "defs", "symbol", "use", "title", "desc",
  "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "image",
  "text", "tspan", "textPath",
  "linearGradient", "radialGradient", "stop", "pattern", "clipPath", "mask", "marker",
  "filter", "feBlend", "feColorMatrix", "feComponentTransfer", "feFuncR", "feFuncG", "feFuncB", "feFuncA", "feComposite",
  "feConvolveMatrix", "feDiffuseLighting", "feDisplacementMap", "feDistantLight", "feDropShadow", "feFlood", "feGaussianBlur",
  "feMerge", "feMergeNode", "feMorphology", "feOffset", "fePointLight", "feSpecularLighting", "feSpotLight", "feTile", "feTurbulence",
]);

/** Left out, their content kept: the drawing is no place for navigation, and a switch's first child is what shows. */
const UNWRAPPED = new Set(["a", "switch"]);

/** The CSS properties SVG has presentation attributes for: what `style` and `<style>` may set, and attributes too. */
const PRESENTATION = new Set([
  "alignment-baseline", "baseline-shift", "clip-path", "clip-rule", "color", "color-interpolation", "color-interpolation-filters",
  "direction", "display", "dominant-baseline", "fill", "fill-opacity", "fill-rule", "filter", "flood-color", "flood-opacity",
  "font-family", "font-size", "font-size-adjust", "font-stretch", "font-style", "font-variant", "font-weight", "image-rendering",
  "letter-spacing", "lighting-color", "marker-end", "marker-mid", "marker-start", "mask", "opacity", "overflow", "paint-order",
  "shape-rendering", "stop-color", "stop-opacity", "stroke", "stroke-dasharray", "stroke-dashoffset", "stroke-linecap",
  "stroke-linejoin", "stroke-miterlimit", "stroke-opacity", "stroke-width", "text-anchor", "text-decoration", "text-rendering",
  "unicode-bidi", "vector-effect", "visibility", "word-spacing", "writing-mode",
]);

/** Geometry, paint servers, text and filters: attributes only, never CSS. */
const ATTRIBUTES = new Set([
  ...PRESENTATION,
  "id", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "fx", "fy", "fr", "width", "height", "d", "points",
  "pathLength", "transform", "viewBox", "preserveAspectRatio", "dx", "dy", "rotate", "textLength", "lengthAdjust",
  "startOffset", "method", "spacing", "side", "offset", "gradientUnits", "gradientTransform", "spreadMethod",
  "patternUnits", "patternContentUnits", "patternTransform", "clipPathUnits", "maskUnits", "maskContentUnits",
  "markerWidth", "markerHeight", "markerUnits", "refX", "refY", "orient", "filterUnits", "primitiveUnits",
  "in", "in2", "result", "stdDeviation", "mode", "operator", "k1", "k2", "k3", "k4", "values", "type", "tableValues", "slope",
  "intercept", "amplitude", "exponent", "radius", "baseFrequency", "numOctaves", "seed", "stitchTiles", "scale",
  "xChannelSelector", "yChannelSelector", "kernelMatrix", "order", "divisor", "bias", "targetX", "targetY", "edgeMode",
  "preserveAlpha", "surfaceScale", "diffuseConstant", "specularConstant", "specularExponent", "kernelUnitLength",
  "azimuth", "elevation", "z", "pointsAtX", "pointsAtY", "pointsAtZ", "limitingConeAngle",
]);

/** Not on the root: each could move or paint the drawing outside its box, over the app around it. */
const NOT_ON_ROOT = new Set(["transform", "filter", "mask", "clip-path", "overflow"]);

const RASTER = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\s]*$/;
/** `url(#id)` alone or with a fallback colour: the one `url()` a value may hold. */
const OWN_URL = /^\s*url\(\s*(['"]?)#([^'"()\s]+)\1\s*\)(\s+[#\w.%(), -]*)?$/i;

let drawings = 0;

/**
 * The SVG file `source` as a new `<svg>` of the page's document, or null when it isn't one (not well-formed, its root
 * not `svg`) or has more than `MAX_ELEMENTS` elements: the caller shows it as an image then. `TOO_COMPLEX` when it has
 * more than `MAX_IMAGE_ELEMENTS`: the caller shows it neither way. `name` (the file's) names it where it has no `<title>`.
 */
export function inlineSvg(source: string, name: string): SVGSVGElement | typeof TOO_COMPLEX | null {
  const parsed = new DOMParser().parseFromString(source, "image/svg+xml");
  const root = parsed.documentElement;
  if (!isSvgFile(parsed)) return null;
  const size = expandedSize(root);
  // Inline, a nested drawing is left out; as an image it would be drawn, its own uses uncounted.
  if (size > MAX_IMAGE_ELEMENTS || (size > MAX_ELEMENTS && nestsDrawing(parsed))) return TOO_COMPLEX;
  if (size > MAX_ELEMENTS) return null;

  const prefix = `svg${++drawings}-`;
  const ids = new Set([...parsed.querySelectorAll("[id]")].map((e) => e.getAttribute("id")!));
  const reference = (id: string) => (ids.has(id) ? `${prefix}${id}` : null);
  const styled = stylesheetRules(parsed);

  /** A value as it may be set, its `url(#id)` pointing at the prefixed id; null if it may not. */
  const clean = (value: string): string | null => {
    if (value.includes("\\")) return null;
    const urls = value.match(/url\s*\(/gi)?.length ?? 0;
    if (urls === 0) return value;
    const m = urls === 1 ? OWN_URL.exec(value) : null;
    const id = m && reference(m[2]);
    return id ? `url(#${id})${m![3] ?? ""}` : null;
  };

  const build = (from: Element, isRoot: boolean): Node[] => {
    if (UNWRAPPED.has(from.localName) && isSvg(from)) return [...from.childNodes].flatMap((n) => buildNode(n));
    if (!ELEMENTS.has(from.localName) || !isSvg(from)) return [];
    // By CSS's precedence: the element's own attributes, then the stylesheet's rules, then its style attribute; a value
    // that may not be set leaves the one below it.
    const values = new Map<string, string>();
    const put = (attr: string, raw: string) => {
      if (isRoot && NOT_ON_ROOT.has(attr)) return;
      const value = attr === "id" ? `${prefix}${raw}` : attr in FILTER_CAPS ? capped(raw, FILTER_CAPS[attr]) : clean(raw);
      if (value !== null) values.set(attr, value);
    };
    for (const attr of from.attributes) if (attr.namespaceURI === null && ATTRIBUTES.has(attr.localName)) put(attr.localName, attr.value);
    for (const [property, value] of styled.get(from) ?? []) put(property, value);
    for (const [property, value] of declarations(from.getAttribute("style") ?? "")) put(property, value);
    const to = document.createElementNS(SVG, from.localName);
    for (const [attr, value] of values) to.setAttribute(attr, value);
    const href = from.getAttribute("href") ?? from.getAttributeNS(XLINK, "href");
    if (href !== null) {
      const target = from.localName === "image" ? (RASTER.test(href) ? href : null) : href.startsWith("#") ? reference(href.slice(1)) : null;
      if (target !== null) to.setAttribute("href", target.startsWith("data:") ? target : `#${target}`);
    }
    if (from.localName === "image" && !to.hasAttribute("href")) return [];
    to.append(...[...from.childNodes].flatMap((n) => buildNode(n)));
    return [to];
  };
  const buildNode = (node: Node, isRoot = false): Node[] =>
    node.nodeType === Node.ELEMENT_NODE
      ? build(node as Element, isRoot)
      : node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE
        ? [document.createTextNode(node.nodeValue ?? "")]
        : [];

  const svg = build(root, true)[0] as SVGSVGElement;
  sizeRoot(svg);
  const title = [...root.children].find((c) => c.localName === "title" && isSvg(c))?.textContent?.trim();
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", title || name);
  return svg;
}

/**
 * Whether the SVG file `source`, shown as an image (the lightbox, a thumbnail), would keep the browser busy for good:
 * more than `MAX_IMAGE_ELEMENTS` elements with every `<use>` expanded, or another drawing nested in it. A file
 * that isn't an SVG isn't; the browser draws nothing of it.
 */
export function tooComplexAsImage(source: string): boolean {
  const parsed = new DOMParser().parseFromString(source, "image/svg+xml");
  if (!isSvgFile(parsed)) return false;
  return expandedSize(parsed.documentElement) > MAX_IMAGE_ELEMENTS || nestsDrawing(parsed);
}

/**
 * Whether the file may draw another document, whose own elements nothing here counts: a data URL anywhere that isn't a
 * raster picture (in an attribute, a style, a stylesheet), a `foreignObject`, or an escape in its CSS that could spell
 * one. Read from the file as parsed, so character references are already resolved; counting too much is the safe side.
 */
function nestsDrawing(parsed: Document) {
  if (parsed.getElementsByTagNameNS("*", "foreignObject").length > 0) return true;
  const values = [...parsed.getElementsByTagName("*")].flatMap((e) => [...e.attributes].map((a) => a.value));
  const css = [...parsed.querySelectorAll("[style]")].map((e) => e.getAttribute("style")!).concat([...parsed.getElementsByTagNameNS("*", "style")].map((e) => e.textContent ?? ""));
  // Each value as decoded, without any whitespace or control character: a URL's tabs and line breaks are dropped
  // wherever they stand, and dropping the rest too can only find more.
  if ([...values, ...css].some((text) => NOT_RASTER.test(text.replace(/[\u0000-\u0020]/g, "")))) return true;
  return css.some((text) => text.includes("\\"));
}

function isSvgFile(parsed: Document) {
  return parsed.getElementsByTagName("parsererror").length === 0 && isSvg(parsed.documentElement, "svg");
}

/**
 * How many elements `root` draws with every `<use>` expanded, as the browser builds them: a small file of nested uses
 * can draw millions. A reference is read as the browser reads it, and taken to name an element here wherever its
 * fragment does. Counts no further than past
 * `MAX_IMAGE_ELEMENTS`; a use of its own ancestor, which draws nothing, adds none.
 */
function expandedSize(root: Element): number {
  const byId = new Map<string, Element>();
  for (const el of root.ownerDocument.querySelectorAll("[id]")) if (!byId.has(el.getAttribute("id")!)) byId.set(el.getAttribute("id")!, el);
  const sizes = new Map<Element, number>();
  const open = new Set<Element>();
  const size = (el: Element): number => {
    const known = sizes.get(el);
    if (known !== undefined) return known;
    if (open.has(el)) return 0;
    open.add(el);
    let n = 1;
    for (const child of el.children) if ((n += size(child)) > MAX_IMAGE_ELEMENTS) break;
    const raw = el.getAttribute("href") ?? el.getAttributeNS(XLINK, "href");
    const href = raw === null ? null : browserHref(raw);
    if (href !== null && (el.localName === "use" || el.localName === "feImage") && href.includes("#") && n <= MAX_IMAGE_ELEMENTS) {
      // Whatever comes before the '#' (the file's own URL in some form, or another file the image never loads), the
      // fragment is taken to name an element here, encoded or not: counting too much is the safe side.
      const fragment = href.slice(href.indexOf("#") + 1);
      const target = byId.get(fragment) ?? byId.get(decoded(fragment));
      if (target) n += size(target);
    }
    open.delete(el);
    sizes.set(el, Math.min(n, MAX_IMAGE_ELEMENTS + 1));
    return Math.min(n, MAX_IMAGE_ELEMENTS + 1);
  };
  return size(root);
}

/** A data URL that isn't a raster picture, in any case; tested on a value with its whitespace and controls removed. */
const NOT_RASTER = /data:(?!image\/(png|jpe?g|gif|webp|avif)[;,])/i;

/** A reference as the browser reads it: ASCII whitespace and C0 controls around it dropped, tabs and line breaks in it too. */
const browserHref = (href: string) => href.replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, "").replace(/[\t\n\r]/g, "");

function decoded(fragment: string) {
  try {
    return decodeURIComponent(fragment);
  } catch {
    return fragment;
  }
}

/** A list of numbers, each at most `cap`; null when it isn't one. */
function capped(value: string, cap: number): string | null {
  const numbers = value.trim().split(/[\s,]+/).map(Number);
  return numbers.every(Number.isFinite) ? numbers.map((n) => Math.min(n, cap)).join(" ") : null;
}

/** Whether `el` is an SVG element (named `localName`, if given): in the SVG namespace, or in none, as hand-written files leave it. */
function isSvg(el: Element, localName?: string) {
  return (el.namespaceURI === SVG || el.namespaceURI === null) && (localName === undefined || el.localName === localName);
}

/** A viewBox from a size in px (so the drawing scales down), and a size from a viewBox, as the server reads one. */
function sizeRoot(svg: SVGSVGElement) {
  const px = (v: string | null) => (v !== null && /^\s*[\d.]+\s*(px)?\s*$/.test(v) ? parseFloat(v) : null);
  const width = px(svg.getAttribute("width"));
  const height = px(svg.getAttribute("height"));
  const box = svg.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
  if (!svg.hasAttribute("viewBox") && width && height) svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  if (box?.length === 4 && box.every(Number.isFinite) && !svg.hasAttribute("width") && !svg.hasAttribute("height")) {
    svg.setAttribute("width", String(box[2]));
    svg.setAttribute("height", String(box[3]));
  }
}

/** A declaration block's presentation properties in order, `!important` dropped; anything else is left out. */
function declarations(block: string): [string, string][] {
  const out: [string, string][] = [];
  for (const declaration of block.split(";")) {
    const colon = declaration.indexOf(":");
    if (colon < 0) continue;
    const property = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).replace(/!\s*important\s*$/i, "").trim();
    if (PRESENTATION.has(property) && value) out.push([property, value]);
  }
  return out;
}

/** A simple selector: type, class, id and `*`, joined by descendant and child combinators. */
const SIMPLE_SELECTOR = /^[\w\s.#*>-]+$/;

/** A simple selector's specificity, as one number (ids, classes and types never reach 1000 in one selector). */
function specificity(selector: string) {
  const ids = selector.match(/#[\w-]+/g)?.length ?? 0;
  const classes = selector.match(/\.[\w-]+/g)?.length ?? 0;
  const types = selector.match(/(^|[\s>])[A-Za-z][\w-]*/g)?.length ?? 0;
  return ids * 1_000_000 + classes * 1_000 + types;
}

/**
 * What the file's `<style>` rules with simple selectors set on each element, in CSS's order: by specificity, then by
 * order. `@` rules, comments and other selectors are left out; the stylesheet itself never reaches the page.
 */
function stylesheetRules(doc: Document): Map<Element, Map<string, string>> {
  const css = [...doc.getElementsByTagName("style")]
    .map((s) => s.textContent ?? "")
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: { selector: string; weight: number; order: number; block: string }[] = [];
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf("{", i);
    const semicolon = css.indexOf(";", i);
    const prelude = css.slice(i, open < 0 ? css.length : open).trim();
    // An at-rule without a block (`@import …;`) ends at its semicolon.
    if (prelude.startsWith("@") && semicolon >= 0 && (open < 0 || semicolon < open)) {
      i = semicolon + 1;
      continue;
    }
    if (open < 0) break;
    let depth = 1;
    let close = open + 1;
    for (; close < css.length && depth > 0; close++) depth += css[close] === "{" ? 1 : css[close] === "}" ? -1 : 0;
    const block = css.slice(open + 1, close - 1);
    if (!prelude.startsWith("@")) {
      for (const selector of prelude.split(",").map((s) => s.trim())) {
        if (selector && SIMPLE_SELECTOR.test(selector)) rules.push({ selector, weight: specificity(selector), order: rules.length, block });
      }
    }
    i = close;
  }
  rules.sort((a, b) => a.weight - b.weight || a.order - b.order);
  const styled = new Map<Element, Map<string, string>>();
  for (const rule of rules) {
    let matched: Element[];
    try {
      matched = [...doc.querySelectorAll(rule.selector)];
    } catch {
      continue;
    }
    for (const el of matched) {
      const values = styled.get(el) ?? new Map<string, string>();
      for (const [property, value] of declarations(rule.block)) values.set(property, value);
      styled.set(el, values);
    }
  }
  return styled;
}
