// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { inlineSvg, MAX_ELEMENTS, TOO_COMPLEX, tooComplexAsImage } from "./inlineSvg";

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const XLINK = 'xmlns:xlink="http://www.w3.org/1999/xlink"';

const draw = (body: string, root = `<svg ${NS} ${XLINK} width="100" height="50">`) => {
  const svg = inlineSvg(`${root}${body}</svg>`, "diagram.svg");
  if (!svg || svg === TOO_COMPLEX) throw new Error("not drawn");
  return svg;
};

/** Every element and attribute of the drawing, as `name[attr=value,…]`, to read off what got through. */
const shape = (el: Element): string[] => [
  `${el.localName}[${[...el.attributes].map((a) => `${a.name}=${a.value}`).join(",")}]`,
  ...[...el.children].flatMap(shape),
];

describe("inlineSvg", () => {
  it("draws shapes, text and their geometry in the page's own document, in the SVG namespace", () => {
    const svg = draw('<g transform="translate(5 5)"><rect x="1" y="2" width="30" height="20" rx="3" fill="currentColor"/><text x="4" y="40" font-size="12">Pump 2</text></g>');
    expect(svg.ownerDocument).toBe(document);
    expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg");
    const rect = svg.querySelector("rect")!;
    expect(rect.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(rect.getAttribute("fill")).toBe("currentColor");
    expect(rect.getAttribute("rx")).toBe("3");
    expect(svg.querySelector("g")!.getAttribute("transform")).toBe("translate(5 5)");
    expect(svg.querySelector("text")!.textContent).toBe("Pump 2");
  });

  it("drops scripts, foreign objects, animation and editor metadata with everything inside them", () => {
    const svg = draw(
      '<script>alert(1)</script><foreignObject><div xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(1)"/></div></foreignObject>' +
        '<a href="#r"><animate attributeName="href" to="javascript:alert(1)"/><set attributeName="fill" to="red"/></a>' +
        '<metadata><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/></metadata>' +
        '<sodipodi:namedview xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd"/>' +
        '<filter id="f"><feImage href="https://tracker.example/p.png"/><feGaussianBlur stdDeviation="2"/></filter>' +
        '<rect id="r" width="1" height="1"/>',
    );
    expect(shape(svg).map((s) => s.slice(0, s.indexOf("[")))).toEqual(["svg", "filter", "feGaussianBlur", "rect"]);
    expect(svg.textContent).not.toContain("alert");
  });

  it("unwraps links and switches, keeping what they hold", () => {
    const svg = draw('<a href="https://example.com"><switch><circle r="4"/></switch></a>');
    expect(svg.querySelector("a, switch")).toBeNull();
    expect(svg.querySelector("circle")!.parentElement).toBe(svg);
  });

  it("drops event handlers, class, xml:base and anything not listed", () => {
    const svg = draw('<rect width="1" height="1" onclick="alert(1)" onload="alert(1)" class="fixed inset-0" xml:base="https://x.example/" data-x="1" tabindex="0"/>');
    expect(shape(svg)[1]).toBe("rect[width=1,height=1]");
  });

  it("keeps only same-drawing fragments in href and xlink:href", () => {
    const svg = draw(
      '<defs><path id="p" d="M0 0L10 0"/></defs>' +
        '<use href="#p"/><use xlink:href="#p"/><use href="other.svg#p"/><use href="https://x.example/s.svg#p"/><use href="javascript:alert(1)"/><use href="#missing"/>',
    );
    const uses = [...svg.querySelectorAll("use")].map((u) => u.getAttribute("href"));
    const id = svg.querySelector("path")!.id;
    expect(uses).toEqual([`#${id}`, `#${id}`, null, null, null, null]);
    expect(svg.querySelector("use")!.hasAttributeNS("http://www.w3.org/1999/xlink", "href")).toBe(false);
  });

  it("keeps an image only when it embeds a raster picture as base64", () => {
    const svg = draw(
      '<image width="1" height="1" href="data:image/png;base64,iVBORw0KGgo="/>' +
        '<image xlink:href="data:image/jpeg;base64,/9j/4AAQ"/>' +
        '<image href="data:image/svg+xml;base64,PHN2Zz4="/><image href="https://tracker.example/pixel.png"/><image href="/api/files/Work/x.png"/><image/>',
    );
    expect([...svg.querySelectorAll("image")].map((i) => i.getAttribute("href"))).toEqual(["data:image/png;base64,iVBORw0KGgo=", "data:image/jpeg;base64,/9j/4AAQ"]);
  });

  it("keeps url() only as a reference to the drawing's own id, and refuses CSS escapes", () => {
    const svg = draw(
      '<linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient>' +
        '<rect fill="url(#g)" stroke="url(\'#g\') blue"/><rect fill="url(https://tracker.example/p.svg#g)"/><rect fill="u\\72l(https://x.example)"/><rect mask="url(#nothing)"/><rect fill="url(#g) url(x)"/>',
    );
    const id = svg.querySelector("linearGradient")!.id;
    const [a, b, c, d, e] = svg.querySelectorAll("rect");
    expect(a.getAttribute("fill")).toBe(`url(#${id})`);
    expect(a.getAttribute("stroke")).toBe(`url(#${id}) blue`);
    expect(b.hasAttribute("fill")).toBe(false);
    expect(c.hasAttribute("fill")).toBe(false);
    expect(d.hasAttribute("mask")).toBe(false);
    expect(e.hasAttribute("fill")).toBe(false);
  });

  it("prefixes ids, so two drawings on one page never share one", () => {
    const file = `<svg ${NS}><defs><linearGradient id="grad"/></defs><rect fill="url(#grad)"/></svg>`;
    const one = inlineSvg(file, "a.svg") as SVGSVGElement;
    const two = inlineSvg(file, "b.svg") as SVGSVGElement;
    const first = one.querySelector("linearGradient")!.id;
    const second = two.querySelector("linearGradient")!.id;
    expect(first).not.toBe("grad");
    expect(first).toMatch(/grad$/);
    expect(second).not.toBe(first);
    expect(two.querySelector("rect")!.getAttribute("fill")).toBe(`url(#${second})`);
  });

  it("turns style attributes and simple style rules into presentation attributes, by CSS's precedence", () => {
    const svg = draw(
      "<style>/* Illustrator */ .cls-1{fill:#ff0000;stroke:blue} rect{fill:green;stroke-width:3} #r2{fill:#00f !important} g > .cls-1, circle{opacity:.5}" +
        " @import url(https://tracker.example/x.css); @font-face{font-family:x;src:url(https://x.example/f.woff)} rect:hover{fill:black} .a+.b{fill:red}" +
        " rect{position:fixed;fill:url(https://tracker.example/p)}</style>" +
        '<g><rect class="cls-1" fill="yellow" width="1" height="1"/></g>' +
        '<rect id="r2" class="cls-1" style="stroke: purple; fill: url(#nope); position: fixed; stroke-dasharray:2,2" width="1" height="1"/>' +
        '<circle r="1" style="fill:currentColor;opacity:1"/>',
    );
    expect(svg.querySelector("style")).toBeNull();
    const [first, second] = svg.querySelectorAll("rect");
    // The rule's class beats the type selector, and both the element's own attribute; the child combinator matches.
    expect(first.getAttribute("fill")).toBe("#ff0000");
    expect(first.getAttribute("stroke")).toBe("blue");
    expect(first.getAttribute("stroke-width")).toBe("3");
    expect(first.getAttribute("opacity")).toBe(".5");
    expect(first.hasAttribute("style")).toBe(false);
    // The id beats the class; the style attribute beats every rule; a refused value leaves the one below it.
    expect(second.getAttribute("fill")).toBe("#00f");
    expect(second.getAttribute("stroke")).toBe("purple");
    expect(second.getAttribute("stroke-dasharray")).toBe("2,2");
    expect(second.hasAttribute("position")).toBe(false);
    expect(second.hasAttribute("class")).toBe(false);
    const circle = svg.querySelector("circle")!;
    expect(circle.getAttribute("fill")).toBe("currentColor");
    expect(circle.getAttribute("opacity")).toBe("1");
  });

  it("keeps the drawing in its box: no transform, filter, mask, clip or overflow on the root", () => {
    const svg = draw("<rect/>", `<svg ${NS} width="100" height="50" transform="translate(-500 -500) scale(40)" overflow="visible" filter="url(#f)" style="mask:url(#m);clip-path:url(#c)" fill="red">`);
    expect(shape(svg)[0]).toBe("svg[width=100,height=50,fill=red,viewBox=0 0 100 50,role=img,aria-label=diagram.svg]");
  });

  it("gives a root with only a viewBox its size, as the server reads it", () => {
    const svg = draw("<rect/>", `<svg ${NS} viewBox="0 0 640 480">`);
    expect(svg.getAttribute("width")).toBe("640");
    expect(svg.getAttribute("height")).toBe("480");
    expect(svg.getAttribute("viewBox")).toBe("0 0 640 480");
  });

  it("keeps a root's viewBox and leaves a size in other units alone", () => {
    const svg = draw("<rect/>", `<svg ${NS} width="10cm" height="5cm" viewBox="0 0 100 50" preserveAspectRatio="xMinYMin meet">`);
    expect(svg.getAttribute("viewBox")).toBe("0 0 100 50");
    expect(svg.getAttribute("width")).toBe("10cm");
    expect(svg.getAttribute("preserveAspectRatio")).toBe("xMinYMin meet");
  });

  it("is named by its first title, else by the file's name", () => {
    expect(draw("<title>Cooling loop</title><rect/>").getAttribute("aria-label")).toBe("Cooling loop");
    expect(draw("<rect><title>A part</title></rect>").getAttribute("aria-label")).toBe("diagram.svg");
    expect(draw("<rect/>").getAttribute("role")).toBe("img");
  });

  it("draws a file without the SVG namespace in it", () => {
    const svg = inlineSvg('<svg width="10" height="10"><circle r="3"/></svg>', "hand.svg") as SVGSVGElement;
    expect(svg.querySelector("circle")!.namespaceURI).toBe("http://www.w3.org/2000/svg");
  });

  it("refuses what isn't an SVG, and one too large to lay out with the note", () => {
    expect(inlineSvg("<svg><rect></svg>", "broken.svg")).toBeNull();
    expect(inlineSvg(`<html ${NS}/>`, "page.svg")).toBeNull();
    expect(inlineSvg("not xml", "x.svg")).toBeNull();
    expect(inlineSvg(`<svg ${NS}>${"<rect/>".repeat(MAX_ELEMENTS)}</svg>`, "plot.svg")).toBeNull();
    expect(inlineSvg(`<svg ${NS}>${"<rect/>".repeat(MAX_ELEMENTS - 1)}</svg>`, "plot.svg")).not.toBeNull();
  });

  /** Levels of groups, each using the one below twice: a file of about 3 × `levels` elements, 2^`levels` expanded. */
  const doubling = (levels: number) =>
    `<svg ${NS} ${XLINK}><defs><g id="l0"><rect width="1" height="1"/></g>${Array.from({ length: levels }, (_, i) => `<g id="l${i + 1}"><use href="#l${i}"/><use xlink:href="#l${i}" x="1"/></g>`).join("")}</defs><use href="#l${levels}"/></svg>`;

  it("refuses a drawing whose <use> elements expand past the limit, though the file itself is small (L10-13)", () => {
    expect(inlineSvg(doubling(12), "fan.svg")).toBeNull();
    expect(inlineSvg(doubling(8), "fan.svg")).not.toBeNull();
    // A <use> of its own ancestor draws nothing in a browser; it is counted once and the drawing stays.
    expect(inlineSvg(`<svg ${NS}><g id="a"><rect/><use href="#a"/></g></svg>`, "loop.svg")).not.toBeNull();
  });

  it("refuses even as an image a drawing whose <use> elements expand past what a browser draws in time", () => {
    expect(inlineSvg(doubling(20), "fan.svg")).toBe(TOO_COMPLEX);
    // A plot too large to lay out with the note, but no trouble as an image, still shows as one.
    expect(inlineSvg(`<svg ${NS}>${"<rect/>".repeat(MAX_ELEMENTS * 2)}</svg>`, "plot.svg")).toBeNull();
  });

  /** `doubling`, every reference written as `href(level)` gives it. */
  const doublingWith = (levels: number, href: (level: number) => string) =>
    `<svg ${NS} ${XLINK}><defs><g id="l0"><rect width="1" height="1"/></g>${Array.from({ length: levels }, (_, i) => `<g id="l${i + 1}"><use href="${href(i)}"/><use xlink:href="${href(i)}" x="1"/></g>`).join("")}</defs><use href="${href(levels)}"/></svg>`;

  it("counts a <use> as the browser resolves it: spaces, tabs and controls around or in the reference, or a URL to the file itself", () => {
    expect(inlineSvg(doublingWith(20, (i) => ` #l${i} `), "fan.svg")).toBe(TOO_COMPLEX);
    expect(inlineSvg(doublingWith(20, (i) => `#&#9;l${i}`), "fan.svg")).toBe(TOO_COMPLEX);
    expect(inlineSvg(doublingWith(20, (i) => `&#10;#l&#10;${i}&#13;`), "fan.svg")).toBe(TOO_COMPLEX);
    expect(inlineSvg(doublingWith(20, (i) => `fan.svg#l${i}`), "fan.svg")).toBe(TOO_COMPLEX);
    expect(inlineSvg(doublingWith(20, (i) => `#%6C${i}`), "fan.svg")).toBe(TOO_COMPLEX);
  });

  it("refuses as an image a file that nests another SVG, or uses one, from a data URL", () => {
    const inner = encodeURIComponent(doubling(20));
    const large = "<rect/>".repeat(MAX_ELEMENTS);
    expect(inlineSvg(`<svg ${NS}>${large}<image href="data:image/svg+xml,${inner}" width="10" height="10"/></svg>`, "nest.svg")).toBe(TOO_COMPLEX);
    expect(inlineSvg(`<svg ${NS}>${large}<use href=" data:image/svg+xml,${inner}#l20"/></svg>`, "nest.svg")).toBe(TOO_COMPLEX);
    // Inline it is drawn without the nested one; a raster picture shows as an image as before.
    expect(inlineSvg(`<svg ${NS}><image href="data:image/svg+xml,${inner}" width="10" height="10"/></svg>`, "nest.svg")).toBeInstanceOf(SVGSVGElement);
    expect(inlineSvg(`<svg ${NS}>${large}<image href="data:image/png;base64,iVBORw0KGgo=" width="10" height="10"/></svg>`, "pic.svg")).toBeNull();
  });

  it("takes any non-raster data URL anywhere, a foreignObject, or an escape in its CSS for a nested drawing", () => {
    const inner = encodeURIComponent(doubling(20));
    const large = "<rect/>".repeat(MAX_ELEMENTS);
    const nesting = [
      `<rect style="fill:url(data:image/svg+xml,${inner})"/>`,
      `<style>rect { fill: url( "DATA : image/svg+xml,${inner}" ) }</style>`,
      `<filter id="f"><feImage href="data&#58;image/svg+xml,${inner}"/></filter>`,
      `<rect style="fill:url(dat\\61:image/svg+xml,${inner})"/>`,
      `<foreignObject width="10" height="10"><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject>`,
      // A URL's tabs and line breaks are dropped wherever they stand, so these still spell "data:".
      `<image href="da&#9;ta:image/svg+xml,${inner}"/>`,
      `<image href="data&#10;:ima&#13;ge/svg+xml,${inner}"/>`,
      `<image href="data:image/p&#9;ng+svg,${inner}"/>`,
    ];
    for (const body of nesting) {
      expect(inlineSvg(`<svg ${NS}>${large}${body}</svg>`, "nest.svg")).toBe(TOO_COMPLEX);
      expect(tooComplexAsImage(`<svg ${NS}>${body}</svg>`)).toBe(true);
    }
    // Raster pictures, in any spelling, are no drawing.
    expect(tooComplexAsImage(`<svg ${NS}><image href=" data: image / PNG ;base64,iVBORw0KGgo="/><image href="data:image/avif;base64,AAAA"/></svg>`)).toBe(false);
  });

  it("caps blur, morphology, convolution and turbulence sizes (L10-13)", () => {
    const svg = draw(
      '<filter id="f"><feGaussianBlur stdDeviation="1e9 4"/><feMorphology radius="100000"/><feConvolveMatrix order="400"/><feTurbulence numOctaves="1000000"/><feGaussianBlur stdDeviation="2"/></filter>',
    );
    expect([...svg.querySelectorAll("feGaussianBlur")].map((e) => e.getAttribute("stdDeviation"))).toEqual(["100 4", "2"]);
    expect(svg.querySelector("feMorphology")!.getAttribute("radius")).toBe("100");
    expect(svg.querySelector("feConvolveMatrix")!.getAttribute("order")).toBe("9");
    expect(svg.querySelector("feTurbulence")!.getAttribute("numOctaves")).toBe("10");
  });
});
