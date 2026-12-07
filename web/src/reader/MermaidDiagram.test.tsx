// SPDX-License-Identifier: AGPL-3.0-or-later
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import mermaid from "mermaid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { diagramLimits, textLimits } from "./diagramSize";
import MermaidDiagram from "./MermaidDiagram";

vi.mock("mermaid", () => ({ default: { initialize: vi.fn(), parse: vi.fn(), render: vi.fn() } }));

const m = vi.mocked(mermaid);

const flowchart = "flowchart LR\n  Sensor --> Controller --> Pump";
/** A flowchart chain of `size` statements and links, by `diagramSize`'s count. */
const chain = (size: number) => ["flowchart LR", ...Array.from({ length: size >> 1 }, (_, i) => `  n${i} --> n${i + 1}`)].join("\n");
const svg = '<svg viewBox="0 0 640 120" width="100%" style="max-width: 640px;"><g/></svg>';

/** jsdom has no blob URLs: they are stubbed, and spied on, so a test can tell that none is made. */
function blobUrls() {
  for (const name of ["createObjectURL", "revokeObjectURL"] as const) {
    if (!(name in URL)) Object.defineProperty(URL, name, { value: () => undefined, configurable: true, writable: true });
  }
  let n = 0;
  return {
    create: vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:http://localhost/${n++}`),
    revoke: vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined),
  };
}

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

type Rendered = Awaited<ReturnType<typeof mermaid.render>>;
const drawn = (text = svg) => ({ svg: text }) as Rendered;
/** Another drawing, so that a redraw gives the image another URL. */
const redrawn = () => drawn(svg.replace("640 120", "640 121"));

const dataPrefix = "data:image/svg+xml;charset=utf-8,";
/** The SVG the image shows, from its `data:` URL. */
const svgOf = (img: HTMLElement) => {
  const src = img.getAttribute("src")!;
  expect(src.startsWith(dataPrefix)).toBe(true);
  return decodeURIComponent(src.slice(dataPrefix.length));
};

let urls: ReturnType<typeof blobUrls>;

beforeEach(() => {
  urls = blobUrls();
  m.initialize.mockReset();
  m.parse.mockReset().mockResolvedValue({ diagramType: "flowchart-v2", config: {} });
  m.render.mockReset().mockResolvedValue(drawn());
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("MermaidDiagram", () => {
  it("draws the diagram as an image with its alt text", async () => {
    render(<MermaidDiagram source={flowchart} dark={false} />);
    expect(screen.getByText("Drawing the diagram …")).toBeInTheDocument();
    const img = await screen.findByRole("img", { name: "Diagram (flowchart)" });
    expect(img.getAttribute("src")).toMatch(/^data:image\/svg\+xml;/);
    expect(urls.create).not.toHaveBeenCalled();
    expect(screen.queryByText("Drawing the diagram …")).not.toBeInTheDocument();
    const text = svgOf(img);
    expect(text).toContain('width="640"');
    expect(text).toContain('height="120"');
    expect(text).not.toContain('width="100%"');
    expect(text).not.toContain("max-width");
    expect(img.closest("a")).toBeNull();
  });

  it("gives the image well-formed XML from Mermaid's HTML serialisation", async () => {
    m.render.mockResolvedValue(
      drawn(
        '<svg viewBox="0 0 640 120" width="100%" style="max-width: 640px;"><g><text>Pump&nbsp;A</text>' +
          "<foreignObject><div>Sensor<br>Pump</div></foreignObject></g></svg>",
      ),
    );
    render(<MermaidDiagram source={flowchart} dark={false} />);
    const text = svgOf(await screen.findByRole("img"));
    const parsed = new DOMParser().parseFromString(text, "image/svg+xml");
    expect(parsed.getElementsByTagName("parsererror")).toHaveLength(0);
    expect(parsed.documentElement.getAttribute("width")).toBe("640");
    expect(parsed.documentElement.getAttribute("height")).toBe("120");
    expect(parsed.documentElement.hasAttribute("style")).toBe(false);
    expect(parsed.documentElement.textContent).toContain("Pump A");
    expect(text).not.toContain("&nbsp;");
  });

  it("the image keeps a linked node's text, but no link", async () => {
    m.render.mockResolvedValue(
      drawn(
        '<svg viewBox="0 0 10 10"><a href="https://example.org/pump"><g><text>Pump</text></g></a>' +
          '<foreignObject width="10" height="10"><div><a href="https://example.org/home">Home</a></div></foreignObject></svg>',
      ),
    );
    render(<MermaidDiagram source={flowchart} dark={false} />);
    const text = svgOf(await screen.findByRole("img"));
    expect(text).toContain("Pump");
    expect(text).not.toMatch(/<a[\s>]/);
    expect(text).toContain("Home");
    expect(text).not.toMatch(/href=/);
  });

  it("an image that can't be shown shows the source and says so", async () => {
    render(<MermaidDiagram source={flowchart} dark={false} />);
    const img = await screen.findByRole("img");
    fireEvent.error(img);
    expect(await screen.findByRole("note")).toHaveTextContent(/^This diagram can't be drawn: the image could not be shown\.$/);
    const code = document.querySelector("code.language-mermaid")!;
    expect(code).toBeVisible();
    expect(code.textContent).toBe(flowchart);
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("uses accTitle and accDescr as the alt text", async () => {
    render(<MermaidDiagram source={"flowchart LR\n accTitle: Pump chain\n accDescr: Sensor to pump\n A-->B"} dark={false} />);
    expect(await screen.findByRole("img", { name: "Pump chain. Sensor to pump" })).toBeInTheDocument();
  });

  it("passes the theme", async () => {
    const { rerender } = render(<MermaidDiagram source={flowchart} dark />);
    const first = await screen.findByRole("img");
    const firstUrl = first.getAttribute("src");
    expect(m.initialize).toHaveBeenLastCalledWith(
      expect.objectContaining({ theme: "dark", securityLevel: "strict", htmlLabels: false, flowchart: expect.objectContaining({ htmlLabels: false }) }),
    );

    m.render.mockResolvedValue(redrawn());
    rerender(<MermaidDiagram source={flowchart} dark={false} />);
    await waitFor(() => expect(m.render).toHaveBeenCalledTimes(2));
    expect(m.initialize).toHaveBeenLastCalledWith(expect.objectContaining({ theme: "default" }));
    await waitFor(() => expect(screen.getByRole("img").getAttribute("src")).not.toBe(firstUrl));
  });

  it("an init directive cannot loosen the security level", async () => {
    const source = '%%{init: {"securityLevel": "loose"}}%%\nflowchart LR\n A-->B';
    const { container } = render(<MermaidDiagram source={source} dark={false} />);
    expect(await screen.findByRole("img", { name: "Diagram (flowchart)" })).toBeInTheDocument();
    expect(m.initialize).toHaveBeenCalled();
    for (const [config] of m.initialize.mock.calls) expect(config.securityLevel).toBe("strict");
    expect(container.querySelectorAll("svg").length).toBe(0);
  });

  it("shows the source under Show source", async () => {
    render(<MermaidDiagram source={flowchart} dark={false} />);
    await screen.findByRole("img");
    const button = screen.getByRole("button", { name: "Show source" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    const code = document.querySelector("code.language-mermaid")!;
    expect(code).not.toBeVisible();
    expect(button.getAttribute("aria-controls")).toBe(code.closest("pre")!.id);

    fireEvent.click(button);
    expect(screen.getByRole("button", { name: "Hide source" })).toHaveAttribute("aria-expanded", "true");
    expect(code).toBeVisible();
    expect(code.textContent).toBe(flowchart);
  });

  it("offers Full size only for an image wider than its frame", async () => {
    render(<MermaidDiagram source={flowchart} dark={false} />);
    const img = await screen.findByRole("img");
    expect(screen.queryByRole("button", { name: "Full size" })).not.toBeInTheDocument();

    Object.defineProperty(img, "naturalWidth", { value: 1200, configurable: true });
    Object.defineProperty(img.parentElement!, "clientWidth", { value: 600, configurable: true });
    fireEvent.load(img);
    const full = screen.getByRole("button", { name: "Full size" });
    expect(full).toHaveAttribute("aria-pressed", "false");
    expect(img).toHaveClass("max-w-full");

    fireEvent.click(full);
    expect(screen.getByRole("button", { name: "Fit" })).toHaveAttribute("aria-pressed", "true");
    expect(img).not.toHaveClass("max-w-full");
  });

  it("a new image starts fitted", async () => {
    const { rerender } = render(<MermaidDiagram source={flowchart} dark={false} />);
    const img = await screen.findByRole("img");
    Object.defineProperty(img, "naturalWidth", { value: 1200, configurable: true });
    Object.defineProperty(img.parentElement!, "clientWidth", { value: 600, configurable: true });
    fireEvent.load(img);
    fireEvent.click(screen.getByRole("button", { name: "Full size" }));
    const first = img.getAttribute("src");

    m.render.mockResolvedValue(redrawn());
    rerender(<MermaidDiagram source={flowchart} dark />);
    await waitFor(() => expect(screen.getByRole("img").getAttribute("src")).not.toBe(first));
    expect(screen.getByRole("img")).toHaveClass("max-w-full");
  });

  it("a parse error shows the source and the line", async () => {
    m.parse.mockRejectedValue(new Error("Parse error on line 2:\n...A-->\n-----^"));
    const source = "flowchart LR\n A-->";
    render(<MermaidDiagram source={source} dark={false} />);
    const note = await screen.findByRole("note");
    expect(note).toHaveTextContent(/^This diagram can't be drawn: Parse error on line 2:$/);
    const code = document.querySelector("code.language-mermaid")!;
    expect(code).toBeVisible();
    expect(code.textContent).toBe(source);
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(m.render).not.toHaveBeenCalled();
  });

  it("a failed render leaves nothing of Mermaid's in the document", async () => {
    m.render.mockImplementation(async (id) => {
      const div = document.createElement("div");
      div.id = `d${id}`;
      document.body.append(div);
      throw new Error("Edge limit exceeded");
    });
    render(<MermaidDiagram source={flowchart} dark={false} />);
    expect(await screen.findByRole("note")).toHaveTextContent("This diagram can't be drawn: Edge limit exceeded");
    const [id] = m.render.mock.calls[0];
    expect(document.getElementById(`d${id}`)).toBeNull();
  });

  it("renders diagrams one after another", async () => {
    const held = deferred<Rendered>();
    m.render.mockReturnValueOnce(held.promise);
    render(
      <>
        <MermaidDiagram source={flowchart} dark={false} />
        <MermaidDiagram source={"sequenceDiagram\n Alice->>Bob: Hi"} dark={false} />
      </>,
    );
    await waitFor(() => expect(m.render).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(m.render).toHaveBeenCalledTimes(1);

    held.resolve(drawn());
    await waitFor(() => expect(m.render).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("img", { name: "Diagram (sequence)" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Diagram (flowchart)" })).toBeInTheDocument();
  });

  it("a render that finishes after unmount makes no image", async () => {
    const held = deferred<Rendered>();
    m.render.mockReturnValueOnce(held.promise);
    const { unmount } = render(<MermaidDiagram source={flowchart} dark={false} />);
    await waitFor(() => expect(m.render).toHaveBeenCalledTimes(1));
    unmount();
    held.resolve(drawn());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("a large diagram waits for Draw diagram, showing its first lines", async () => {
    const big = chain(diagramLimits.flowchart.auto + 2);
    render(<MermaidDiagram source={big} dark={false} />);
    expect(screen.getByRole("button", { name: "Draw diagram" })).toBeInTheDocument();
    expect(screen.getByText(/^flowchart LR\s+n0 --> n1\s+n1 --> n2$/)).toBeInTheDocument();
    expect(screen.queryByText("Drawing the diagram …")).not.toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 20));
    expect(m.render).not.toHaveBeenCalled();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("Draw diagram draws it", async () => {
    render(<MermaidDiagram source={chain(diagramLimits.flowchart.auto + 2)} dark={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Draw diagram" }));
    expect(await screen.findByRole("img", { name: "Diagram (flowchart)" })).toBeInTheDocument();
    expect(m.render).toHaveBeenCalledTimes(1);
  });

  it("printing draws a diagram that waits for Draw diagram, light, and says it is drawing until then", async () => {
    render(<MermaidDiagram source={chain(diagramLimits.flowchart.auto + 2)} dark printing />);
    expect(document.querySelector("[data-print-pending]")).toHaveTextContent("Drawing the diagram …");
    expect(await screen.findByRole("img", { name: "Diagram (flowchart)" })).toBeInTheDocument();
    expect(m.initialize).toHaveBeenLastCalledWith(expect.objectContaining({ theme: "default" }));
    expect(document.querySelector("[data-print-pending]")).toBeNull();
  });

  it("a diagram too large to draw here says so and shows its source", async () => {
    const huge = chain(diagramLimits.flowchart.cap + 2);
    render(<MermaidDiagram source={huge} dark={false} />);
    expect(screen.getByRole("note")).toHaveTextContent(/^This diagram is too large to draw here\.$/);
    expect(document.querySelector("pre > code.language-mermaid")!.textContent).toBe(huge);
    expect(screen.queryByRole("button", { name: "Draw diagram" })).not.toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 20));
    expect(m.parse).not.toHaveBeenCalled();
    expect(m.render).not.toHaveBeenCalled();
  });

  it("a short diagram with a very long label waits for Draw diagram, a longer one is too large", async () => {
    const label = (length: number) => `flowchart LR\n  A["${"x".repeat(length)}"] --> B`;
    const { unmount } = render(<MermaidDiagram source={label(textLimits.word.auto + 1)} dark={false} />);
    expect(screen.getByRole("button", { name: "Draw diagram" })).toBeInTheDocument();
    unmount();
    render(<MermaidDiagram source={label(textLimits.word.cap + 1)} dark={false} />);
    expect(screen.getByRole("note")).toHaveTextContent(/^This diagram is too large to draw here\.$/);
    await new Promise((r) => setTimeout(r, 20));
    expect(m.render).not.toHaveBeenCalled();
  });

  it("a mindmap on lines ended by carriage returns waits for Draw diagram past its size", async () => {
    const nodes = Array.from({ length: diagramLimits.mindmap.auto }, (_, i) => `    n${i}`).join("\r");
    render(<MermaidDiagram source={`mindmap\r  root\r${nodes}`} dark={false} />);
    expect(screen.getByRole("button", { name: "Draw diagram" })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 20));
    expect(m.render).not.toHaveBeenCalled();
  });

  it("a gantt with excluded days says it can't be drawn here, and shows its source", async () => {
    render(<MermaidDiagram source={"gantt\n  dateFormat DD.MM.YYYY\n  excludes weekends\n  a : 01.01.2026, 01.01.2626"} dark={false} />);
    expect(screen.getByText("This diagram is too large to draw here.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Draw diagram" })).toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(m.render).not.toHaveBeenCalled();
  });

  it("a diagram the note doesn't leave a place for waits for Draw diagram", async () => {
    render(<MermaidDiagram source={flowchart} dark={false} auto={false} />);
    expect(screen.getByRole("button", { name: "Draw diagram" })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 20));
    expect(m.render).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Draw diagram" }));
    expect(await screen.findByRole("img", { name: "Diagram (flowchart)" })).toBeInTheDocument();
  });

  it("a diagram taken off the page before its turn is never drawn", async () => {
    const held = deferred<Rendered>();
    m.render.mockReturnValueOnce(held.promise);
    render(<MermaidDiagram source={flowchart} dark={false} />);
    const second = render(<MermaidDiagram source={"sequenceDiagram\n Alice->>Bob: Hi"} dark={false} />);
    await waitFor(() => expect(m.render).toHaveBeenCalledTimes(1));
    second.unmount();
    held.resolve(drawn());
    expect(await screen.findByRole("img", { name: "Diagram (flowchart)" })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 20));
    expect(m.render).toHaveBeenCalledTimes(1);
    expect(m.parse).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["an image shape", 'flowchart LR\n  A@{ img: "/api/x", label: "x" }'],
    ["a quoted key over lines", 'flowchart LR\n  A@{\n    shape: image\n    "img": "/api/x"\n  }'],
    ["a brace in a string first", 'flowchart LR\n  A@{ label: "}", img: "/api/x" }'],
    ["an escaped key", 'flowchart LR\n  A@{ "\\x69mg": "/api/x" }'],
    ["an actor icon", 'sequenceDiagram\n  participant A\n  properties A: {"icon": "/api/x"}'],
    ["actor details from the page", "sequenceDiagram\n  participant A; details A: some-id\n  A->>A: Hi"],
    ["a state style", "stateDiagram-v2\n [*] --> S\n style S fill:url(/probe-sdfill)"],
    ["a class classDef", "classDiagram\n class A:::k\n classDef k fill:url(/probe-cdinl)"],
    ["a block style", "block-beta\n columns 2\n a b\n style a fill:url(/probe-bl1)"],
    ["a C4 element style", 'C4Context\n Person(a, "A")\n UpdateElementStyle(a, $bgColor="url(/probe-c4)")'],
    ["an escaped url()", "stateDiagram-v2\n [*] --> S\n style S fill:u\\72l(/x)"],
    ["an image-set()", 'stateDiagram-v2\n [*] --> S\n style S background-image:image-set("x.png")'],
    ["a url() behind a character reference", "stateDiagram-v2\n [*] --> S\n style S fill:url&#40;/x)"],
    ["actor details on lines ended by carriage returns", "sequenceDiagram\r  participant A\r  details A: some-id"],
    ["actor details behind a directive over lines", "%%{init: {\n}}%%\nsequenceDiagram\n  participant A; details A: some-id\n  A->>A: Hi"],
    ["actor details behind front matter whose type isn't read", `---\n${"\n".repeat(70)}title: Work\n---\nsequenceDiagram\n  participant A; details A: some-id`],
    ["a url() in HTML behind a reference without its semicolon", 'sequenceDiagram\n  A->>B: <span style="background:url&#40/api/x)">x</span>'],
  ])("a diagram that would load an image isn't drawn: %s", async (_, source) => {
    render(<MermaidDiagram source={source} dark={false} />);
    expect(await screen.findByRole("note")).toHaveTextContent(/^This diagram can't be drawn: images in diagrams aren't loaded\.$/);
    expect(document.querySelector("code.language-mermaid")!.textContent).toBe(source);
    expect(m.initialize).not.toHaveBeenCalled();
    expect(m.parse).not.toHaveBeenCalled();
    expect(m.render).not.toHaveBeenCalled();
  });

  it.each([
    ["HTML after KaTeX in a message", 'sequenceDiagram\n  A->>B: $$x$$ <img src="/api/x">'],
    ["HTML in an architecture service", "architecture-beta\n  service s \"<img src='/api/x'>\" [S]"],
    ["HTML behind numeric references", 'sequenceDiagram\n  A->>B: &#60;img src="/api/x"&#62;'],
    ["HTML behind named references", 'sequenceDiagram\n  A->>B: &lt;img src="/api/x"&gt;'],
    ["HTML behind Mermaid's entity codes", 'sequenceDiagram\n  A->>B: #60;img src="/api/x"#62;'],
    ["a comment", "flowchart LR\n  A[<!-- x -->] --> B"],
  ])("a diagram with HTML isn't drawn: %s", async (_, source) => {
    render(<MermaidDiagram source={source} dark={false} />);
    expect(await screen.findByRole("note")).toHaveTextContent(/^This diagram can't be drawn: HTML in diagrams isn't drawn\.$/);
    expect(m.parse).not.toHaveBeenCalled();
    expect(m.render).not.toHaveBeenCalled();
  });

  it.each([
    ["names a url", "stateDiagram-v2\n [*] --> S\n S: the url is in the note"],
    ["has a function name before a space", "stateDiagram-v2\n [*] --> S\n S: image (1) and element (x)"],
    ["has line breaks", "flowchart LR\n  A[a<br>b] --> B[a<br/>b] --> C[a <br /> b]"],
    ["compares", "flowchart LR\n  A[a < b] --> B[b > a]"],
    ["has class annotations", "classDiagram\n  class Pump {\n    <<interface>>\n  }\n  Pump <|-- Motor"],
  ])("draws a diagram that %s", async (_, source) => {
    render(<MermaidDiagram source={source} dark={false} />);
    expect(await screen.findByRole("img", { name: /^Diagram \(/ })).toBeInTheDocument();
    expect(m.render).toHaveBeenCalledTimes(1);
  });

  it("draws shape data without an image", async () => {
    render(<MermaidDiagram source={'flowchart LR\n  A@{ shape: rect, label: "Image of a pump" }\n  B@{ shape: circle }'} dark={false} />);
    expect(await screen.findByRole("img", { name: "Diagram (flowchart)" })).toBeInTheDocument();
    expect(m.render).toHaveBeenCalledTimes(1);
  });

  it("the config is secured against init directives", async () => {
    render(<MermaidDiagram source={flowchart} dark={false} />);
    await screen.findByRole("img");
    expect(m.initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        secure: expect.arrayContaining(["securityLevel", "htmlLabels", "flowchart", "fontFamily", "themeCSS"]),
        suppressErrorRendering: true,
        startOnLoad: false,
      }),
    );
  });
});

describe("diagramAlt", () => {
  it("names the diagram's type", async () => {
    const { diagramAlt } = await import("./mermaidRender");
    expect(diagramAlt("graph TD\n A-->B")).toBe("Diagram (flowchart)");
    expect(diagramAlt("%% a comment\n\nsequenceDiagram\n Alice->>Bob: Hi")).toBe("Diagram (sequence)");
    expect(diagramAlt("stateDiagram-v2\n [*] --> Home")).toBe("Diagram (state)");
    expect(diagramAlt("xychart-beta\n x-axis [a, b]")).toBe("Diagram (xychart)");
    expect(diagramAlt("---\ntitle: Work\n---\nclassDiagram\n class Pump")).toBe("Diagram (class)");
  });

  it("takes a block accDescr", async () => {
    const { diagramAlt } = await import("./mermaidRender");
    expect(diagramAlt("flowchart LR\n accTitle: Pump chain\n accDescr {\n  Sensor to\n  pump\n }\n A-->B")).toBe("Pump chain. Sensor to pump");
    expect(diagramAlt("flowchart LR\n accDescr: Sensor to pump\n A-->B")).toBe("Sensor to pump");
  });

  it("takes linear time on long runs of blank lines", async () => {
    const { diagramAlt } = await import("./mermaidRender");
    const source = "flowchart LR\n" + " \n  \t\n".repeat(10_000);
    const started = performance.now();
    expect(diagramAlt(source)).toBe("Diagram (flowchart)");
    expect(performance.now() - started).toBeLessThan(200);
  });
});
