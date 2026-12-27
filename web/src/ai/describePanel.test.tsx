// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dismissToast } from "../components/Toast";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { aiInfo, aiVault, autoResolved, noModel, resolvedTo } from "../test/ai";
import { fakeApi, json, renderApp, user } from "../test/app";
import type { DescribeBody } from "./api";
import { useDescription } from "./describe";

// The test setup drops a request's signal, so what ends a run is read where it is handed over.
const signals = vi.hoisted((): AbortSignal[] => []);
vi.mock("./api", async (actual) => {
  const real = await actual<typeof import("./api")>();
  return { ...real, describePicture: (body: DescribeBody, signal: AbortSignal) => (signals.push(signal), real.describePicture(body, signal)) };
});

const { createObjectURL, revokeObjectURL } = URL;
beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:file");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  signals.length = 0;
  dismissToast();
  cleanup();
  useSession.getState().reset();
  useEditor.getState().reset();
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
});

const picture = "/Work/shots/board.png";
const content = "# Shed\n\n![[board.png]]\n\nNext.\n";
const start = { t: "start", level: "balanced", model: "Claude Sonnet 5.5", upstream: "Anthropic", effort: "medium", mode: "show" };
const line = (frame: object) => new TextEncoder().encode(JSON.stringify(frame) + "\n");
const stream = (...frames: object[]) =>
  new Response(new ReadableStream<Uint8Array>({ start: (c) => (frames.forEach((f) => c.enqueue(line(f))), c.close()) }), { headers: { "Content-Type": "application/x-ndjson" } });
const full = () => stream(start, { t: "text", d: "A board." }, { t: "text", d: "\n\nPlan" }, { t: "done", stop: "end_turn", in: 1, out: 1 });
/** An answer that says how it began and then goes on until it is ended. */
const endless = () => new Response(new ReadableStream<Uint8Array>({ start: (c) => (c.enqueue(line(start)), c.enqueue(line({ t: "text", d: "A bo" }))) }), { headers: { "Content-Type": "application/x-ndjson" } });

const word = "> [!described] Description\n> A board.\n>\n> Plan";
const described = `# Shed\n\n![[board.png]]\n\n${word}\n\nNext.\n`;

/** The server: a note that embeds a picture beside others, in a vault and with marks as `given` says; a write on another version is a 409. */
function server({ text = content, vault = {}, ai = aiInfo as object | null, aiOf = aiVault as object, marks = {}, noteMarks = {}, taken = [] as string[], run = full as () => Response, folder = "/Work/shots" } = {}) {
  const note = { content: text, n: 1 };
  const runs: object[] = [];
  const puts: { path: string; content: string; version?: string }[] = [];
  const view = () => ({ path: "/Work/Shed.md", content: note.content, version: `v${note.n}`, lastWriter: "ada", lastWriteAt: "2026-12-08T09:00:00Z", current: true, readOnlyMine: false, readOnlyOwner: false, notForAiMine: false, notForAiOwner: false, ...noteMarks });
  const file = (name: string) => ({ name, path: `${folder}/${name}`, size: 10, kind: "image", mediaType: "image/png", ...(name === "board.png" ? marks : {}) });
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ id: "v1", name: "Work", notes: 1, embeddings: "internal", pending: false, canWrite: true, level: "owner", readOnlyMine: false, readOnlyOwner: false, notForAi: false, ...vault }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/tree": () =>
      json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [{ name: folder.slice(6), path: folder, folders: [], notes: ["board.png", "other.png"].map(file) }], notes: [{ name: "Shed.md", path: "/Work/Shed.md", size: 10 }] } }),
    "GET /api/notes/Work/Shed.md": () => json(200, view()),
    "GET /api/notes/*": (r) => json(200, { ...view(), path: decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length)), content: "new" }),
    "GET /api/links/*": () => json(200, [{ line: 3, raw: "![[board.png]]", path: picture, kind: "attachment", status: "ok" }]),
    "GET /api/files/*": () => new Response(new Uint8Array([0x89]), { headers: { "Content-Type": "image/png" } }),
    "GET /api/version/*": (r) => json(200, { path: decodeURIComponent(new URL(r.url).pathname.slice("/api/version".length)), version: "p1", lastWriter: "ada", lastWriteAt: "2026-12-08T09:00:00Z", lastWriterKind: "person", kind: "image", mediaType: "image/png", size: 10, width: 10, height: 10 }),
    "GET /api/ai": () => (ai ? json(200, ai) : json(404, { error: "No." })),
    "GET /api/ai/vaults/Work": () => json(200, aiOf),
    "POST /api/ai/describe": async (r) => {
      runs.push(await r.json());
      return run();
    },
    "PATCH /api/account/settings": () => json(200, {}),
    "PUT /api/notes/*": async (r) => {
      const path = decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
      const sent = (await r.json()) as { content: string; version?: string };
      if (taken.includes(path)) return json(409, { error: "Taken.", current: view() });
      if (path === "/Work/Shed.md" && sent.version !== `v${note.n}`) return json(409, { error: "Changed.", current: view() });
      puts.push({ path, ...sent });
      if (path === "/Work/Shed.md") Object.assign(note, { content: sent.content, n: note.n + 1 });
      return json(200, { ...view(), path, content: sent.content });
    },
    "GET /*": () => json(404, { error: "Not here" }),
  });
  return { runs, puts, note };
}

const paths = [picture, "/Work/shots/other.png"];
const view = (path = picture, state: object = { paths, note: "/Work/Shed.md" }) => renderApp(["/notes/Work/Shed.md", { pathname: `/view${path}`, state }]);
const viewer = async (name = "board.png") => within(await screen.findByRole("dialog", { name }));
async function openBee() {
  await userEvent.click(await (await viewer()).findByRole("button", { name: "AI" }));
  return within(await screen.findByRole("menu", { name: "AI" })).getByRole("menuitem", { name: /^Describe image/ });
}
async function describeIt() {
  const item = await openBee();
  await waitFor(() => expect(item).toBeEnabled());
  await userEvent.click(item);
  return within(await screen.findByRole("region", { name: "AI result" }));
}
const done = (panel: Awaited<ReturnType<typeof describeIt>>) => waitFor(() => expect(panel.getByRole("status")).toHaveTextContent(/^Done in/));
const buttons = (panel: Awaited<ReturnType<typeof describeIt>>) => panel.getAllByRole("button").map((b) => b.textContent).filter(Boolean);

describe("a picture for a provider she wasn't told of (ADR 0228)", () => {
  it("is sent only after the yes", async () => {
    let first = true;
    const { runs } = server({ run: () => (first ? ((first = false), json(409, { error: "Text would go to Anthropic for the first time.", type: "anthropic", code: "ai-provider-untold" })) : full()) });
    view();
    const panel = await describeIt();
    const asked = within(await screen.findByRole("dialog", { name: "This picture goes to Anthropic" }));
    expect(panel.getByText("Nothing was sent.")).toBeInTheDocument();
    await userEvent.click(asked.getByRole("button", { name: "Send to Anthropic" }));
    await done(panel);
    expect(panel.getByText("A board.")).toBeInTheDocument();
    expect(runs).toHaveLength(2);
  });
});

describe("the bee in the viewer (understanding documents design §1)", () => {
  it("isn't there without AI actions, for an earlier version or for another kind of file", async () => {
    server({ ai: null });
    view();
    await viewer();
    await screen.findByRole("img", { name: "board.png" });
    expect(screen.queryByRole("button", { name: "AI" })).not.toBeInTheDocument();
    cleanup();

    server();
    renderApp(["/", `/view${picture}?version=p0`]);
    await viewer();
    await waitFor(() => expect(screen.getByText("Earlier version · read only")).toBeInTheDocument());
    expect((await viewer()).queryByRole("button", { name: "AI" })).not.toBeInTheDocument();
  });

  it("chips the level and the model that reads pictures", async () => {
    server({ aiOf: { ...aiVault, resolvedVision: { ...autoResolved, balanced: resolvedTo("claude-opus-5-5", "Claude Opus 5.5", "high") } } });
    view();
    const item = await openBee();
    await waitFor(() => expect(item).toHaveTextContent("Balanced · Claude Opus 5.5"));
  });

  it.each([
    ["the file's mark", { marks: { notForAiMine: true } }, "This file is Not for AI"],
    ["the vault's mark", { vault: { notForAi: true } }, "This vault is Not for AI"],
    ["adult mode off", { ai: { ...aiInfo, adultMode: false }, aiOf: { ...aiVault, adult: true } }, "This server has adult mode off, so adult vaults have no AI actions."],
    ["no model that reads pictures", { aiOf: { ...aiVault, resolvedVision: { ...autoResolved, balanced: noModel("None of your models for this level can read pictures.") } } }, "None of your models for this level can read pictures."],
  ])("greys it out with the reason: %s", async (_, given, reason) => {
    server(given);
    view();
    const item = await openBee();
    await waitFor(() => expect(item).toHaveAttribute("title", reason));
    expect(item).toBeDisabled();
  });

  it("leads to the settings without a provider", async () => {
    server({ ai: { ...aiInfo, connected: [] } });
    const router = view();
    await userEvent.click(await openBee());
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/services/ai-actions"));
  });

  it("closes the result with Escape first, then the viewer", async () => {
    server();
    view();
    await done(await describeIt());
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: "AI result" })).not.toBeInTheDocument();
    await viewer();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "board.png" })).not.toBeInTheDocument());
  });

  it("closes its menu with Escape, not the viewer", async () => {
    server();
    const router = view();
    await openBee();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/view/Work/shots/board.png");
  });
});

describe("the description of a picture (understanding documents design §2)", () => {
  it("streams beside the picture, on its version and in the interface's language, and runs again at another level", async () => {
    const { runs } = server();
    view();
    const panel = await describeIt();
    await done(panel);
    expect(runs[0]).toEqual({ vault: "Work", path: "shots/board.png", version: "p1", level: "balanced", language: "en" });
    expect(panel.getByText("A board.")).toBeInTheDocument();
    expect(panel.getByRole("status")).toHaveTextContent("Balanced · Claude Sonnet 5.5 via Anthropic · medium");
    expect(screen.getByRole("img", { name: "board.png" })).toBeInTheDocument();
    await userEvent.click(panel.getByRole("button", { name: "Thorough" }));
    await waitFor(() => expect(runs[1]).toMatchObject({ level: "thorough" }));
    await done(panel);
    // The level is remembered for the next picture.
    expect(await openBee()).toHaveTextContent("Thorough");
  });

  it("stops with the text so far, to copy only", async () => {
    server({ run: endless });
    view();
    const panel = await describeIt();
    await panel.findByText("A bo");
    await userEvent.click(panel.getByRole("button", { name: "Stop" }));
    expect(panel.getByRole("status")).toHaveTextContent(/^Stopped after/);
    expect(signals[0].aborted).toBe(true);
    expect(panel.getByText("A bo")).toBeInTheDocument();
    expect(panel.getByRole("button", { name: "Insert in note" })).toBeDisabled();
    expect(panel.getByRole("button", { name: "Copy" })).toBeEnabled();
  });

  it.each([
    ["the panel closes", async () => userEvent.click(screen.getByRole("button", { name: "Close the result" }))],
    ["another file is shown", async () => userEvent.click((await viewer()).getByRole("button", { name: "Next" }))],
    ["the viewer closes", async () => userEvent.click((await viewer()).getByRole("button", { name: "Close" }))],
  ])("ends the run when %s", async (_, leave) => {
    server({ run: endless });
    view();
    await (await describeIt()).findByText("A bo");
    await leave();
    await waitFor(() => expect(signals[0].aborted).toBe(true));
    expect(screen.queryByRole("region", { name: "AI result" })).not.toBeInTheDocument();
  });

  it.each([
    ["no-pictures", /^This model may not be able to read pictures/],
    ["too-long", "This picture is too large for the model."],
    ["rate", "Anthropic has reached its rate limit. Try again in a moment."],
  ])("says what went wrong: %s", async (kind, sentence) => {
    server({ run: () => stream(start, { t: "error", kind }) });
    view();
    expect(await (await describeIt()).findByText(sentence)).toBeInTheDocument();
  });

  it("goes into the note the viewer was opened from, below the picture, and back to it", async () => {
    const { puts } = server();
    const router = renderApp("/notes/Work/Shed.md");
    await userEvent.click(await screen.findByRole("link", { name: "Open the image board.png" }));
    const panel = await describeIt();
    await done(panel);
    expect(panel.getByText(/below the picture in “Shed”/)).toBeInTheDocument();
    await userEvent.click(panel.getByRole("button", { name: "Insert in note" }));
    await waitFor(() => expect(puts).toEqual([{ path: "/Work/Shed.md", content: described, version: "v1" }]));
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/Shed.md"));
    expect(screen.getByText("The description is below the picture in “Shed” now.")).toBeInTheDocument();
  });

  it("keeps the note while paging, and offers no Insert for a picture it doesn't embed", async () => {
    server();
    const router = view();
    await userEvent.click(await (await viewer()).findByRole("button", { name: "Next" }));
    await viewer("other.png");
    expect(router.state.location.state).toMatchObject({ note: "/Work/Shed.md" });
    await userEvent.click(await (await viewer("other.png")).findByRole("button", { name: "AI" }));
    const item = screen.getByRole("menuitem", { name: /^Describe image/ });
    await waitFor(() => expect(item).toBeEnabled());
    await userEvent.click(item);
    const panel = within(await screen.findByRole("region", { name: "AI result" }));
    await done(panel);
    expect(panel.queryByRole("button", { name: "Insert in note" })).not.toBeInTheDocument();
    expect(panel.getByRole("button", { name: "New note" })).toBeEnabled();
  });

  it("offers to replace the description that stands there", async () => {
    const { puts } = server({ text: "# Shed\n\n![[board.png]]\n\n> [!described]\n> Old.\n\nNext.\n" });
    view();
    const panel = await describeIt();
    await done(panel);
    await userEvent.click(panel.getByRole("button", { name: "Replace description" }));
    await waitFor(() => expect(puts[0]?.content).toBe(described));
  });

  it("writes nothing over a note changed meanwhile, says so, and goes in on the next press", async () => {
    const { puts, note } = server();
    view();
    const panel = await describeIt();
    await done(panel);
    Object.assign(note, { content: `Before.\n\n${content}`, n: 2 });
    await userEvent.click(panel.getByRole("button", { name: "Insert in note" }));
    expect(await panel.findByText(/^The note changed meanwhile/)).toBeInTheDocument();
    expect(puts).toEqual([]);
    await userEvent.click(panel.getByRole("button", { name: "Insert in note" }));
    await waitFor(() => expect(puts).toEqual([{ path: "/Work/Shed.md", content: `Before.\n\n${described}`, version: "v2" }]));
  });

  it("goes through the editor where the note is open in Edit mode, with what was written there", async () => {
    const { puts } = server();
    const router = renderApp("/notes/Work/Shed.md");
    await userEvent.click(await screen.findByRole("button", { name: "Write" }));
    const editor = EditorView.findFromDOM(await screen.findByRole("textbox", { name: "Markdown source" }))!;
    await act(async () => editor.dispatch({ changes: { from: editor.state.doc.length, insert: "More.\n" }, userEvent: "input.type" }));
    await act(() => router.navigate(`/view${picture}`, { state: { paths, note: "/Work/Shed.md" } }));
    const panel = await describeIt();
    await done(panel);
    await userEvent.click(panel.getByRole("button", { name: "Insert in note" }));
    await waitFor(() => expect(puts.at(-1)?.content).toBe(`${described}More.\n`));
    expect(editor.state.doc.toString()).toBe(`${described}More.\n`);
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/Shed.md"));
  });

  it("writes no description of a picture replaced since, until it is run again", async () => {
    server();
    const queryClient = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
    const { result, rerender } = renderHook(({ version }) => useDescription(picture, version, "quick"), { wrapper, initialProps: { version: "p1" } });
    await waitFor(() => expect(result.current.run.phase).toBe("done"));
    expect(result.current.stale).toBe(false);
    rerender({ version: "p2" });
    expect(result.current.stale).toBe(true);
    act(() => result.current.again("quick"));
    await waitFor(() => expect(result.current).toMatchObject({ stale: false, run: { phase: "done" } }));
  });

  it("leaves the arrows in the panel to its text", async () => {
    server();
    const router = view();
    const panel = await describeIt();
    await done(panel);
    act(() => panel.getByRole("button", { name: "Copy" }).focus());
    await userEvent.keyboard("{ArrowRight}");
    expect(router.state.location.pathname).toBe(`/view${picture}`);
  });

  it("becomes a note of its own beside the picture, numbered where the name is taken", async () => {
    const { puts } = server({ taken: ["/Work/shots/board.md"] });
    const router = view();
    const panel = await describeIt();
    await done(panel);
    await userEvent.click(panel.getByRole("button", { name: "New note" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/shots/board%202.md"));
    expect(puts).toEqual([{ path: "/Work/shots/board 2.md", content: `![[board.png]]\n\n${word}\n` }]);
  });

  const onlyCopy = ["Quick", "Balanced", "Thorough", "Copy"];
  it.each([
    ["on a drive", { vault: { kind: "webdav" } }, onlyCopy],
    ["in a vault she only reads", { vault: { level: "read", canWrite: false } }, onlyCopy],
    ["in a vault marked read-only", { vault: { readOnlyMine: true } }, onlyCopy],
    ["in a Zotero item's folder", { folder: "/Work/.zotero" }, onlyCopy],
    ["in an article's folder", { folder: "/Work/.wikipedia" }, onlyCopy],
    ["for a note marked read-only", { noteMarks: { readOnlyMine: true } }, ["Quick", "Balanced", "Thorough", "New note", "Copy"]],
    ["for a note its source wrote", { noteMarks: { source: true, external: "wikipedia" } }, ["Quick", "Balanced", "Thorough", "New note", "Copy"]],
  ])("offers what can be done with it %s", async (_, given, expected) => {
    server(given);
    const path = `${"folder" in given ? given.folder : "/Work/shots"}/board.png`;
    view(path, { paths: [path], note: "/Work/Shed.md" });
    const panel = await describeIt();
    await done(panel);
    await waitFor(() => expect(buttons(panel)).toEqual(expected));
  });
});
