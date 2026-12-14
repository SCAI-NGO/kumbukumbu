// SPDX-License-Identifier: AGPL-3.0-or-later
import { menuText } from "../test/menu";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { timeText } from "../components/Sheet";
import { useSession } from "../state/session";
import { MAX_ATTACHMENT_BYTES } from "../upload/planUpload";
import { fakeApi, json, noContent, renderApp, user } from "../test/app";
import { openPdf } from "./pdf";
import { MAX_TEXT_PREVIEW_BYTES } from "./textPreview";

// pdf.js itself doesn't run in jsdom: a PDF opens as the fake below; its links are read as the app reads them.
vi.mock("./pdf", async (actual) => ({ ...(await actual<typeof import("./pdf")>()), openPdf: vi.fn() }));

const { createObjectURL, revokeObjectURL } = URL;

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:file");
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
});

const png = () => new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { headers: { "Content-Type": "image/png" } });

const fileInfo = (path: string, extra: Record<string, unknown> = {}) => ({
  path,
  version: "v1",
  lastWriter: "ada",
  lastWriteAt: "2026-10-27T18:42:00Z",
  lastWriterKind: "person",
  kind: path.endsWith(".pdf") ? "pdf" : "image",
  mediaType: path.endsWith(".pdf") ? "application/pdf" : "image/png",
  size: 421_888,
  ...(path.endsWith(".pdf") ? {} : { width: 1440, height: 3120 }),
  ...extra,
});

const entry = (path: string) => ({ name: path.slice(path.lastIndexOf("/") + 1), path, size: 10, kind: path.endsWith(".md") ? "note" : "image", mediaType: "image/png" });

const tree = {
  damaged: 0,
  root: {
    name: "W",
    path: "/W",
    folders: [{ name: "shots", path: "/W/shots", folders: [], notes: ["/W/shots/a.png", "/W/shots/notes.md", "/W/shots/b.png"].map(entry) }],
    notes: [],
  },
};

function api(extra: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/files/*": png,
    "GET /api/version/*": (r) => json(200, fileInfo(decodeURIComponent(new URL(r.url).pathname.slice("/api/version".length)))),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/vaults/W/tree": () => json(200, tree),
    // Whatever the page that the lightbox goes back to asks.
    "GET /*": () => json(404, { error: "Not here" }),
    ...extra,
  });
}

const order = ["/W/shots/a.png", "/W/shots/b.png", "/W/shots/c.png"];
const opened = (path: string, paths = order) => ["/", { pathname: `/view${path}`, state: { paths } }];

describe("Lightbox", () => {
  it("arrow keys move through the given order and Escape closes", async () => {
    api();
    const router = renderApp(opened("/W/shots/b.png"));
    expect(await screen.findByRole("heading", { name: "b.png" })).toBeInTheDocument();
    expect(screen.getByText("File 2 of 3")).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(await screen.findByRole("heading", { name: "c.png" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/view/W/shots/c.png");
    // The last one has no next.
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(router.state.location.pathname).toBe("/view/W/shots/c.png");

    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    await waitFor(() => expect(router.state.location.pathname).toBe("/view/W/shots/a.png"));

    // Paging replaced the entry: Escape goes back to where the lightbox was opened.
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  });

  it("lies over the app, which stays behind it, out of reach, and comes back on close", async () => {
    api();
    const router = renderApp(opened("/W/shots/b.png"));
    expect(await screen.findByRole("heading", { name: "b.png" })).toBeInTheDocument();
    const shell = document.querySelector("[inert]");
    expect(shell).not.toBeNull();
    expect(screen.getByRole("dialog", { name: "b.png" })).toHaveAttribute("aria-modal", "true");
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(document.querySelector("[inert]")).toBeNull();
  });

  it("pages through the folder's attachments when opened without an order", async () => {
    api();
    const router = renderApp("/view/W/shots/a.png");
    expect(await screen.findByText("File 1 of 2")).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    await waitFor(() => expect(router.state.location.pathname).toBe("/view/W/shots/b.png"));
    // Opened from outside the app, closing goes to the vaults.
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  });

  it("the info panel shows folder, dimensions, size, date and writer", async () => {
    api();
    renderApp(opened("/W/shots/b.png"));
    await userEvent.click(await screen.findByRole("button", { name: "Info" }));
    const info = screen.getByLabelText("Info", { selector: "dl" });
    await waitFor(() => expect(within(info).getByText("1440 × 3120")).toBeInTheDocument());
    const rows = [...info.querySelectorAll("dt")].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]);
    expect(rows).toEqual([
      ["Folder", "W / shots"],
      ["Dimensions", "1440 × 3120"],
      ["Size", "412.0 KB"],
      ["Date", timeText("2026-10-27T18:42:00Z")],
      ["Writer", "ada"],
    ]);
  });

  describe("the info panel of a file over the size the server reads", () => {
    const line = "Larger than 15 MB: Kumbu² keeps it, but doesn't search its text or show a thumbnail.";
    const infoOf = async (path: string, extra: Record<string, unknown>) => {
      api({ "GET /api/version/*": () => json(200, fileInfo(path, extra)) });
      renderApp(opened(path, [path]));
      await userEvent.click(await screen.findByRole("button", { name: "Info" }));
      await screen.findByText("Size");
    };

    it.each(["/W/shots/big.pdf", "/W/shots/big.png"])("says so for %s over the limit", async (path) => {
      await infoOf(path, { size: MAX_ATTACHMENT_BYTES + 1 });
      expect(screen.getByText(line)).toBeInTheDocument();
    });

    it.each(["/W/shots/big.pdf", "/W/shots/big.png"])("says nothing for %s at exactly the limit", async (path) => {
      await infoOf(path, { size: MAX_ATTACHMENT_BYTES });
      expect(screen.queryByText(line)).not.toBeInTheDocument();
    });

    it("says nothing for a file of another kind, whatever its size", async () => {
      api({ "GET /api/version/*": () => json(200, { ...fileInfo("/W/shots/data.xlsx"), kind: "file", mediaType: "application/octet-stream", size: MAX_ATTACHMENT_BYTES + 1 }) });
      renderApp(opened("/W/shots/data.xlsx", ["/W/shots/data.xlsx"]));
      await userEvent.click(await screen.findByRole("button", { name: "Info" }));
      await screen.findByText("Size");
      expect(screen.queryByText(line)).not.toBeInTheDocument();
    });
  });

  it("copy link puts ![[name.png]] on the clipboard", async () => {
    api();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderApp(opened("/W/shots/b.png"));
    await userEvent.click(await screen.findByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenCalledWith("![[b.png]]");
    expect(await screen.findByRole("status")).toHaveTextContent("Link copied");
  });

  it("copy link for a PDF links it without embedding it", async () => {
    api();
    vi.mocked(openPdf).mockReturnValue(new Promise(() => {}));
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderApp(opened("/W/report.pdf", ["/W/report.pdf"]));
    await userEvent.click(await screen.findByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenCalledWith("[[report.pdf]]");
  });

  it("says an SVG is too complex to draw rather than hand it to an <img> the browser would hang on", async () => {
    const bomb = `<svg xmlns="http://www.w3.org/2000/svg"><defs><g id="l0"><rect width="1" height="1"/></g>${Array.from({ length: 10 }, (_, i) => `<g id="l${i + 1}">${`<use href="#l${i}"/>`.repeat(10)}</g>`).join("")}</defs><use href="#l10"/></svg>`;
    api({ "GET /api/files/W/fan.svg": () => new Response(bomb, { headers: { "Content-Type": "image/svg+xml" } }) });
    renderApp(opened("/W/fan.svg", ["/W/fan.svg"]));
    expect(await screen.findByText("This drawing is too complex to show here.")).toBeInTheDocument();
    expect(within(screen.getByTestId("image-stage")).queryByRole("img")).toBeNull();
  });

  it("a double tap zooms to 200 % and another back", async () => {
    api();
    renderApp(opened("/W/shots/b.png"));
    await screen.findByRole("img", { name: "b.png" });
    const stage = screen.getByTestId("image-stage");
    const tap = (at: number) => {
      fireEvent.pointerDown(stage, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 100, timeStamp: at });
      fireEvent.pointerUp(stage, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 100, timeStamp: at + 50 });
    };
    tap(1000);
    tap(1150);
    expect(await screen.findByText("200 %")).toBeInTheDocument();
    tap(3000);
    tap(3150);
    await waitFor(() => expect(screen.queryByText("200 %")).not.toBeInTheDocument());
  });

  it("deletes to the trash after asking, at the version shown, and shows the next", async () => {
    const fetch = api({ "DELETE /api/files/W/shots/b.png": () => noContent() });
    const router = renderApp(opened("/W/shots/b.png"));
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete b.png?" });
    expect(within(dialog).getByText("It goes to the vault's trash.")).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByText("No note links here.")).toBeInTheDocument());
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/view/W/shots/c.png"));
    const removed = fetch.mock.calls.map(([r]) => r as Request).find((r) => r.method === "DELETE")!;
    expect(new URL(removed.url).search).toBe("?version=v1");
    // The deleted one is out of the order.
    expect(await screen.findByText("File 2 of 2")).toBeInTheDocument();
  });

  it("moves an image keeping its extension, and shows it at its new place", async () => {
    const fetch = api({ "POST /api/move": () => json(200, { message: "moved /W/shots/b.png to /W/shots/bug.png", path: "/W/shots/bug.png", version: "v1" }) });
    const router = renderApp(opened("/W/shots/b.png"));
    await userEvent.click(await screen.findByRole("button", { name: "Rename or move" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename or move b.png" });
    const name = within(dialog).getByLabelText("Name");
    expect(name).toHaveValue("b");
    expect(within(dialog).getByText(".png")).toBeInTheDocument();
    await userEvent.clear(name);
    await userEvent.type(name, "bug");
    await userEvent.click(within(dialog).getByRole("button", { name: "Move" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/view/W/shots/bug.png"));
    const move = fetch.mock.calls.map(([r]) => r as Request).find((r) => r.method === "POST")!;
    expect(await move.clone().json()).toEqual({ from: "/W/shots/b.png", to: "/W/shots/bug.png", keepLinks: false, exact: false });
    expect(await within(dialog).findByRole("heading", { name: "Image moved" })).toBeInTheDocument();
  });

  it("focuses Close as it opens", async () => {
    api();
    renderApp(opened("/W/shots/b.png"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Close" })).toHaveFocus());
  });

  it("offers Delete only once it knows the version shown", async () => {
    let answer: (r: Response) => void = () => {};
    api({ "GET /api/version/*": () => new Promise<Response>((resolve) => (answer = resolve)) });
    renderApp(opened("/W/shots/b.png"));
    const remove = await screen.findByRole("button", { name: "Delete" });
    expect(remove).toBeDisabled();
    answer(json(200, fileInfo("/W/shots/b.png")));
    await waitFor(() => expect(remove).toBeEnabled());
  });

  it("says pdf.js can't be loaded when its chunk doesn't come, not that the PDF is damaged", async () => {
    api();
    vi.mocked(openPdf).mockRejectedValue(new TypeError("Failed to fetch dynamically imported module"));
    renderApp(opened("/W/report.pdf", ["/W/report.pdf"]));
    expect(await screen.findByRole("alert")).toHaveTextContent("can't be loaded");
  });

  it("draws only the pages near the screen, empties those that leave, and redraws only near ones on a zoom", async () => {
    api();
    // The pages report coming near and leaving as the test says.
    const observed = new Map<Element, (entries: { isIntersecting: boolean }[]) => void>();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(private readonly callback: (entries: { isIntersecting: boolean }[]) => void) {}
        observe(element: Element) {
          observed.set(element, this.callback);
        }
        disconnect() {}
      },
    );
    const renders: { page: number; cancel: ReturnType<typeof vi.fn> }[] = [];
    const page = (number: number) => ({
      getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale, convertToViewportPoint: () => [0, 0] }),
      getAnnotations: async () => [],
      render: () => {
        const cancel = vi.fn();
        renders.push({ page: number, cancel });
        return { promise: new Promise(() => {}), cancel }; // still drawing
      },
    });
    const doc = { numPages: 3, getPage: async (n: number) => page(n), getDestination: async () => null, getPageIndex: async () => 0 };
    vi.mocked(openPdf).mockResolvedValue({ promise: Promise.resolve(doc), destroy: async () => {} } as never);
    renderApp(opened("/W/report.pdf", ["/W/report.pdf"]));

    await screen.findByText("Page 1 / 3");
    const box = (n: number) => document.querySelector(`[data-page="${n}"]`)!;
    const canvas = (n: number) => box(n).querySelector("canvas")!;
    const report = (n: number, isIntersecting: boolean) => act(() => observed.get(box(n))!([{ isIntersecting }]));
    expect(renders).toEqual([]);

    report(1, true);
    report(2, true);
    await waitFor(() => expect(renders.map((r) => r.page)).toEqual([1, 2]));
    expect(canvas(1).width).toBe(600);

    report(1, false);
    expect(renders[0].cancel).toHaveBeenCalled();
    expect([canvas(1).width, canvas(1).height]).toEqual([0, 0]);

    fireEvent.wheel(screen.getByTestId("pdf-pages"), { ctrlKey: true, deltaY: -100 });
    await waitFor(() => expect(renders.map((r) => r.page)).toEqual([1, 2, 2]));
    expect(renders[1].cancel).toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(renders.map((r) => r.page)).toEqual([1, 2, 2]);
  });

  it("shows a file as a card with its name, size and a download, never as an image, and pages past it", async () => {
    const fetch = api({ "GET /api/version/*": () => json(200, { ...fileInfo("/W/shots/data.xlsx"), kind: "file", mediaType: "application/octet-stream", width: undefined, height: undefined }) });
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const clicked: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this.getAttribute("href") ?? "");
    });
    renderApp(opened("/W/shots/data.xlsx", ["/W/shots/a.png", "/W/shots/data.xlsx"]));
    expect(await screen.findByRole("heading", { name: "data.xlsx" })).toBeInTheDocument();
    expect(screen.queryByTestId("image-stage")).toBeNull();
    expect(document.querySelector("img")).toBeNull();
    const card = screen.getByRole("region", { name: "data.xlsx" });
    expect(card).toHaveTextContent("No preview for this file");
    expect(await within(card).findByText("412.0 KB")).toBeInTheDocument();
    expect(screen.getByText("File 2 of 2")).toBeInTheDocument();

    await userEvent.click(within(card).getByRole("button", { name: "Download" }));
    expect(clicked).toEqual(["/api/files/W/shots/data.xlsx?download=1"]);
    // Its bytes are fetched only by the download, never to be shown.
    expect(fetch.mock.calls.map(([r]) => new URL((r as Request).url).pathname)).not.toContain("/api/files/W/shots/data.xlsx");

    await userEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenCalledWith("[[data.xlsx]]");
  });

  it("offers a Jupyter notebook as a note beside it: written there, then opened", async () => {
    const book = JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata: {}, cells: [{ cell_type: "markdown", source: "# Lab" }, { cell_type: "code", source: "x = 1", outputs: [] }] });
    const written: { path: string; content: string }[] = [];
    api({
      "GET /api/version/*": () => json(200, { ...fileInfo("/W/shots/Lab.ipynb"), kind: "file", mediaType: "application/octet-stream", width: undefined, height: undefined }),
      "GET /api/files/*": () => new Response(book),
      "PUT /api/notes/*": async (r) => {
        const path = decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
        written.push({ path, content: ((await r.json()) as { content: string }).content });
        return json(201, { path, content: "", version: "n1" });
      },
    });
    renderApp(opened("/W/shots/Lab.ipynb", ["/W/shots/Lab.ipynb"]));
    const card = await screen.findByRole("region", { name: "Lab.ipynb" });
    expect(card).toHaveTextContent("A Jupyter notebook.");
    await userEvent.click(await within(card).findByRole("button", { name: "Open as note" }));
    await waitFor(() => expect(written).toEqual([{ path: "/W/shots/Lab.md", content: "# Lab\n\n```python\nx = 1\n```\n" }]));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Lab.ipynb" })).not.toBeInTheDocument());
  });

  it("says why a file named .ipynb can't be opened as a note, and writes nothing", async () => {
    const fetch = api({
      "GET /api/version/*": () => json(200, { ...fileInfo("/W/shots/old.ipynb"), kind: "file", mediaType: "application/octet-stream", width: undefined, height: undefined }),
      "GET /api/files/*": () => new Response(JSON.stringify({ nbformat: 3, worksheets: [] })),
    });
    renderApp(opened("/W/shots/old.ipynb", ["/W/shots/old.ipynb"]));
    const card = await screen.findByRole("region", { name: "old.ipynb" });
    await userEvent.click(await within(card).findByRole("button", { name: "Open as note" }));
    expect(await within(card).findByRole("alert")).toHaveTextContent("older than nbformat 4");
    expect(fetch.mock.calls.map(([r]) => (r as Request).method)).not.toContain("PUT");
  });

  it.each([
    ["over 50 megapixels", 8000, 8000],
    ["wider than 16,384 px", 20_000, 10],
  ])("shows an image %s as a card with a download, and fetches nothing to draw it", async (_, width, height) => {
    const fetch = api({ "GET /api/version/*": () => json(200, fileInfo("/W/shots/huge.png", { width, height })) });
    renderApp(opened("/W/shots/huge.png", ["/W/shots/huge.png"]));
    const card = await screen.findByRole("region", { name: "huge.png" });
    expect(card).toHaveTextContent("Too large to draw here");
    expect(within(card).getByRole("button", { name: "Download" })).toBeInTheDocument();
    expect(screen.queryByTestId("image-stage")).toBeNull();
    expect(fetch.mock.calls.map(([r]) => new URL((r as Request).url).pathname)).not.toContain("/api/files/W/shots/huge.png");
  });

  it("draws an image at the bound", async () => {
    api({ "GET /api/version/*": () => json(200, fileInfo("/W/shots/big.png", { width: 5000, height: 10_000 })) });
    renderApp(opened("/W/shots/big.png", ["/W/shots/big.png"]));
    expect(await screen.findByRole("img", { name: "big.png" })).toBeInTheDocument();
  });

  it("shows a CSV file as a table, keeping its link and paging", async () => {
    api({
      "GET /api/version/*": () => json(200, { ...fileInfo("/W/shots/runs.csv"), kind: "file", mediaType: "text/plain; charset=utf-8", width: undefined, height: undefined }),
      "GET /api/files/W/shots/runs.csv": () => new Response("Name;Km\nAda;12\n", { headers: { "Content-Type": "text/plain; charset=utf-8" } }),
    });
    renderApp(opened("/W/shots/runs.csv", ["/W/shots/a.png", "/W/shots/runs.csv"]));
    const table = await screen.findByRole("table", { name: "runs.csv" });
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Name", "Km"]);
    expect(screen.queryByText("No preview for this file")).toBeNull();
    expect(screen.getByText("File 2 of 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy link" })).toBeInTheDocument();
  });

  it("shows a YAML file as its text, highlighted, keeping its link and paging", async () => {
    api({
      "GET /api/version/*": () => json(200, { ...fileInfo("/W/shots/sort.yaml"), kind: "file", mediaType: "application/octet-stream", size: 30, width: undefined, height: undefined }),
      "GET /api/files/W/shots/sort.yaml": () => new Response("# sort\nby: name\nlimit: 12\n", { headers: { "Content-Type": "application/octet-stream" } }),
    });
    renderApp(opened("/W/shots/sort.yaml", ["/W/shots/a.png", "/W/shots/sort.yaml"]));
    const content = await screen.findByLabelText("File content");
    await waitFor(() => expect(content).toHaveTextContent("by: name"));
    await waitFor(() => expect(within(content).getByText("12")).toHaveClass("tok-number"));
    expect(screen.queryByText("No preview for this file")).toBeNull();
    expect(screen.getByText("File 2 of 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy link" })).toBeInTheDocument();
  });

  it("shows a text file that isn't UTF-8 as a card", async () => {
    api({
      "GET /api/version/*": () => json(200, { ...fileInfo("/W/shots/odd.txt"), kind: "file", mediaType: "application/octet-stream", size: 3, width: undefined, height: undefined }),
      "GET /api/files/W/shots/odd.txt": () => new Response(new Uint8Array([0xff, 0xfe, 0x00])),
    });
    renderApp(opened("/W/shots/odd.txt", ["/W/shots/odd.txt"]));
    expect(await screen.findByText("No preview for this file")).toBeInTheDocument();
    expect(screen.queryByLabelText("File content")).toBeNull();
  });

  it("shows a text file past the preview bound as a card, and never fetches it", async () => {
    const fetch = api({ "GET /api/version/*": () => json(200, { ...fileInfo("/W/shots/big.log"), kind: "file", mediaType: "application/octet-stream", size: MAX_TEXT_PREVIEW_BYTES + 1, width: undefined, height: undefined }) });
    renderApp(opened("/W/shots/big.log", ["/W/shots/big.log"]));
    expect(await screen.findByText("Too large to preview here.")).toBeInTheDocument();
    expect(fetch.mock.calls.map(([r]) => new URL((r as Request).url).pathname)).not.toContain("/api/files/W/shots/big.log");
  });

  it("shows a CSV file past the text bound as a card", async () => {
    api({ "GET /api/version/*": () => json(200, { ...fileInfo("/W/shots/big.csv"), kind: "file", mediaType: "application/octet-stream", size: MAX_ATTACHMENT_BYTES + 1, width: undefined, height: undefined }) });
    renderApp(opened("/W/shots/big.csv", ["/W/shots/big.csv"]));
    expect(await screen.findByText("Too large to preview here.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("goes by the server's kind: a .csv of bytes in an ordinary vault named Skills is a file", async () => {
    api({ "GET /api/version/*": () => json(200, { ...fileInfo("/Skills/x/data.csv"), kind: "file", mediaType: "application/octet-stream", width: undefined, height: undefined }) });
    renderApp(opened("/Skills/x/data.csv", ["/Skills/x/data.csv"]));
    expect(await screen.findByText("No preview for this file")).toBeInTheDocument();
  });

  it("downloads by a button, from the bar and the menu, with no link that names the vault", async () => {
    api();
    renderApp(opened("/W/shots/b.png"));
    expect(await screen.findByRole("heading", { name: "b.png" })).toBeInTheDocument();
    const clicked: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this.getAttribute("href") ?? "");
    });
    const lightbox = screen.getByRole("heading", { name: "b.png" }).closest("[role=dialog]") ?? document.body;
    for (const link of lightbox.querySelectorAll("[href]")) expect(link.getAttribute("href")).not.toContain("/W/");

    await userEvent.click(screen.getByRole("button", { name: "Download" }));
    await userEvent.click(screen.getByRole("button", { name: "Actions for b.png" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Download" }));
    expect(clicked).toEqual(["/api/files/W/shots/b.png?download=1", "/api/files/W/shots/b.png?download=1"]);
  });

  it("a pdf link opens in a new tab with noopener", async () => {
    api();
    // A page 600 × 800 pt; pdf.js's rectangles count from the bottom left.
    const viewport = (scale: number) => ({ width: 600 * scale, height: 800 * scale, convertToViewportPoint: (x: number, y: number) => [x * scale, (800 - y) * scale] });
    const page = {
      getViewport: ({ scale }: { scale: number }) => viewport(scale),
      getAnnotations: async () => [
        { subtype: "Link", url: "https://example.org/paper", rect: [60, 700, 360, 780] },
        { subtype: "Link", url: "javascript:alert(1)", rect: [0, 0, 10, 10] },
        { subtype: "Widget", rect: [0, 0, 600, 800] },
      ],
      render: () => ({ promise: Promise.resolve(), cancel() {} }),
    };
    const doc = { numPages: 2, getPage: async () => page, getDestination: async () => null, getPageIndex: async () => 0 };
    vi.mocked(openPdf).mockResolvedValue({ promise: Promise.resolve(doc), destroy: async () => {} } as never);
    const router = renderApp(opened("/W/report.pdf", ["/W/report.pdf"]));

    expect(await screen.findByText("Page 1 / 2")).toBeInTheDocument();
    const links = await screen.findAllByRole("link", { name: "https://example.org/paper" });
    expect(links).toHaveLength(2); // one per page
    for (const link of links) {
      expect(link).toHaveAttribute("href", "https://example.org/paper");
      expect(link).toHaveAttribute("target", "_blank");
      expect(link.getAttribute("rel")?.split(" ")).toContain("noopener");
    }
    expect(links[0]).toHaveStyle({ left: "10%", top: "2.5%", width: "50%", height: "10%" });
    expect(screen.queryByRole("link", { name: /javascript/ })).not.toBeInTheDocument();

    // Clicking it leaves the app where it is.
    fireEvent.click(links[0]);
    expect(router.state.location.pathname).toBe("/view/W/report.pdf");
  });
});

describe("Lightbox for a member", () => {
  const shared = (level: string) => [
    { name: "Home", notes: 1, embeddings: "internal", pending: false, canWrite: true, level: "owner", shared: false },
    { name: "W", notes: 3, embeddings: "internal", pending: false, canWrite: level !== "read", level, owner: '"Alice"', shared: true, membership: "m1" },
  ];

  it("a read member sees no rename or delete, in the bar or the menu", async () => {
    api({ "GET /api/vaults": () => json(200, shared("read")) });
    renderApp(opened("/W/shots/b.png"));
    await screen.findByRole("button", { name: "Copy link" });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Rename or move" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Actions for b.png" }));
    expect(screen.getAllByRole("menuitem").map(menuText)).toEqual(["Download", "Copy link", "History"]);
  });

  it("a read member is offered no Open as note for a notebook", async () => {
    api({ "GET /api/vaults": () => json(200, shared("read")), "GET /api/version/*": () => json(200, { ...fileInfo("/W/shots/Lab.ipynb"), kind: "file", mediaType: "application/octet-stream", width: undefined, height: undefined }) });
    renderApp(opened("/W/shots/Lab.ipynb", ["/W/shots/Lab.ipynb"]));
    const card = await screen.findByRole("region", { name: "Lab.ipynb" });
    await waitFor(() => expect(within(card).getByRole("button", { name: "Download" })).toBeInTheDocument());
    expect(within(card).queryByRole("button", { name: "Open as note" })).not.toBeInTheDocument();
  });

  it("attachment history shows 'another user', and no restore below write", async () => {
    api({
      "GET /api/vaults": () => json(200, shared("read")),
      "GET /api/history/W/shots/b.png": () =>
        json(200, [
          { version: "v2", writtenAt: "2026-10-28T09:00:00Z", writer: "another user", writerKind: "user", size: 20, current: true },
          { version: "v1", writtenAt: "2026-10-27T09:00:00Z", writer: '"Alice"', writerKind: "user", size: 10, current: false },
        ]),
    });
    renderApp(opened("/W/shots/b.png"));
    await userEvent.click(await screen.findByRole("button", { name: "Actions for b.png" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "History" }));
    const versions = await screen.findByRole("list", { name: "Versions" });
    expect(versions).toHaveTextContent("by another user");
    expect(versions).toHaveTextContent('by "Alice"');
    await userEvent.click(within(versions).getAllByRole("button").find((b) => b.textContent?.includes('"Alice"'))!);
    await screen.findByText(/^By "Alice"/);
    expect(screen.queryByRole("button", { name: "Restore this version" })).not.toBeInTheDocument();
  });
});

describe("a Zotero item's PDF (Zotero items design §3.3, §7.2)", () => {
  const PDF = "/W/Papers/.zotero/Attention/Attention.pdf";

  it("says it is Zotero's and whose, links its note, and offers nothing that would move it from its note", async () => {
    api();
    vi.mocked(openPdf).mockReturnValue(new Promise(() => {}));
    const router = renderApp(opened(PDF, [PDF]));
    expect(await screen.findByRole("heading", { name: "Attention.pdf" })).toBeInTheDocument();
    const line = screen.getByText(/^From Zotero, read-only · belongs to/);
    expect(line).toHaveTextContent("From Zotero, read-only · belongs to Attention");
    await screen.findByRole("button", { name: "Copy link" });
    expect(screen.queryByRole("button", { name: "Rename or move" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Actions for Attention.pdf" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitem").map(menuText)).not.toEqual(expect.arrayContaining([expect.stringMatching(/Rename|Delete/)]));
    await userEvent.keyboard("{Escape}");

    await userEvent.click(within(line).getByRole("link", { name: "Attention" }));
    expect(decodeURIComponent(router.state.location.pathname)).toBe("/notes/W/Papers/Attention.md");
  });
});
