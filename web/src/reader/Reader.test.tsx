// SPDX-License-Identifier: AGPL-3.0-or-later
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Reader, { copyMarkdown, sectionOf } from "./Reader";
import { snapshotText } from "./snapshot";

// Counts the loads of the Mermaid module: the reader page never loads it. The factory runs only on the first import in
// this file, so the count is no mock that restoreAllMocks would clear: a load in any earlier test still shows.
const mermaid = vi.hoisted(() => ({ loads: 0 }));
vi.mock("./mermaidRender", () => {
  mermaid.loads++;
  return { renderDiagram: vi.fn() };
});

const code = "K7QM-4XDA-9PRT-2VNB-6HJC-8EWS-3FGY-5KZD";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const copyId = "0f1e2d3c4b5a69788796a5b4c3d2e1f0";

const copy = (markdown: string, files: { index: number; mediaType: string }[] = []) => ({
  title: "Questions on routing",
  markdown,
  snapshotAt: "2026-11-05T14:32:00Z",
  files,
  copy: copyId,
});

const none = () => json(404, { error: "This link doesn't open a published note: the code is wrong, or the note is no longer published." });

type Handler = (init: RequestInit | undefined) => Response | Promise<Response>;

/** Answers `fetch` by "METHOD /path"; any other request fails the test. */
function stubFetch(handlers: Record<string, Handler>) {
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${new URL(String(input), location.href).pathname}`;
    const handler = handlers[key];
    if (!handler) throw new Error(`Unexpected request: ${key}`);
    return handler(init);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

/** jsdom has no blob URLs: they are stubbed, and spied on. */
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

const deferred = () => {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((r) => (resolve = r));
  return { promise, resolve };
};

const filesFetched = (fetch: ReturnType<typeof stubFetch>, index: number) =>
  fetch.mock.calls.filter(([url]) => new URL(String(url), location.href).pathname === `/api/s/files/${index}`).length;

beforeEach(() => {
  process.env.TZ = "UTC";
  history.replaceState(null, "", "/s");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Reader", () => {
  it("posts the code from the fragment and removes it", async () => {
    history.replaceState(null, "", `/s#${code}`);
    const replaceState = vi.spyOn(history, "replaceState");
    let answer!: (response: Response) => void;
    const fetch = stubFetch({ "POST /api/s": () => new Promise<Response>((resolve) => (answer = resolve)) });

    render(<Reader />);

    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    // Gone from the address bar before the answer is in, and before the request went out.
    expect(replaceState).toHaveBeenCalledWith(null, "", "/s");
    expect(replaceState.mock.invocationCallOrder[0]).toBeLessThan(fetch.mock.invocationCallOrder[0]);
    expect(location.hash).toBe("");
    const init = fetch.mock.calls[0][1]!;
    expect(init.body).toBe(JSON.stringify({ code }));
    expect(init.credentials).toBe("same-origin");

    answer(json(200, copy("Which way is shorter?")));
    expect(await screen.findByRole("heading", { name: "Questions on routing" })).toBeInTheDocument();
    expect(screen.getByText("Snapshot of 5 Nov 2026, 14:32")).toBeInTheDocument();
    expect(screen.getByText("Which way is shorter?")).toBeInTheDocument();
  });

  it("sends one request from the fragment under StrictMode", async () => {
    history.replaceState(null, "", `/s#${code}`);
    const fetch = stubFetch({ "POST /api/s": () => json(200, copy("Which way is shorter?")) });

    render(
      <StrictMode>
        <Reader />
      </StrictMode>,
    );

    expect(await screen.findByRole("heading", { name: "Questions on routing" })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][1]?.method).toBe("POST");
  });

  it("reloads with the cookie when there is no fragment", async () => {
    const replaceState = vi.spyOn(history, "replaceState");
    const fetch = stubFetch({ "GET /api/s": () => json(200, copy("Which way is shorter?")) });

    const { unmount } = render(<Reader />);

    expect(await screen.findByRole("heading", { name: "Questions on routing" })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][1]?.credentials).toBe("same-origin");
    expect(replaceState).not.toHaveBeenCalled();
    unmount();

    stubFetch({ "GET /api/s": none });
    render(<Reader />);
    expect(await screen.findByLabelText("Enter the code you were given")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Read" })).toBeInTheDocument();
    expect(screen.queryByText("This code doesn't open a published note.")).not.toBeInTheDocument();
  });

  it("asks again after a wrong code", async () => {
    const posted: unknown[] = [];
    stubFetch({
      "GET /api/s": none,
      "POST /api/s": (init) => {
        posted.push(JSON.parse(String(init?.body)));
        return posted.length === 1 ? none() : json(200, copy("Which way is shorter?"));
      },
    });
    render(<Reader />);

    const input = await screen.findByLabelText("Enter the code you were given");
    expect(input).toHaveAttribute("autocapitalize", "characters");
    expect(input).toHaveAttribute("autocorrect", "off");
    expect(input).toHaveAttribute("spellcheck", "false");
    expect(input).not.toHaveAttribute("aria-invalid", "true");
    await userEvent.type(input, "wrong");
    await userEvent.click(screen.getByRole("button", { name: "Read" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This code doesn't open a published note.");
    expect(screen.getByLabelText("Enter the code you were given")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Enter the code you were given")).toHaveAttribute("aria-describedby", alert.id);
    expect(alert.id).not.toBe("");

    await userEvent.clear(screen.getByLabelText("Enter the code you were given"));
    await userEvent.type(screen.getByLabelText("Enter the code you were given"), code);
    await userEvent.click(screen.getByRole("button", { name: "Read" }));
    expect(await screen.findByRole("heading", { name: "Questions on routing" })).toBeInTheDocument();
    expect(posted).toEqual([{ code: "wrong" }, { code }]);
  });

  it("asks for the password of a locked link, and again after a wrong one", async () => {
    history.replaceState(null, "", `/s#${code}`);
    const posted: unknown[] = [];
    const answers = [
      json(403, { error: "This link asks for a password.", type: "reader-password-needed" }),
      json(403, { error: "The password is wrong.", type: "reader-password-wrong" }),
      json(200, copy("Which way is shorter?")),
    ];
    stubFetch({
      "POST /api/s": (init) => {
        posted.push(JSON.parse(String(init?.body)));
        return answers.shift()!;
      },
    });
    render(<Reader />);

    const field = await screen.findByLabelText("This note asks for a password. Enter the one you were given.");
    expect(field).toHaveAttribute("type", "password");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await userEvent.type(field, "a guess");
    await userEvent.click(screen.getByRole("button", { name: "Read" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This password doesn't open the note.");
    await userEvent.clear(screen.getByLabelText(/asks for a password/));
    await userEvent.type(screen.getByLabelText(/asks for a password/), "correct horse battery");
    await userEvent.click(screen.getByRole("button", { name: "Read" }));
    expect(await screen.findByRole("heading", { name: "Questions on routing" })).toBeInTheDocument();
    expect(posted).toEqual([{ code }, { code, password: "a guess" }, { code, password: "correct horse battery" }]);
  });

  it("asks for the code when a reload finds the password changed", async () => {
    stubFetch({ "GET /api/s": () => json(403, { error: "This link asks for a password.", type: "reader-password-needed" }) });
    render(<Reader />);
    expect(await screen.findByLabelText("Enter the code you were given")).toBeInTheDocument();
  });

  it("waits while a code is read, and keeps only the latest answer", async () => {
    const answers = [deferred(), deferred()];
    let posts = 0;
    stubFetch({ "GET /api/s": none, "POST /api/s": () => answers[posts++].promise });
    render(<Reader />);

    const input = await screen.findByLabelText("Enter the code you were given");
    await userEvent.type(input, "wrong");
    await userEvent.click(screen.getByRole("button", { name: "Read" }));
    await waitFor(() => expect(posts).toBe(1));
    expect(screen.getByRole("button", { name: "Read" })).toBeDisabled();
    expect(screen.getByRole("form", { name: "Read a published note" })).toHaveAttribute("aria-busy", "true");

    // The button waits; a form can still be sent another way, and then only the latest answer counts.
    await userEvent.clear(input);
    await userEvent.type(input, code);
    fireEvent.submit(screen.getByRole("form", { name: "Read a published note" }));
    await waitFor(() => expect(posts).toBe(2));

    answers[1].resolve(json(200, copy("Which way is shorter?")));
    expect(await screen.findByRole("heading", { name: "Questions on routing" })).toBeInTheDocument();
    answers[0].resolve(none());
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole("heading", { name: "Questions on routing" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Enter the code you were given")).not.toBeInTheDocument();
  });

  it("opens the code of a changed address after a wrong one", async () => {
    history.replaceState(null, "", "/s#WRONG");
    stubFetch({ "POST /api/s": (init) => (JSON.parse(String(init?.body)).code === code ? json(200, copy("Which way is shorter?")) : none()) });
    render(<Reader />);
    expect(await screen.findByText("This code doesn't open a published note.")).toBeInTheDocument();

    location.hash = `#${code}`;
    expect(await screen.findByRole("heading", { name: "Questions on routing" })).toBeInTheDocument();
    expect(screen.queryByText("This code doesn't open a published note.")).not.toBeInTheDocument();
    expect(location.hash).toBe("");
  });

  it("reads no address within the copy, nor an empty one, as a code", async () => {
    history.replaceState(null, "", `/s#${code}`);
    const fetch = stubFetch({ "POST /api/s": () => json(200, copy("Which way is shorter?")) });
    const posts = () => fetch.mock.calls.filter(([, init]) => init?.method === "POST").length;
    render(<Reader />);
    expect(await screen.findByRole("heading", { name: "Questions on routing" })).toBeInTheDocument();

    for (const hash of ["#kn-1", "#/1", "#n1", ""]) {
      location.hash = hash;
      await new Promise((r) => setTimeout(r, 20));
      expect(posts()).toBe(1);
      expect(screen.getByRole("heading", { name: "Questions on routing" })).toBeInTheDocument();
    }
  });

  it("drops the copy shown while the new code is read", async () => {
    history.replaceState(null, "", `/s#${code}`);
    const later = deferred();
    let posts = 0;
    const fetch = stubFetch({ "POST /api/s": () => (posts++ === 0 ? json(200, copy("Which way is shorter?")) : later.promise) });
    render(<Reader />);
    expect(await screen.findByRole("heading", { name: "Questions on routing" })).toBeInTheDocument();
    const replaceState = vi.spyOn(history, "replaceState");

    location.hash = "#OTHER";
    expect(await screen.findByText("Loading …")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Questions on routing" })).not.toBeInTheDocument();
    await waitFor(() => expect(posts).toBe(2));
    expect(replaceState).toHaveBeenCalledWith(null, "", "/s");
    expect(replaceState.mock.invocationCallOrder[0]).toBeLessThan(fetch.mock.invocationCallOrder[1]);
    expect(fetch.mock.calls[1][1]?.body).toBe(JSON.stringify({ code: "OTHER" }));
    later.resolve(none());
  });

  it("sends one request for a changed address under StrictMode", async () => {
    history.replaceState(null, "", "/s#WRONG");
    const fetch = stubFetch({ "POST /api/s": () => none() });
    const { unmount } = render(
      <StrictMode>
        <Reader />
      </StrictMode>,
    );
    expect(await screen.findByText("This code doesn't open a published note.")).toBeInTheDocument();

    location.hash = `#${code}`;
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 20));
    expect(fetch).toHaveBeenCalledTimes(2);

    // A listener left behind would read the next code too: the first one cleans the hash, so only this shows it.
    unmount();
    location.hash = `#${code}`;
    await new Promise((r) => setTimeout(r, 20));
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("says when the server reads no published notes, and when there were too many tries", async () => {
    stubFetch({ "GET /api/s": () => json(404, { error: "Published notes can't be read on this server.", type: "publishing-off" }) });
    const { unmount } = render(<Reader />);
    expect(await screen.findByText("Published notes can't be read on this server.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Enter the code you were given")).not.toBeInTheDocument();
    unmount();

    stubFetch({ "GET /api/s": () => json(429, { error: "Too many attempts; try again in a minute." }) });
    render(<Reader />);
    expect(await screen.findByText("Too many tries; wait a minute and try again.")).toBeInTheDocument();
  });

  it("renders no raw HTML and no dangerous links", async () => {
    const markdown = "<img src=x onerror=alert(1)>\n\n[x](javascript:alert(1))\n\n![a](https://example.org/t.png)\n\n<a href=\"https://example.org\">raw</a>\n\n![b](f/7)";
    const fetch = stubFetch({ "GET /api/s": () => json(200, copy(markdown)) });
    const { container } = render(<Reader />);

    expect(await screen.findByRole("heading", { name: "Questions on routing" })).toBeInTheDocument();
    expect(screen.getByText("x")).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector('a[href^="javascript"]')).toBeNull();
    expect(container.querySelector("a")).toBeNull();
    expect(container.querySelector("[onerror]")).toBeNull();
    // Skipped, not shown as text either.
    expect(container.textContent).not.toMatch(/onerror|<a /);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("shows copied images from blob urls", async () => {
    const urls = blobUrls();
    const fetch = stubFetch({
      "GET /api/s": () => json(200, copy("![flow.jpg](f/0)", [{ index: 0, mediaType: "image/jpeg" }])),
      "GET /api/s/files/0": () => new Response(new Uint8Array([0xff, 0xd8, 0xff]), { status: 200, headers: { "Content-Type": "image/jpeg" } }),
    });
    const { unmount } = render(<Reader />);

    const img = await screen.findByRole("img", { name: "flow.jpg" });
    expect(img.getAttribute("src")).toMatch(/^blob:/);
    expect(filesFetched(fetch, 0)).toBe(1);
    // With the copy's id: the reader cookie may be another tab's copy's by now.
    const init = fetch.mock.calls.find(([url]) => String(url).endsWith("/api/s/files/0"))![1]!;
    expect(new Headers(init.headers).get("X-Kumbu-Copy")).toBe(copyId);
    expect(init.credentials).toBe("same-origin");
    unmount();
    expect(urls.revoke).toHaveBeenCalledWith(img.getAttribute("src"));
  });

  it("sizes a copied image as its alt says, as Obsidian writes it (ADR 0115)", async () => {
    blobUrls();
    stubFetch({
      "GET /api/s": () => json(200, copy("![flow.jpg\\|300](f/0)\n\n![flow.jpg\\|200x100](f/0)", [{ index: 0, mediaType: "image/jpeg" }])),
      "GET /api/s/files/0": () => new Response(new Uint8Array([0xff, 0xd8, 0xff]), { status: 200, headers: { "Content-Type": "image/jpeg" } }),
    });
    render(<Reader />);
    const [one, two] = await screen.findAllByRole("img", { name: "flow.jpg" });
    expect(one).toHaveAttribute("width", "300");
    expect(one).not.toHaveAttribute("height");
    expect(two).toHaveAttribute("width", "200");
    expect(two).toHaveAttribute("height", "100");
  });

  it("draws a copied SVG in the page, rebuilt without what could run", async () => {
    const urls = blobUrls();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20" onload="alert(1)"><script>alert(2)</script><rect width="10" height="10" fill="currentColor"/></svg>';
    stubFetch({
      "GET /api/s": () => json(200, copy("![loop.svg](f/0)", [{ index: 0, mediaType: "image/svg+xml" }])),
      "GET /api/s/files/0": () => new Response(svg, { status: 200, headers: { "Content-Type": "image/svg+xml" } }),
    });
    const { container } = render(<Reader />);

    const drawing = await screen.findByRole("img", { name: "loop.svg" });
    expect(drawing.tagName).toBe("svg");
    expect(drawing.querySelector("rect")).toHaveAttribute("fill", "currentColor");
    expect(drawing).not.toHaveAttribute("onload");
    expect(container.querySelector("script, img")).toBeNull();
    expect(urls.create).not.toHaveBeenCalled();
  });

  it("fetches each file once when the page renders again", async () => {
    blobUrls();
    const fetch = stubFetch({
      "GET /api/s": () => json(200, copy("![flow.jpg](f/0)", [{ index: 0, mediaType: "image/jpeg" }])),
      "GET /api/s/files/0": () => new Response(new Uint8Array([0xff, 0xd8, 0xff]), { status: 200, headers: { "Content-Type": "image/jpeg" } }),
    });
    const { rerender } = render(<Reader />);
    await screen.findByRole("img", { name: "flow.jpg" });

    rerender(<Reader />);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole("img", { name: "flow.jpg" })).toBeInTheDocument();
    expect(filesFetched(fetch, 0)).toBe(1);
  });

  it("shows an image that does not load as its name", async () => {
    blobUrls();
    stubFetch({
      "GET /api/s": () => json(200, copy("![flow.jpg](f/0)", [{ index: 0, mediaType: "image/jpeg" }])),
      "GET /api/s/files/0": () => new Response(new Uint8Array([0]), { status: 200, headers: { "Content-Type": "image/jpeg" } }),
    });
    render(<Reader />);

    fireEvent.error(await screen.findByRole("img", { name: "flow.jpg" }));
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByText("flow.jpg")).toBeInTheDocument();
  });

  it("keeps the note's headings below the title", async () => {
    stubFetch({ "GET /api/s": () => json(200, copy("# One\n\n## Two\n\n### Three\n\n#### Four\n\n##### Five\n\n###### Six")) });
    render(<Reader />);

    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("Questions on routing");
    expect(screen.getByRole("heading", { name: "One" }).tagName).toBe("H2");
    expect(screen.getByRole("heading", { name: "Two" }).tagName).toBe("H3");
    expect(screen.getByRole("heading", { name: "Three" }).tagName).toBe("H4");
    expect(screen.getByRole("heading", { name: "Four" }).tagName).toBe("H5");
    expect(screen.getByRole("heading", { name: "Five" }).tagName).toBe("H6");
    expect(screen.getByRole("heading", { name: "Six" }).tagName).toBe("H6");
  });

  it("copies the note as Markdown, title first", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    stubFetch({ "GET /api/s": () => json(200, copy("1. Which way is shorter?\n2. Is there a list?")) });
    render(<Reader />);

    await userEvent.click(await screen.findByRole("button", { name: "Copy as Markdown" }));
    expect(writeText).toHaveBeenCalledWith("# Questions on routing\n\n1. Which way is shorter?\n2. Is there a list?");
    expect(await screen.findByText("Copied")).toBeInTheDocument();

    writeText.mockRejectedValueOnce(new Error("denied"));
    await userEvent.click(screen.getByRole("button", { name: "Copy as Markdown" }));
    expect(await screen.findByText("Couldn't copy. Select the text and copy it by hand.")).toBeInTheDocument();
  });

  it("makes a link for an AI and shows it with its expiry", async () => {
    const link = "https://kumbu.example.org/s/t/abcdefghijklmnopqrstuvwxyz012345";
    const fetch = stubFetch({
      "GET /api/s": () => json(200, copy("Which way is shorter?")),
      "POST /api/s/ai-links": () => json(200, { link, expiresAt: "2026-11-11T21:40:00Z" }),
    });
    render(<Reader />);

    await userEvent.click(await screen.findByRole("button", { name: "Link for your AI" }));
    expect(await screen.findByRole("textbox", { name: "Link for your AI" })).toHaveValue(link);
    expect(screen.getByRole("textbox", { name: "Link for your AI" })).toHaveAttribute("readonly");
    expect(
      screen.getByText("Valid until 21:40. Anyone with this link can read this note until then: it is for an AI to fetch, not to post in a chat."),
    ).toBeInTheDocument();
    const init = fetch.mock.calls.find(([url]) => String(url).endsWith("/api/s/ai-links"))![1]!;
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("X-Kumbu-Copy")).toBe(copyId);
    expect(init.credentials).toBe("same-origin");
  });

  it("copies the AI link", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const link = "https://kumbu.example.org/s/t/abcdefghijklmnopqrstuvwxyz012345";
    stubFetch({
      "GET /api/s": () => json(200, copy("Which way is shorter?")),
      "POST /api/s/ai-links": () => json(200, { link, expiresAt: "2026-11-11T21:40:00Z" }),
    });
    render(<Reader />);

    await userEvent.click(await screen.findByRole("button", { name: "Link for your AI" }));
    await userEvent.click(await screen.findByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith(link);
    expect(await screen.findByText("Copied")).toBeInTheDocument();
  });

  it("a second press replaces the link", async () => {
    const links = ["https://kumbu.example.org/s/t/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "https://kumbu.example.org/s/t/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"];
    let made = 0;
    stubFetch({
      "GET /api/s": () => json(200, copy("Which way is shorter?")),
      "POST /api/s/ai-links": () => json(200, { link: links[made], expiresAt: made++ === 0 ? "2026-11-11T21:40:00Z" : "2026-11-11T21:45:00Z" }),
    });
    render(<Reader />);

    await userEvent.click(await screen.findByRole("button", { name: "Link for your AI" }));
    expect(await screen.findByRole("textbox", { name: "Link for your AI" })).toHaveValue(links[0]);
    await userEvent.click(screen.getByRole("button", { name: "Link for your AI" }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Link for your AI" })).toHaveValue(links[1]));
    expect(screen.getAllByRole("textbox", { name: "Link for your AI" })).toHaveLength(1);
    expect(screen.getByText(/^Valid until 21:45\./)).toBeInTheDocument();
    expect(screen.queryByText(/^Valid until 21:40\./)).not.toBeInTheDocument();
  });

  it("says so when publishing is off or the link can't be made", async () => {
    const answers: (() => Response)[] = [
      () => json(404, { error: "Published notes can't be read on this server.", type: "publishing-off" }),
      none,
      () => json(429, { error: "Too many attempts; try again in a minute." }),
      () => new Response("", { status: 500 }),
      () => json(200, { link: "https://kumbu.example.org/s/t/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", expiresAt: "2026-11-11T21:40:00Z" }),
      none,
    ];
    let n = 0;
    stubFetch({ "GET /api/s": () => json(200, copy("Which way is shorter?")), "POST /api/s/ai-links": () => answers[n++]() });
    render(<Reader />);
    const press = async () => userEvent.click(await screen.findByRole("button", { name: "Link for your AI" }));

    await press();
    expect(await screen.findByText("Published notes can't be read on this server.")).toBeInTheDocument();
    // Still the note: only the link wasn't made.
    expect(screen.getByRole("heading", { name: "Questions on routing" })).toBeInTheDocument();
    await press();
    expect(await screen.findByText("The link couldn't be made: open the note's link again.")).toBeInTheDocument();
    expect(screen.queryByText("Published notes can't be read on this server.")).not.toBeInTheDocument();
    await press();
    expect(await screen.findByText("Too many tries; wait a minute and try again.")).toBeInTheDocument();
    await press();
    expect(await screen.findByText("The link couldn't be made; try again later.")).toBeInTheDocument();
    // A refusal after a link takes the old link away.
    await press();
    expect(await screen.findByRole("textbox", { name: "Link for your AI" })).toBeInTheDocument();
    await press();
    expect(await screen.findByText("The link couldn't be made: open the note's link again.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Link for your AI" })).not.toBeInTheDocument();
  });

  it("opens web links without a referrer", async () => {
    stubFetch({ "GET /api/s": () => json(200, copy("[the map](https://example.org/map) and [Bob](mailto:bob@example.org)")) });
    render(<Reader />);

    const link = await screen.findByRole("link", { name: "the map" });
    expect(link).toHaveAttribute("href", "https://example.org/map");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer nofollow");
    const mail = screen.getByRole("link", { name: "Bob" });
    expect(mail).toHaveAttribute("href", "mailto:bob@example.org");
    expect(mail).not.toHaveAttribute("target");
  });
});

describe("Mermaid on the reader page", () => {
  const plan = "The pump needs a new controller.\n\n```mermaid\nflowchart LR\n  Sensor --> Controller --> Pump\n```\n";

  // Drawing a diagram puts inline styles into the document, which this page's CSP (style-src 'self') refuses.
  it("shows a mermaid block as code", async () => {
    stubFetch({ "GET /api/s": () => json(200, copy(plan)) });
    const { container } = render(<Reader />);

    expect(await screen.findByText("The pump needs a new controller.")).toBeInTheDocument();
    const code = container.querySelector("pre > code.language-mermaid");
    expect(code).toHaveTextContent("flowchart LR Sensor --> Controller --> Pump");
    expect(code?.closest("pre")).toBeVisible();
    expect(screen.queryByRole("img")).toBeNull();
    await vi.dynamicImportSettled();
    expect(mermaid.loads).toBe(0);
  });

  it("Copy as Markdown keeps the mermaid source", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    stubFetch({ "GET /api/s": () => json(200, copy(plan)) });
    render(<Reader />);

    await userEvent.click(await screen.findByRole("button", { name: "Copy as Markdown" }));
    expect(writeText).toHaveBeenCalledWith(`# Questions on routing\n\n${plan}`);
    expect(writeText.mock.calls[0]).toEqual([expect.stringContaining("```mermaid\nflowchart LR\n  Sensor --> Controller --> Pump\n```")]);
  });
});

describe("Block ids on the reader page", () => {
  const plan = "The pump needs a new controller. ^controller\n";

  it("hides block ids", async () => {
    stubFetch({ "GET /api/s": () => json(200, copy(plan)) });
    const { container } = render(<Reader />);

    expect(await screen.findByText("The pump needs a new controller.")).toBeInTheDocument();
    expect(container).not.toHaveTextContent("^controller");
  });

  it("Copy as Markdown keeps them", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    stubFetch({ "GET /api/s": () => json(200, copy(plan)) });
    render(<Reader />);

    await userEvent.click(await screen.findByRole("button", { name: "Copy as Markdown" }));
    expect(writeText).toHaveBeenCalledWith(`# Questions on routing\n\n${plan}`);
    expect(writeText.mock.calls[0]).toEqual([expect.stringContaining("controller. ^controller")]);
  });
});

describe("snapshotText", () => {
  it("names the snapshot's time", () => {
    expect(snapshotText("2026-11-05T14:32:00Z", "UTC")).toBe("Snapshot of 5 Nov 2026, 14:32");
    expect(snapshotText("2026-11-05T14:32:00Z", "Asia/Tokyo")).toBe("Snapshot of 5 Nov 2026, 23:32");
  });

  describe("a bundle", () => {
    const bundle = {
      ...copy("See [Plan](#kn-1/Big%20idea), [Gone](#kn-7) and ![Budget](#kn-2)."),
      notes: [
        { id: 0, title: "Questions on routing", markdown: "See [Plan](#kn-1/Big%20idea), [Gone](#kn-7) and ![Budget](#kn-2).", depth: 0, files: [] },
        { id: 1, title: "Plan", markdown: "## Big idea\n\nBack to [the start](#kn-0).", depth: 1, files: [] },
        { id: 2, title: "Budget", markdown: "Spend less. ![Plan](#kn-1)", depth: 1, files: [] },
      ],
    };

    it("finds an embed's part below a heading with closing hashes and trailing blanks", () => {
      expect(sectionOf("# Intro\ntext\n## Big idea ##  \nbody\n## Next\nx", "Big idea")).toBe("## Big idea ##  \nbody");
    });

    it("reads a heading's link by its text, also when its address holds brackets", () => {
      expect(sectionOf("## See [the plan](Plan[1].md)\nx", "see the plan")).toBe("## See [the plan](Plan[1].md)\nx");
    });

    it("goes between its notes, with contents, and shows an embedded note in place", async () => {
      Element.prototype.scrollIntoView = vi.fn();
      stubFetch({ "GET /api/s": () => json(200, bundle) });

      render(<Reader />);

      expect(await screen.findByText(/Spend less\./)).toBeInTheDocument();
      // A note that left the copy is its text; one embedded inside an embed is a link.
      expect(screen.queryByRole("link", { name: "Gone" })).not.toBeInTheDocument();
      expect(screen.getByText(/Gone/)).toBeInTheDocument();
      await userEvent.click(screen.getAllByRole("link", { name: "Plan" })[0]);
      expect(await screen.findByRole("heading", { level: 1, name: "Plan" })).toBeInTheDocument();
      expect(location.hash).toBe("#/1");
      await userEvent.click(screen.getByRole("button", { name: "Contents" }));
      const contents = screen.getByRole("navigation", { name: "Contents" });
      expect(contents).toHaveTextContent("Questions on routingPlanBudget");
      await userEvent.click(within(contents).getByRole("link", { name: "Budget" }));
      expect(await screen.findByRole("heading", { level: 1, name: "Budget" })).toBeInTheDocument();
    });

    it("opens the note the address names on a reload", async () => {
      history.replaceState(null, "", "/s#/2");
      const fetch = stubFetch({ "GET /api/s": () => json(200, bundle) });

      render(<Reader />);

      expect(await screen.findByRole("heading", { level: 1, name: "Budget" })).toBeInTheDocument();
      expect(fetch.mock.calls[0][1]?.method ?? "GET").toBe("GET");
    });

    it("shows an embedded section alone", async () => {
      Element.prototype.scrollIntoView = vi.fn();
      const sections = {
        ...copy("![Plan](#kn-1/Big%20idea)"),
        notes: [
          { id: 0, title: "Questions on routing", markdown: "![Plan](#kn-1/Big%20idea)", depth: 0, files: [] },
          { id: 1, title: "Plan", markdown: "Opening words.\n\n## Big idea\n\nThink big.\n\n### Detail\n\nSmall print.\n\n## Later\n\nNot now.", depth: 1, files: [] },
        ],
      };
      stubFetch({ "GET /api/s": () => json(200, sections) });

      render(<Reader />);

      expect(await screen.findByText("Think big.")).toBeInTheDocument();
      expect(screen.getByText("Small print.")).toBeInTheDocument();
      expect(screen.queryByText("Opening words.")).not.toBeInTheDocument();
      expect(screen.queryByText("Not now.")).not.toBeInTheDocument();
    });

    it("keeps a link's escapes but the brackets when its note left the copy", () => {
      const left = { ...bundle, notes: [{ ...bundle.notes[0], markdown: "See [a \\*b\\* \\[c\\]](#kn-7)." }, bundle.notes[1]] };
      expect(copyMarkdown(left).split("\n")[2]).toBe("See a \\*b\\* [c].");
    });

    it("finds a link's start past brackets in its text, nested or escaped", () => {
      const left = { ...bundle, notes: [{ ...bundle.notes[0], markdown: "See [the [draft] budget](#kn-7) and [it](#kn-1)." }, bundle.notes[1]] };
      expect(copyMarkdown(left).split("\n")[2]).toBe("See the [draft] budget and [it](#n1).");
    });

    it("copies a line of many opening brackets in the time of an ordinary note", () => {
      const long = { ...bundle, notes: [{ ...bundle.notes[0], markdown: "[".repeat(80_000) }, bundle.notes[1]] };
      const start = performance.now();
      copyMarkdown(long);
      expect(performance.now() - start).toBeLessThan(500);
    });

    it("copies the whole bundle as Markdown", () => {
      expect(copyMarkdown(bundle)).toBe(
        "# Questions on routing\n\nSee [Plan](#n1), Gone and ![Budget](#n2).\n\n---\n\n# Plan {#n1}\n\n## Big idea\n\nBack to [the start](#n0).\n\n---\n\n# Budget {#n2}\n\nSpend less. ![Plan](#n1)",
      );
    });
  });
});
