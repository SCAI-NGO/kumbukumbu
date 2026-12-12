// SPDX-License-Identifier: AGPL-3.0-or-later
// An SVG file drawn in the page itself (inline SVG design, ADR 0095): parsed as XML and rebuilt in the page's document
// from an allowlist, element by element and attribute by attribute. Nothing of the parsed file is adopted, and nothing
// is serialised and parsed again, so what isn't listed here can't reach the page.

const SVG = "http://www.w3.org/2000/svg";
const XLINK = "http://www.w3.org/1999/xlink";

/**
 * More elements than this, every `<use>` counted with what it draws (L10-13), every marker once for each vertex it is
 * drawn at and every pattern, mask, clip path and filter once for each element that names it, and the file is shown as
 * an image:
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
 * raster picture (in an attribute, a style, a stylesheet), a `foreignObject`, an escape in its CSS that could spell
 * one, or a stylesheet of its own that could name one. Read from the file as parsed, so character references are already resolved; counting too much is the safe side.
 */
function nestsDrawing(parsed: Document) {
  if (parsed.getElementsByTagNameNS("*", "foreignObject").length > 0) return true;
  // A stylesheet the file brings beside its root (`<?xml-stylesheet?>`), which an image applies and nothing here reads.
  if ([...parsed.childNodes].some((node) => node.nodeType === Node.PROCESSING_INSTRUCTION_NODE && node.nodeName.toLowerCase() === "xml-stylesheet")) return true;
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
 * fragment does. A marker is drawn again at every vertex of its shape, so a shape counts its marker once for each: one
 * path of ten thousand points draws a marker of a thousand elements ten million times over; and a pattern, mask, clip
 * path or filter again for every element that names it. Counts no further than past
 * `MAX_IMAGE_ELEMENTS`; a use of its own ancestor, which draws nothing, adds none.
 */
function expandedSize(root: Element): number {
  const doc = root.ownerDocument;
  const all = [...doc.getElementsByTagName("*")];
  const byId = new Map<string, Element>();
  for (const el of doc.querySelectorAll("[id]")) if (!byId.has(el.getAttribute("id")!)) byId.set(el.getAttribute("id")!, el);
  const target = (el: Element) => {
    const raw = el.getAttribute("href") ?? el.getAttributeNS(XLINK, "href");
    const href = raw === null ? null : browserHref(raw);
    if (href === null || !href.includes("#")) return undefined;
    // Whatever comes before the '#' (the file's own URL in some form, or another file the image never loads), the
    // fragment is taken to name an element here, encoded or not: counting too much is the safe side.
    const fragment = href.slice(href.indexOf("#") + 1);
    return byId.get(fragment) ?? byId.get(decoded(fragment));
  };
  const named = (css: string) => [...new Set([...css.matchAll(/url\(\s*['"]?[^'")#]*#([^'")\s]*)/gi)].flatMap((m) => byId.get(m[1]) ?? byId.get(decoded(m[1])) ?? []))];

  // What is drawn again wherever it is referenced: a marker at the vertices of its shape, a pattern, mask, clip path or
  // filter on each element that names it. An element names one in an attribute, its style or a rule of the stylesheet,
  // and in an image an animation may set it later; `said` holds all an element is told, as CSS.
  const said = new Map<Element, string>();
  const say = (el: Element, css: string) => said.set(el, `${said.get(el) ?? ""};${css}`);
  // What may hold for any element: a rule whose selector isn't followed, a keyframe, or every rule where a class is animated.
  let anywhere = "";
  const sheet = [...doc.getElementsByTagNameNS("*", "style")].map((e) => e.textContent ?? "").join("\n");
  const rules = cssRules(sheet).filter((rule) => TELLING.test(rule.css));
  const followed = rules.length * all.length <= MAX_RULE_MATCHES && !all.some((el) => ANIMATION.has(el.localName) && /^(class|id)$/i.test(el.getAttribute("attributeName")?.trim() ?? ""));
  for (const rule of rules) {
    let matched: Iterable<Element> | null = null;
    try {
      // A state an image never has is taken to hold: the rule then reaches more, never less.
      if (followed && rule.selector !== null) matched = doc.querySelectorAll(rule.selector.replace(/:(hover|active|focus(-within|-visible)?|target(-within)?|visited|link|any-link)\b/gi, ""));
    } catch {
      // A selector this reader can't follow.
    }
    if (matched) for (const el of matched) say(el, rule.css);
    else anywhere += `;${rule.css}`;
  }
  for (const el of all) {
    for (const a of REFERRING) if (el.hasAttribute(a)) say(el, plainCss(`${a}:${el.getAttribute(a)}`));
    if (el.hasAttribute("style")) say(el, plainCss(el.getAttribute("style")!));
    if (!ANIMATION.has(el.localName)) continue;
    const animated = el.hasAttribute("href") || el.hasAttributeNS(XLINK, "href") ? target(el) : el.parentElement;
    const values = ["to", "from", "by", "values"].flatMap((a) => (el.getAttribute(a) ?? "").split(";")).filter(Boolean);
    if (animated) say(animated, plainCss(values.map((value) => `${el.getAttribute("attributeName")}:${value}`).join(";")));
  }
  // A custom property may carry what it names to any rule that reads one, and a path's data may come from CSS, where
  // each number counts as a vertex.
  const css = `${anywhere};${[...said.values()].join(";")}`;
  const custom = named([...css.matchAll(/--[^\s:;{}]+\s*:([^;{}]*)/g)].map((m) => m[1]).join(";"));
  const cssVertices = /path\s*\(/i.test(css) ? (css.match(NUMBER)?.length ?? 0) : 0;
  const telling = (text: string) => (/var\s*\(/i.test(text) ? [...new Set([...named(text), ...custom])] : named(text));

  // What each element names itself, and what it inherits: parents come first in document order, and an element that
  // names no marker and no paint shares its parent's. What a `<use>` draws inherits from the use instead.
  const NOTHING: Reach = { of: null, marks: null, markers: [], paints: [], up: null };
  const reach = new Map<Element, Reach>();
  const references = new Map<Element, Element[]>();
  const instances = new Set(all.filter((el) => el.localName === "use" || el.localName === "feImage").flatMap((el) => target(el) ?? []));
  const instanced = new Set<Element>();
  for (const el of all) {
    const parent = el.parentElement;
    const up = (parent && reach.get(parent)) || NOTHING;
    if (instances.has(el) || (parent && instanced.has(parent))) instanced.add(el);
    const own = said.get(el);
    if (own === undefined) {
      reach.set(el, up);
      continue;
    }
    const targets = telling(own);
    // `inherit` takes the parent's, for what isn't inherited by itself too.
    const redrawn = [...new Set([...targets.filter((t) => REDRAWN.has(t.localName)), ...((/inherit/i.test(own) && parent && references.get(parent)) || [])])];
    if (redrawn.length > 0) references.set(el, redrawn);
    const marks = marksIn(own);
    const paints = targets.filter((t) => t.localName === "pattern");
    reach.set(el, marks || paints.length > 0 ? { of: el, marks: stronger(up.marks, marks), markers: targets.filter((t) => t.localName === "marker"), paints, up } : up);
  }
  const drawn = [...new Set(all.filter((el) => el.localName === "use" || el.localName === "feImage").map((el) => reach.get(el)!))].filter((r) => r !== NOTHING);
  const loose = {
    marks: marksIn(anywhere),
    drawnMarks: drawn.reduce<Marks>((marks, r) => stronger(marks, r.marks), null),
    markers: telling(anywhere).filter((t) => t.localName === "marker"),
    redrawn: telling(anywhere).filter((t) => REDRAWN.has(t.localName)),
    vertices: /path\s*\(/i.test(anywhere) ? (anywhere.match(NUMBER)?.length ?? 0) : 0,
  };
  // What those add, counted in rounds below.
  let anyMarker = 0;
  let anyRedrawn = 0;
  let drawnMarker = 0;
  let drawnPaint = 0;

  const sizes = new Map<Element, number>();
  const largestKnown = { markers: new Map<Reach, number>(), paints: new Map<Reach, number>() };
  // The elements being counted, each with its depth. One that is asked for again draws nothing there; what was counted
  // meanwhile holds in that place only, so it is counted again elsewhere, up to `MAX_RECOUNTED` elements.
  const open = new Map<Element, number>();
  let lowest = Infinity;
  let recounted = 0;

  const largest = (r: Reach, of: "markers" | "paints"): number => {
    // From the nearest ancestor already known down to `r`, without recursion: a chain is as long as the file is deep.
    const chain: Reach[] = [];
    let n = 0;
    for (let at: Reach | null = r; at; at = at.up) {
      const known = largestKnown[of].get(at);
      if (known !== undefined) {
        n = known;
        break;
      }
      chain.push(at);
    }
    const outer = lowest;
    lowest = Infinity;
    for (const at of chain.reverse()) {
      n = Math.max(n, ...at[of].map(size));
      if (lowest === Infinity) largestKnown[of].set(at, n);
      else recounted += 1 + at[of].length;
    }
    lowest = Math.min(outer, lowest);
    return n;
  };
  /** How many elements `el` draws beside itself and its children. */
  const referenced = (el: Element): number => {
    const own = reach.get(el) ?? NOTHING;
    const told = said.get(el) ?? "";
    let n = anyRedrawn;
    for (const redrawn of references.get(el) ?? []) n += size(redrawn);
    // A fill and a stroke, each the largest pattern an ancestor names.
    if (PAINTED.has(el.localName)) n += 2 * Math.max(own.of === el ? (own.up ? largest(own.up, "paints") : 0) : largest(own, "paints"), instanced.has(el) ? drawnPaint : 0);
    const marks = SHAPES.has(el.localName) ? stronger(stronger(own.marks, loose.marks), instanced.has(el) ? loose.drawnMarks : null) : null;
    if (marks) {
      const fromCss = el.localName !== "path" ? 0 : (/path\s*\(/i.test(told) ? (told.match(NUMBER)?.length ?? 0) : 0) + (/var\s*\(|inherit/i.test(told) ? cssVertices : 0) + loose.vertices;
      const places = marks === "all" ? vertices(el) + (told.match(/(?:^|;)\s*(?:d|points)\s*:[^;]*/gi)?.join(";").match(NUMBER)?.length ?? 0) + fromCss : 2;
      n += places * Math.max(largest(own, "markers"), anyMarker, instanced.has(el) ? drawnMarker : 0);
    }
    return n;
  };
  const size = (el: Element): number => {
    const known = sizes.get(el);
    if (known !== undefined) return known;
    if (recounted > MAX_RECOUNTED) return MAX_IMAGE_ELEMENTS + 1;
    const depth = open.get(el);
    if (depth !== undefined) {
      lowest = Math.min(lowest, depth);
      return 0;
    }
    const outer = lowest;
    lowest = Infinity;
    open.set(el, open.size);
    let n = 1;
    for (const child of el.children) if ((n += size(child)) > MAX_IMAGE_ELEMENTS) break;
    const template = TEMPLATED.has(el.localName) && n <= MAX_IMAGE_ELEMENTS ? target(el) : undefined;
    if (template) n += size(template);
    if (n <= MAX_IMAGE_ELEMENTS) n += referenced(el);
    n = Math.min(n, MAX_IMAGE_ELEMENTS + 1);
    const at = open.size - 1;
    open.delete(el);
    // Whole when nothing it waited for is still being counted.
    if (lowest >= at) {
      sizes.set(el, n);
      lowest = outer;
    } else {
      recounted += 1 + el.children.length;
      lowest = Math.min(outer, lowest);
    }
    return n;
  };
  // What could reach any element is counted on every one, the elements it holds itself included, which may be reached
  // the same way in turn: each round counts one more level of that, and more levels than any drawing has count as too
  // many.
  try {
    for (let level = 0; ; level++) {
      const next = [
        Math.max(0, ...loose.markers.map(size)),
        loose.redrawn.reduce((n, redrawn) => n + size(redrawn), 0),
        Math.max(0, ...drawn.map((r) => largest(r, "markers"))),
        Math.max(0, ...drawn.map((r) => largest(r, "paints"))),
      ];
      if (next[0] === anyMarker && next[1] === anyRedrawn && next[2] === drawnMarker && next[3] === drawnPaint) break;
      if (level === MAX_LEVELS) return MAX_IMAGE_ELEMENTS + 1;
      [anyMarker, anyRedrawn, drawnMarker, drawnPaint] = next;
      sizes.clear();
      largestKnown.markers.clear();
      largestKnown.paints.clear();
    }
    return size(root);
  } catch (error) {
    // References nested deeper than the count can follow: more than any drawing has.
    if (error instanceof RangeError) return MAX_IMAGE_ELEMENTS + 1;
    throw error;
  }
}

/** What draws another element's content in place of its own: counted with it. */
const TEMPLATED = new Set(["use", "feImage", "pattern", "filter"]);

/** What a marker is drawn on. */
const SHAPES = new Set(["path", "line", "polyline", "polygon"]);

/** What has a fill and a stroke. */
const PAINTED = new Set([...SHAPES, "rect", "circle", "ellipse", "text", "tspan", "textPath"]);

/** What is drawn again for every element that names it. */
const REDRAWN = new Set(["pattern", "mask", "clipPath", "filter"]);

/** The attributes that name one of those, or a marker. */
const REFERRING = ["marker", "marker-start", "marker-mid", "marker-end", "fill", "stroke", "mask", "clip-path", "filter"];

/** What sets an attribute or a property later, in an image. */
const ANIMATION = new Set(["set", "animate"]);

/** CSS that may say what is drawn again, or where. */
const TELLING = /url\s*\(|marker|path\s*\(|var\s*\(|inherit|--/i;

/** More rules times elements than this, and the stylesheet's selectors aren't followed: every rule may then hold anywhere. */
const MAX_RULE_MATCHES = 5_000_000;

const MAX_LEVELS = 16;

const MAX_RECOUNTED = 1_000_000;

/** Whether a marker is drawn at every vertex, at the ends alone, or not at all. */
type Marks = "all" | "ends" | null;

/** What an element inherits: how often its markers are drawn, the markers and patterns `of` names itself, and those of the ancestors that name any. */
type Reach = { of: Element | null; marks: Marks; markers: Element[]; paints: Element[]; up: Reach | null };

const stronger = (a: Marks, b: Marks): Marks => (a === "all" || b === "all" ? "all" : (a ?? b));

/** What the CSS `css`, as `plainCss` leaves it, says of markers. */
const marksIn = (css: string): Marks => (/marker(-mid)?\s*:/i.test(css) ? "all" : /marker-(start|end)\s*:/i.test(css) ? "ends" : null);

/** CSS without its comments and with its escapes resolved, so a property or a reference reads as the browser reads it. */
function plainCss(css: string) {
  return css.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\\([0-9a-f]{1,6})[ \t\n\r\f]?|\\([\s\S])/gi, (_, hex: string | undefined, char: string) => {
    if (hex === undefined) return char;
    const code = parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "�";
  });
}

/** A stylesheet in pieces that hold together: a comment, a string, an escape, a URL, or a brace or semicolon between them. */
const CSS_PIECE = /\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?|\\[\s\S]|url\(\s*[^"')\s][^)]*\)?|[{};]|[^{};"'\\/u]+|[\s\S]/gi;

/** The at-rules whose rules hold as they stand, for the elements their selectors match. */
const GROUPING = /^@(media|supports|layer|container)\b/i;

/**
 * The stylesheet's rules, each with its declarations as `plainCss` leaves them. `selector` is null where the rule may
 * hold for any element: inside a rule (nesting) or an at-rule that isn't a group of rules (`@keyframes`).
 */
function cssRules(sheet: string): { selector: string | null; css: string }[] {
  const rules: { selector: string | null; css: string }[] = [];
  const blocks: { prelude: string; css: string }[] = [];
  let text = "";
  for (const [piece] of sheet.matchAll(CSS_PIECE)) {
    if (piece === "{") {
      blocks.push({ prelude: plainCss(text).trim(), css: "" });
      text = "";
    } else if (piece === ";" || piece === "}") {
      const block = blocks.at(-1);
      if (block) block.css += `${plainCss(text)};`;
      text = "";
      if (piece === ";" || !block) continue;
      blocks.pop();
      const plain = !block.prelude.startsWith("@") && blocks.every((outer) => GROUPING.test(outer.prelude));
      if (block.css.trim() !== "" && !(GROUPING.test(block.prelude) && plain)) rules.push({ selector: plain ? block.prelude : null, css: block.css });
    } else text += piece.startsWith("/*") ? " " : piece;
  }
  // What was left open still holds.
  for (const block of blocks) rules.push({ selector: null, css: `${block.css};${plainCss(text)}` });
  return rules;
}

const NUMBER = /[-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/gi;

/** How many numbers make a vertex after a path command. An arc's flags may stand without a space, so each of its numbers counts. */
const PER_VERTEX: Record<string, number> = { m: 2, l: 2, t: 2, h: 1, v: 1, c: 6, s: 4, q: 4, a: 1 };

/** At least as many vertices as the browser finds in the shape's own attributes. */
function vertices(el: Element): number {
  if (el.localName === "line") return 2;
  if (el.localName !== "path") return Math.ceil((el.getAttribute("points")?.match(NUMBER)?.length ?? 0) / 2);
  let n = 0;
  for (const [, command, numbers] of (el.getAttribute("d") ?? "").matchAll(/([mlthvcsqaz])([^mlthvcsqaz]*)/gi)) {
    n += Math.max(1, Math.ceil((numbers.match(NUMBER)?.length ?? 0) / (PER_VERTEX[command.toLowerCase()] ?? 1)));
  }
  return n;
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
