// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import DuplicateNotice from "../note/DuplicateNotice";
import { copyText } from "../note/duplicate";
import { useDiscreet } from "../discreet/state";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";
import { useNoteActions } from "./useNoteActions";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
  useDiscreet.setState({ gone: new Set() });
});

const ORIGINAL = "---\nwhen: 2026-11-20\ntags: [plan]\n---\n# inbox\n\nText.";

const note = (path: string) => ({ name: path.split("/").at(-1)!, path, size: 10 });
const tree = (vault: string) => ({ damaged: 0, root: { name: vault, path: `/${vault}`, folders: [], notes: [note(`/${vault}/inbox.md`)] } });
const notePath = (r: Request) => decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
const publication = (link: string) => ({ path: "/Work/inbox.md", snapshotAt: "2026-11-18T09:00:00Z", older: false, changedAt: null, publishedBy: "you", link });
const view = (path: string, content: string, version: string) => ({ path, content, version, lastWriter: "ada", lastWriteAt: "2026-11-18T09:00:00Z" });

/**
 * The server: the open note `/Work/inbox.md` with `content`, saved over by its own PUT; a PUT of any other note is a
 * copy, created unless `taken` says the name is taken. `events` records the inbox's reads and writes and the copies, in order.
 */
function server({
  taken = (_: string): boolean => false,
  failSave = false,
  vaults = [{ name: "Work", notes: 1, embeddings: "internal" }] as unknown[],
  content = ORIGINAL,
  publish = false,
  published = null as string | null,
} = {}) {
  const state = { content, version: "v1", events: [] as string[], copies: [] as { path: string; body: Record<string, unknown> }[], files: [] as { path: string; body: string }[] };
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null, publishEnabled: publish }),
    "GET /api/vaults": () => json(200, vaults),
    ...(publish || published
      ? { "GET /api/vaults/Work/publications": () => json(200, { publications: published ? [publication(published)] : [], unpublishable: [] }) }
      : {}),
    ...(published ? { "GET /api/publications/Work/inbox.md": () => json(200, publication(published)) } : {}),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/tree": () => json(200, tree("Work")),
    "GET /api/vaults/Shared/tree": () => json(200, tree("Shared")),
    "GET /api/account/favourites": () => json(200, { favourites: [] }),
    "GET /api/notes/Work/inbox.md": () => {
      state.events.push("read");
      return json(200, view("/Work/inbox.md", state.content, state.version));
    },
    "PUT /api/notes/Work/inbox.md": async (r) => {
      const body = (await r.json()) as { content: string };
      state.events.push("save");
      if (failSave) return json(500, { error: "" });
      state.content = body.content;
      state.version = `v${Number(state.version.slice(1)) + 1}`;
      return json(200, view("/Work/inbox.md", state.content, state.version));
    },
    "PUT /api/notes/*": async (r) => {
      const path = notePath(r);
      const body = (await r.json()) as Record<string, unknown>;
      state.events.push(`copy ${path}`);
      state.copies.push({ path, body });
      if (taken(path)) return json(409, { error: "There is a note at that path already." });
      return json(201, view(path, body.content as string, "c1"));
    },
    "GET /api/notes/*": (r) => json(200, view(notePath(r), "Text.", "v1")),
    "GET /api/files/*": () => json(404, { error: "There is no such file." }),
    "PUT /api/files/*": async (r) => {
      const path = decodeURIComponent(new URL(r.url).pathname);
      state.files.push({ path, body: await r.text() });
      return json(201, { path, mediaType: "text/plain", size: 1, version: "f1", writtenAt: "2026-11-18T09:00:00Z", writtenBy: "ada" });
    },
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/member-notices": () => json(200, []),
    "GET /api/blame/*": () => json(200, { path: "/Work/inbox.md", version: state.version, content: state.content, earlier: null, dropped: false, writers: [], sections: [] }),
  });
  return state;
}

/** The items' labels, without the shortcut each may show at its end. */
const labels = () => screen.getAllByRole("menuitem").map((item) => item.textContent!);

async function openMenu() {
  await userEvent.click(await screen.findByRole("button", { name: "Note actions" }));
  await screen.findByRole("menuitem", { name: "Note history…" });
}

async function duplicate() {
  await screen.findByRole("heading", { name: "inbox" });
  // Once the favourites are in, the menu is complete.
  await waitFor(() => expect(useEditor.getState().currentPath).toBe("/Work/inbox.md"));
  await openMenu();
  await userEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }));
}

/** The hook for the open note, in a tree of its own beside the app (the dock is hidden in Write mode). */
function actionsBeside(queryClient: QueryClient) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  );
  const shell = { onMove: vi.fn(), onDelete: vi.fn(), onDate: vi.fn(), onFlag: vi.fn() };
  return renderHook(() => useNoteActions("/Work/inbox.md", shell), { wrapper });
}

async function writeMore(queryClient: QueryClient) {
  renderApp("/notes/Work/inbox.md", queryClient);
  const write = await screen.findByRole("button", { name: "Write" });
  await waitFor(() => expect(write).toBeEnabled());
  await userEvent.click(write);
  await userEvent.type(await screen.findByRole("textbox", { name: "Markdown source" }), " more");
}

describe("the note's actions", () => {
  it("offers_the_same_items_as_before", async () => {
    server();
    renderApp("/notes/Work/inbox.md");
    await screen.findByRole("heading", { name: "inbox" });
    await openMenu();
    await screen.findByRole("menuitem", { name: "Add to favourites" });
    // A switch, between the favourites and Duplicate.
    expect(screen.getAllByRole("menuitem", { name: "Add to favourites" })).toHaveLength(1);
    await screen.findByRole("menuitemcheckbox", { name: "Home note of the vault" });
    expect(labels()).toEqual([
      "Find in note",
      "Note history…",
      "Who wrote what",
      "Hide properties",
      "Start presentation…F5",
      "Print or save as PDF…",
      "Export as Word…",
      "Export as .ipynb",
      "Open graph…",
      "Copy wiki link",
      "Copy markdown link",
      "Copy file path",
      "Add to favourites",
      "Duplicate",
      "Rename or move…",
      "Add to calendar…",
      "Hand to agent…",
      "Move to trash",
    ]);
    // Flag is its swatch row, between Rename or move… and Add to calendar….
    expect(within(screen.getByRole("menu")).getByRole("group", { name: "Flag" })).toBeInTheDocument();
  });

  it("write_mode_offers_nothing_that_acts_on_the_saved_text", async () => {
    server({ content: "# inbox\n\nText.", publish: true });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderApp("/notes/Work/inbox.md", queryClient);
    await screen.findByRole("heading", { name: "inbox" });
    const actions = actionsBeside(queryClient);
    const offered = () => actions.result.current.items.map((i) => i.label);
    await waitFor(() => expect(offered()).toEqual(expect.arrayContaining(["Note history…", "Publish…", "Add property…"])));
    await userEvent.click(await screen.findByRole("button", { name: "Write" }));
    await waitFor(() => expect(useEditor.getState().mode).toBe("write"));
    expect(offered()).toContain("Duplicate");
    for (const label of ["Find in note", "Note history…", "Who wrote what", "Hide properties", "Start presentation…", "Publish…", "Add property…"]) expect(offered()).not.toContain(label);
  });

  it("declares_what_needs_a_connection_for_the_menu_to_dim_offline", async () => {
    server({ content: "# inbox\n\nText.", publish: true });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderApp("/notes/Work/inbox.md", queryClient);
    await screen.findByRole("heading", { name: "inbox" });
    const actions = actionsBeside(queryClient);
    await waitFor(() => expect(actions.result.current.items.map((i) => i.label)).toEqual(expect.arrayContaining(["Publish…", "Add to favourites", "Home note of the vault"])));
    const needing = actions.result.current.items.filter((i) => i.needsConnection).map((i) => i.label);
    // Offline design §3: history, blame, move and rename, publishing, the calendar; anything else the copy can't do
    // (duplicating, §4.9; favourites and flags, which only the server writes).
    expect(needing).toEqual([
      "Note history…",
      "Who wrote what",
      "Add to favourites",
      "Home note of the vault",
      "Read-only",
      "Not for AI",
      "Duplicate",
      "Rename or move…",
      "Flag",
      "Add to calendar…",
      "Hand to agent…",
      "Publish…",
      "Prevent publishing",
    ]);
  });

  it("copies_the_published_link_of_a_published_note", async () => {
    server({ publish: true, published: "https://kumbu.example/p/abc123" });
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    renderApp("/notes/Work/inbox.md");
    await screen.findByRole("heading", { name: "inbox" });
    await openMenu();
    await userEvent.click(await screen.findByRole("menuitem", { name: "Copy published link" }));
    expect(writeText).toHaveBeenCalledWith("https://kumbu.example/p/abc123");
    expect(await screen.findByText("Copied")).toBeInTheDocument();
  });

  it("offers_no_published_link_for_a_note_not_published_or_while_publishing_is_off", async () => {
    server({ publish: true });
    renderApp("/notes/Work/inbox.md");
    await screen.findByRole("heading", { name: "inbox" });
    await openMenu();
    await screen.findByRole("menuitem", { name: "Publish…" });
    expect(screen.queryByRole("menuitem", { name: "Copy published link" })).not.toBeInTheDocument();
    cleanup();

    // Switched off, the link reads nothing (publish spec §3.6): the bar offers none either.
    server({ publish: false, published: "https://kumbu.example/p/abc123" });
    renderApp("/notes/Work/inbox.md");
    await screen.findByRole("region", { name: "Publication" });
    await openMenu();
    await screen.findByRole("menuitem", { name: "Add to favourites" });
    expect(screen.queryByRole("menuitem", { name: "Copy published link" })).not.toBeInTheDocument();
  });

  it("who_wrote_what_opens_its_window_over_the_note", async () => {
    server();
    const router = renderApp("/notes/Work/inbox.md");
    await screen.findByRole("heading", { name: "inbox" });
    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "Who wrote what" }));
    expect(await screen.findByRole("dialog", { name: "Who wrote what" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/blame/Work/inbox.md");
  });

  it("no_duplicate_under_archive_or_without_write", async () => {
    server();
    renderApp("/notes/Work/_archive/old.md");
    await screen.findByRole("heading", { name: "old" });
    await openMenu();
    expect(screen.queryByRole("menuitem", { name: "Duplicate" })).not.toBeInTheDocument();
    cleanup();

    server({ vaults: [{ name: "Shared", notes: 1, embeddings: "internal", owner: '"Carol"', level: "read", canWrite: false, shared: true, membership: "m3" }] });
    renderApp("/notes/Shared/inbox.md");
    await screen.findByRole("heading", { name: "inbox" });
    await openMenu();
    expect(screen.queryByRole("menuitem", { name: "Duplicate" })).not.toBeInTheDocument();
  });

  it("duplicate_writes_the_copy_beside", async () => {
    const state = server();
    renderApp("/notes/Work/inbox.md");
    await duplicate();
    await waitFor(() => expect(state.copies).toEqual([{ path: "/Work/Copy of inbox.md", body: { content: copyText(ORIGINAL) } }]));
  });

  it("two_duplicates_in_a_row", async () => {
    const state = server({ taken: (path) => path === "/Work/Copy of inbox.md" });
    renderApp("/notes/Work/inbox.md");
    await duplicate();
    expect(await screen.findByRole("status", { name: "Copy created" })).toHaveTextContent("Copy of inbox 2.md created");
    expect(state.copies.map((c) => c.path)).toEqual(["/Work/Copy of inbox.md", "/Work/Copy of inbox 2.md"]);
  });

  it("gives_up_after_99", async () => {
    const state = server({ taken: () => true });
    renderApp("/notes/Work/inbox.md");
    await duplicate();
    expect(await screen.findByRole("alert")).toHaveTextContent("There are already 99 copies of inbox.md; rename one and try again.");
    expect(state.copies).toHaveLength(99);
    expect(state.copies.at(-1)!.path).toBe("/Work/Copy of inbox 99.md");
    expect(screen.queryByRole("status", { name: "Copy created" })).not.toBeInTheDocument();
  });

  it("saves_unsaved_text_first", async () => {
    const state = server();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await writeMore(queryClient);
    state.events = [];
    const actions = actionsBeside(queryClient);
    act(() => actions.result.current.items.find((i) => i.label === "Duplicate")!.onSelect());
    await waitFor(() => expect(state.events).toEqual(["save", "read", "copy /Work/Copy of inbox.md"]));
    expect(state.content).toContain("more");
    expect(state.copies[0].body).toEqual({ content: copyText(state.content) });
    // Write mode goes on.
    expect(useEditor.getState().mode).toBe("write");
  });

  it("a_failed_save_copies_nothing", async () => {
    const state = server({ failSave: true });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await writeMore(queryClient);
    state.events = [];
    const actions = actionsBeside(queryClient);
    act(() => actions.result.current.items.find((i) => i.label === "Duplicate")!.onSelect());
    await waitFor(() => expect(state.events).toEqual(["save"]));
    await new Promise((r) => setTimeout(r, 50));
    // Neither read nor copied.
    expect(state.events).toEqual(["save"]);
    expect(useEditor.getState().mode).toBe("write");
  });

  it("the_notice_names_the_copy_and_open_opens_it", async () => {
    server();
    const router = renderApp("/notes/Work/inbox.md");
    await duplicate();
    const notice = await screen.findByRole("status", { name: "Copy created" });
    expect(notice).toHaveTextContent("Copy of inbox.md created");
    await userEvent.click(within(notice).getByRole("button", { name: "Open" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/Copy%20of%20inbox.md"));
    expect(screen.queryByRole("status", { name: "Copy created" })).not.toBeInTheDocument();
  });

  it("hiding_the_vault_again_forgets_the_notice_and_the_error", async () => {
    server({ taken: (path) => path !== "/Work/Copy of inbox 3.md" && !path.endsWith(" 4.md") });
    renderApp("/notes/Work/inbox.md");
    await duplicate();
    await screen.findByRole("status", { name: "Copy created" });
    act(() => useDiscreet.setState({ gone: new Set(["Work"]) }));
    expect(screen.queryByRole("status", { name: "Copy created" })).not.toBeInTheDocument();
    cleanup();
    useDiscreet.setState({ gone: new Set() });

    server({ taken: () => true });
    renderApp("/notes/Work/inbox.md");
    await duplicate();
    expect(await screen.findByRole("alert")).toHaveTextContent("99 copies of inbox.md");
    act(() => useDiscreet.setState({ gone: new Set(["Work"]) }));
    expect(screen.queryByText(/99 copies of inbox\.md/)).not.toBeInTheDocument();
  });

  it("a_copy_made_after_hiding_names_nothing", async () => {
    // Hidden while the unsaved text is being saved: the copy is made after, and its notice would name it.
    const listed: unknown[] = [{ name: "Work", notes: 1, embeddings: "internal" }];
    const state = server({ vaults: listed });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let release = () => {};
    const saved = new Promise<void>((resolve) => (release = resolve));
    const fetch = globalThis.fetch;
    vi.stubGlobal("fetch", async (r: Request) => {
      if (r.method === "PUT" && notePath(r) === "/Work/inbox.md") await saved;
      return fetch(r);
    });
    await writeMore(queryClient);
    // Shift+F10: the palette at the note's level.
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Markdown source" }), { key: "F10", code: "F10", shiftKey: true });
    await userEvent.click(await screen.findByRole("option", { name: "Duplicate, inbox" }));
    // Hidden, the vault is no longer listed.
    listed.length = 0;
    act(() => useDiscreet.setState({ gone: new Set(["Work"]) }));
    await act(async () => release());
    await waitFor(() => expect(state.copies).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/Copy of inbox/)).not.toBeInTheDocument();
    // Nor once the vault is shown again.
    act(() => useDiscreet.setState({ gone: new Set() }));
    expect(screen.queryByText(/Copy of inbox/)).not.toBeInTheDocument();
  });

  it("a_late_failure_after_hiding_names_nothing", async () => {
    let answer = (_: Response) => {};
    const held = new Promise<Response>((resolve) => (answer = resolve));
    server();
    const fetch = globalThis.fetch;
    vi.stubGlobal("fetch", (r: Request) => (r.method === "PUT" && notePath(r) === "/Work/Copy of inbox.md" ? held : fetch(r)));
    renderApp("/notes/Work/inbox.md");
    await duplicate();
    act(() => useDiscreet.setState({ gone: new Set(["Work"]) }));
    await act(async () => answer(json(500, { error: "Couldn't write inbox.md." })));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/inbox\.md/)).not.toBeInTheDocument();
  });

  it("the_original_stays_open", async () => {
    server();
    const router = renderApp("/notes/Work/inbox.md");
    await duplicate();
    await screen.findByRole("status", { name: "Copy created" });
    expect(router.state.location.pathname).toBe("/notes/Work/inbox.md");
    expect(useEditor.getState().currentPath).toBe("/Work/inbox.md");
    expect(screen.getByRole("heading", { name: "inbox" })).toBeInTheDocument();
  });
});

describe("the vault's home note", () => {
  it("is set from the note's menu as Obsidian's Homepage plugin keeps it", async () => {
    const state = server();
    renderApp("/notes/Work/inbox.md");
    await screen.findByRole("heading", { name: "inbox" });
    await openMenu();
    const item = await screen.findByRole("menuitemcheckbox", { name: "Home note of the vault" });
    expect(item).toHaveAttribute("aria-checked", "false");
    await userEvent.click(item);
    await waitFor(() => expect(state.files).toHaveLength(1));
    expect(state.files[0].path).toBe("/api/files/Work/.obsidian/plugins/homepage/data.json");
    expect(JSON.parse(state.files[0].body).homepages["Main Homepage"]).toEqual({ value: "inbox.md", kind: "File" });
  });

  it("is shown ticked on the home note, and only those who may maintain the vault change it", async () => {
    server({ vaults: [{ name: "Work", notes: 1, embeddings: "internal", level: "write", canWrite: true }] });
    const home = JSON.stringify({ version: 5, homepages: { "Main Homepage": { value: "inbox.md", kind: "File" } } });
    const fetch = globalThis.fetch as ReturnType<typeof vi.fn>;
    const answer = fetch.getMockImplementation() as (r: Request) => Promise<Response>;
    fetch.mockImplementation(async (r: Request) =>
      r.method === "GET" && r.url.includes("/api/files/") ? new Response(home, { status: 200, headers: { ETag: '"h1"' } }) : answer(r),
    );
    renderApp("/notes/Work/inbox.md");
    await screen.findByRole("heading", { name: "inbox" });
    await openMenu();
    const item = await screen.findByRole("menuitemcheckbox", { name: "Home note of the vault" });
    expect(item).toHaveAttribute("aria-checked", "true");
    expect(item).toBeDisabled();
    expect(item).toHaveAttribute("title", expect.stringContaining("Only those who may maintain the vault"));
  });
});

describe("the notice of a copy", () => {
  const show = () => {
    const onOpen = vi.fn();
    const onClose = vi.fn();
    render(<DuplicateNotice name="Copy of plan.md" onOpen={onOpen} onClose={onClose} />);
    return { onOpen, onClose, notice: screen.getByRole("status", { name: "Copy created" }) };
  };

  it("goes after 8 seconds", () => {
    vi.useFakeTimers();
    const { onClose } = show();
    act(() => vi.advanceTimersByTime(7999));
    expect(onClose).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("stays while the focus is in it, and goes once the focus leaves", () => {
    vi.useFakeTimers();
    const { onClose, notice } = show();
    within(notice).getByRole("button", { name: "Open" }).focus();
    act(() => vi.advanceTimersByTime(9000));
    expect(onClose).not.toHaveBeenCalled();
    act(() => within(notice).getByRole("button", { name: "Open" }).blur());
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("goes on Esc while focused, and on ✕", () => {
    const { onClose, notice } = show();
    fireEvent.keyDown(within(notice).getByRole("button", { name: "Open" }), { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
    fireEvent.click(within(notice).getByRole("button", { name: "Dismiss" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe("presenting the note", () => {
  const talk = "---\ntags: [talk]\n---\n# inbox\n\nFirst.\n\n---\n\n## Second\n\n---\n\n## Third";

  it("starts_from_the_menu_at_the_first_slide", async () => {
    server({ content: talk });
    renderApp("/notes/Work/inbox.md");
    await screen.findByRole("heading", { name: "inbox" });
    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "Start presentation…" }));
    const slides = await screen.findByRole("dialog", { name: "Presentation" });
    expect(within(slides).getByRole("heading", { level: 1 })).toHaveTextContent("inbox");
    expect(within(slides).getByText("1 / 3")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Presentation" })).not.toBeInTheDocument());
  });

  it("starts_with_f5_and_does_not_reload", async () => {
    server({ content: talk });
    renderApp("/notes/Work/inbox.md");
    await screen.findByRole("heading", { name: "inbox" });
    await waitFor(() => expect(useEditor.getState().currentPath).toBe("/Work/inbox.md"));
    const key = new KeyboardEvent("keydown", { key: "F5", bubbles: true, cancelable: true });
    act(() => void document.dispatchEvent(key));
    expect(key.defaultPrevented).toBe(true);
    expect(await screen.findByRole("dialog", { name: "Presentation" })).toBeInTheDocument();
  });

  it("starts_with_shift_f5_at_the_slide_in_view", async () => {
    server({ content: talk });
    renderApp("/notes/Work/inbox.md");
    await screen.findByRole("heading", { name: "Second" });
    // jsdom lays nothing out: the blocks before "Second" are taken as scrolled away above the top.
    const second = screen.getByRole("heading", { name: "Second" });
    for (const block of document.querySelectorAll<HTMLElement>("article [data-line]")) {
      const above = second.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_PRECEDING;
      block.getBoundingClientRect = () => ({ bottom: above ? -10 : 100 }) as DOMRect;
    }
    fireEvent.keyDown(document, { key: "F5", shiftKey: true });
    const slides = await screen.findByRole("dialog", { name: "Presentation" });
    expect(within(slides).getByText("2 / 3")).toBeInTheDocument();
  });

  it("is_not_offered_in_write_mode", async () => {
    server({ content: talk });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderApp("/notes/Work/inbox.md", queryClient);
    await screen.findByRole("heading", { name: "inbox" });
    await userEvent.click(await screen.findByRole("button", { name: "Write" }));
    await waitFor(() => expect(useEditor.getState().mode).toBe("write"));
    fireEvent.keyDown(document, { key: "F5" });
    expect(screen.queryByRole("dialog", { name: "Presentation" })).not.toBeInTheDocument();
  });
});
