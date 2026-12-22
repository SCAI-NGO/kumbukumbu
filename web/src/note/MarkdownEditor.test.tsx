// SPDX-License-Identifier: AGPL-3.0-or-later
import { closeHandoff, useHandoffDialog } from "../handoff/store";
import { menuText } from "../test/menu";
import "fake-indexeddb/auto";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { versionOf } from "eidolon-core/engine/version";
import type { VaultMirror } from "eidolon-core/store/vault";
import { useOfflineMode } from "../offline/mode";
import { offlineCopy } from "../offline/testCopy";
import { setOfflineWrites } from "../offline/writing";
import { routes } from "../router";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { presenceKey, useSyncStatus } from "../state/sync";
import { resetRenames } from "./nameFromHeading";
import { fakeApi, json, navigateAway, noContent, renderApp, user } from "../test/app";
import { replaceAll, source as sourceOf, typeIn, typeInto } from "../test/source";
import { dictationSockets, fakeMicrophone, voiceReady } from "../test/microphone";

// The formula editor's field, which jsdom can't lay out.
vi.mock("mathlive", () => import("./blocks/mathliveFake"));

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => {
  cleanup();
  keepalives.length = 0;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
  onlineManager.setOnline(true);
});

const PLAN = "/Work/projects/plan.md";
const planUrl = "/notes/Work/projects/plan.md";
const source = "# Plan\n\n- [ ] write the roadmap";
const theirs = `${source}\n- [ ] added by liz`;

const noteView = (path: string, content: string, version: string) => ({ path, content, version, lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" });
const tree = {
  damaged: 0,
  root: {
    name: "Work",
    path: "/Work",
    folders: [{ name: "projects", path: "/Work/projects", folders: [], notes: ["plan.md", "roadmap.md"].map((n) => ({ name: n, path: `/Work/projects/${n}`, size: 1 })) }],
    notes: [],
  },
};

type Put = { content: string; version: string };
const keepalives: boolean[] = [];
type Answer = (body: Put) => Response;

const ok: Answer = (body) => json(200, noteView(PLAN, body.content, `v${Number(body.version.slice(1)) + 1}`));
const conflict =
  (content: string, version: string): Answer =>
  () =>
    json(409, { error: "The note changed since that version.", current: { content, version } });

/** The API with the plan note; each PUT takes the next answer (the last one repeats) and is recorded; a GET answers what was saved last. */
function editorApi(answers: Answer[] = [ok], getNote?: () => Response, extra: Parameters<typeof fakeApi>[0] = {}) {
  const puts: Put[] = [];
  let current = noteView(PLAN, source, "v1");
  getNote ??= () => json(200, current);
  const fetch = fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 2 }]),
    "GET /api/vaults/Work/tree": () => json(200, tree),
    [`GET /api/notes${PLAN}`]: getNote,
    [`PUT /api/notes${PLAN}`]: async (r) => {
      const body = (await r.json()) as Put;
      puts.push(body);
      keepalives.push(r.keepalive);
      const answer = answers[Math.min(puts.length - 1, answers.length - 1)](body);
      if (answer.ok) current = await answer.clone().json();
      return answer;
    },
    "GET /api/notes/*": (r) => json(200, noteView(decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length)), "Roadmap text.", "r1")),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    ...extra,
  });
  // Not enumerable, so `toEqual` still compares the PUTs only.
  return Object.defineProperty(puts, "fetch", { value: fetch }) as Put[] & { fetch: typeof fetch };
}

const typist = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
/** The toolbar's button of that name, null if none (it says whether it is pressed): Write mode also has an Edit button beside the block at the caret. */
const barButton = (name: string) => screen.queryAllByRole("button", { name }).find((b) => b.hasAttribute("aria-pressed")) ?? null;
const editorBox = () => sourceOf();
/** A new line below the text, typed outside a list (CodeMirror continues one on Enter), then `text` from the keyboard. */
async function lineBelow(u: ReturnType<typeof typist>, text: string) {
  const s = editorBox();
  s.setSelectionRange(s.value.length, s.value.length);
  typeIn(s, "\n");
  await u.keyboard(text);
}
const toast = () => screen.queryByRole("alert", { name: "Changed elsewhere" });
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

async function openInWrite(queryClient?: QueryClient) {
  const u = typist();
  const router = renderApp(planUrl, queryClient);
  await u.click(await screen.findByRole("button", { name: "Write" }));
  await screen.findByRole("textbox", { name: "Markdown source" });
  return { u, router };
}

describe("Write mode", () => {
  it("shows the source in a focused mono editor in the write size, and the toolbar instead of the dock", async () => {
    editorApi();
    await openInWrite();
    const area = editorBox();
    expect(area.value).toBe(source);
    expect(area.el).toHaveFocus();
    expect(area.el.closest(".cm-editor")!.parentElement!.className).toMatch(/\btext-\(length:--write-size\)/);
    expect(area.el.closest(".cm-editor")!.parentElement!.className).toMatch(/\bfont-mono\b/);
    expect(screen.getByRole("toolbar", { name: "Markdown" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Vault actions" })).not.toBeInTheDocument();
  });

  it.each([
    ["a day note", "# Thursday, 12 November 2026\n\n", "# Thursday, 12 November 2026\n"],
    ["an entry made on a day", "---\nwhen: 2026-11-12T14:00\n---\n# Zahnarzt\n", "---\nwhen: 2026-11-12T14:00\n---\n# Zahnarzt\n"],
  ])("opens %s, only its heading, with the caret on the line below it", async (_, content, before) => {
    editorApi([ok], () => json(200, noteView(PLAN, content, "v1")));
    await openInWrite();
    expect([editorBox().selectionStart, editorBox().selectionEnd]).toEqual([before.length, before.length]);
  });

  it("focuses a stand-in inside the tap on Write and, the editor being loaded already, mounts it in that tap", async () => {
    editorApi();
    renderApp(planUrl);
    const write = await screen.findByRole("button", { name: "Write" });
    // The note view fetched the editor ahead; give that a moment to land.
    await wait(50);
    const focused: Element[] = [];
    const record = (e: FocusEvent) => focused.push(e.target as Element);
    document.addEventListener("focusin", record);
    fireEvent.click(write);
    document.removeEventListener("focusin", record);
    // Within the click itself: first the stand-in, then the editor's textarea, rendered directly (no suspending).
    expect(focused[0]).toHaveAttribute("data-stand-in");
    expect(focused.at(-1)).toBe(editorBox().el);
    expect(editorBox().el).toHaveFocus();
  });

  it("saves 800 ms after the last keystroke with the known version, then on with the version that came back", async () => {
    const puts = editorApi();
    const { u } = await openInWrite();
    await typeInto(u, " now");
    expect(puts).toHaveLength(0);
    await wait(800);
    await waitFor(() => expect(puts).toEqual([{ content: `${source} now`, version: "v1" }]));
    await typeInto(u, "!");
    await wait(800);
    await waitFor(() => expect(puts[1]).toEqual({ content: `${source} now!`, version: "v2" }));
  });

  it("saves on blur and when the page is hidden", async () => {
    const puts = editorApi();
    const { u } = await openInWrite();
    await typeInto(u, "a");
    fireEvent.blur(editorBox().el);
    await waitFor(() => expect(puts).toHaveLength(1));

    await typeInto(u, "b");
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await waitFor(() => expect(puts[1]).toEqual({ content: `${source}ab`, version: "v2" }));
  });

  it("sends the save of a hidden or closing page with keepalive, and a large note as a normal request", async () => {
    const puts = editorApi();
    const { u } = await openInWrite();
    await typeInto(u, "a");
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await waitFor(() => expect(puts).toHaveLength(1));

    await typeInto(u, "b");
    act(() => void window.dispatchEvent(new Event("pagehide")));
    await waitFor(() => expect(puts).toHaveLength(2));

    // keepalive bodies may not exceed 64 KB; the browser would refuse the request.
    editorBox() && replaceAll(editorBox(), "x".repeat(70_000));
    act(() => void window.dispatchEvent(new Event("pagehide")));
    await waitFor(() => expect(puts).toHaveLength(3));
    expect(keepalives).toEqual([true, true, false]);
  });

  it("asks before the page closes while text is unsaved", async () => {
    editorApi();
    const { u } = await openInWrite();
    // jsdom's Event has the legacy boolean returnValue; what the handler assigns is caught instead.
    const closing = () => {
      const event = new Event("beforeunload", { cancelable: true });
      let returnValue: unknown;
      Object.defineProperty(event, "returnValue", { set: (v) => (returnValue = v), get: () => returnValue });
      window.dispatchEvent(event);
      return { prevented: event.defaultPrevented, returnValue };
    };
    expect(closing()).toEqual({ prevented: false, returnValue: undefined });
    await typeInto(u, "a");
    expect(closing()).toEqual({ prevented: true, returnValue: "" });
  });

  it("never sends a newer version it only read: an agent's write in the meantime ends in the conflict toast", async () => {
    let version = "v1";
    const puts = editorApi([conflict(theirs, "v9")], () => json(200, noteView(PLAN, version === "v1" ? source : theirs, version)));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { u } = await openInWrite(queryClient);
    version = "v9";
    await act(() => queryClient.invalidateQueries({ queryKey: ["note", PLAN] }));
    await typeInto(u, " mine");
    await wait(800);
    await waitFor(() => expect(toast()).toBeInTheDocument());
    expect(puts).toEqual([{ content: `${source} mine`, version: "v1" }]);
    expect(editorBox().value).toBe(`${source} mine`);
  });

  it("on a 409 keeps the text, pauses autosave, and saves on top of the newer version only on keep mine", async () => {
    const puts = editorApi([conflict(theirs, "v7"), ok]);
    const { u } = await openInWrite();
    await typeInto(u, " mine");
    await wait(800);
    expect(await screen.findByRole("alert", { name: "Changed elsewhere" })).toHaveTextContent("Changed elsewhere — reload / keep mine / view diff");
    expect(editorBox().value).toBe(`${source} mine`);

    await typeInto(u, " more");
    fireEvent.blur(editorBox().el);
    await wait(5000);
    expect(puts).toHaveLength(1);

    await u.click(within(toast()!).getByRole("button", { name: "keep mine" }));
    await waitFor(() => expect(puts[1]).toEqual({ content: `${source} mine more`, version: "v7" }));
    await waitFor(() => expect(toast()).not.toBeInTheDocument());
    // The choice gives the editor its focus back, so typing goes on there and not into the page.
    expect(editorBox().el).toHaveFocus();

    await typeInto(u, ".");
    await wait(800);
    await waitFor(() => expect(puts[2]).toEqual({ content: `${source} mine more.`, version: "v8" }));
  });

  it("shows the toast again when keep mine meets another write, and never saves on its own", async () => {
    const puts = editorApi([conflict(theirs, "v7"), conflict(`${theirs}\nand more`, "v8")]);
    const { u } = await openInWrite();
    await typeInto(u, " mine");
    await wait(800);
    await u.click(within(await screen.findByRole("alert", { name: "Changed elsewhere" })).getByRole("button", { name: "keep mine" }));
    await waitFor(() => expect(puts).toHaveLength(2));
    expect(await screen.findByRole("alert", { name: "Changed elsewhere" })).toBeInTheDocument();
    await wait(5000);
    expect(puts).toHaveLength(2);
  });

  it("on reload replaces the text with the newer version and saves nothing", async () => {
    const puts = editorApi([conflict(theirs, "v7")]);
    const { u } = await openInWrite();
    await typeInto(u, " mine");
    await wait(800);
    await u.click(within(await screen.findByRole("alert", { name: "Changed elsewhere" })).getByRole("button", { name: "reload" }));
    expect(editorBox().value).toBe(theirs);
    expect(editorBox().el).toHaveFocus();
    expect(toast()).not.toBeInTheDocument();
    await wait(5000);
    expect(puts).toHaveLength(1);
  });

  it("view diff shows the newer version against mine, with the same two choices", async () => {
    const puts = editorApi([conflict(theirs, "v7"), ok]);
    const { u } = await openInWrite();
    replaceAll(editorBox(), "");
    await typeInto(u, "# Plan{Enter}{Enter}- [[x] write the roadmap");
    await wait(800);
    await u.click(within(await screen.findByRole("alert", { name: "Changed elsewhere" })).getByRole("button", { name: "view diff" }));

    const dialog = screen.getByRole("dialog", { name: "Changed elsewhere" });
    expect(within(dialog).getByText("- [ ] write the roadmap").closest("[data-kind]")).toHaveAttribute("data-kind", "removed");
    expect(within(dialog).getByText("- [ ] added by liz").closest("[data-kind]")).toHaveAttribute("data-kind", "removed");
    expect(within(dialog).getByText("- [x] write the roadmap").closest("[data-kind]")).toHaveAttribute("data-kind", "added");
    expect(within(dialog).getByText("# Plan").closest("[data-kind]")).toHaveAttribute("data-kind", "same");

    await u.click(within(dialog).getByRole("button", { name: "Keep mine" }));
    await waitFor(() => expect(puts[1]).toEqual({ content: "# Plan\n\n- [x] write the roadmap", version: "v7" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("Done saves what is pending first, then shows Read mode with it", async () => {
    const puts = editorApi();
    const { u } = await openInWrite();
    await typeInto(u, "{Enter}new task");
    await u.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(useEditor.getState().mode).toBe("read"));
    expect(puts).toEqual([{ content: `${source}\n- [ ] new task`, version: "v1" }]);
    expect(await screen.findByRole("checkbox", { name: "new task" })).toBeInTheDocument();
  });

  it("with an open conflict, Done and the Read toggle keep Write mode and the toast", async () => {
    editorApi([conflict(theirs, "v7")]);
    const { u } = await openInWrite();
    await typeInto(u, " mine");
    await wait(800);
    await screen.findByRole("alert", { name: "Changed elsewhere" });

    await u.click(screen.getByRole("button", { name: "Done" }));
    await wait(0);
    expect(useEditor.getState().mode).toBe("write");
    await u.click(screen.getByRole("button", { name: "Read" }));
    await wait(0);
    expect(useEditor.getState().mode).toBe("write");
    expect(toast()).toBeInTheDocument();
    expect(editorBox().value).toBe(`${source} mine`);
  });

  it("the Read toggle ends Write mode the way Done does", async () => {
    const puts = editorApi();
    const { u } = await openInWrite();
    await typeInto(u, "!");
    await u.click(screen.getByRole("button", { name: "Read" }));
    await waitFor(() => expect(useEditor.getState().mode).toBe("read"));
    expect(puts).toHaveLength(1);
  });

  it("Ctrl+S saves and leaves Write mode, as Done does, without the browser's Save page", async () => {
    const puts = editorApi();
    const { u } = await openInWrite();
    await typeInto(u, "!");
    expect(fireEvent.keyDown(editorBox().el, { key: "s", ctrlKey: true })).toBe(false);
    await waitFor(() => expect(useEditor.getState().mode).toBe("read"));
    expect(puts).toEqual([{ content: `${source}!`, version: "v1" }]);
  });

  it("Cmd+S does the same", async () => {
    const puts = editorApi();
    const { u } = await openInWrite();
    await typeInto(u, "!");
    expect(fireEvent.keyDown(editorBox().el, { key: "s", metaKey: true })).toBe(false);
    await waitFor(() => expect(useEditor.getState().mode).toBe("read"));
    expect(puts).toHaveLength(1);
  });

  it("Ctrl+E switches between Read and Write, the caret at the first block in view", async () => {
    const puts = editorApi();
    const { u } = await openInWrite();
    await typeInto(u, "!");
    expect(fireEvent.keyDown(editorBox().el, { key: "e", code: "KeyE", ctrlKey: true })).toBe(false);
    await waitFor(() => expect(useEditor.getState().mode).toBe("read"));
    expect(puts).toHaveLength(1);
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Markdown source" })).toBeNull());
    expect(fireEvent.keyDown(document.body, { key: "e", code: "KeyE", ctrlKey: true })).toBe(false);
    const area = sourceOf(await screen.findByRole("textbox", { name: "Markdown source" }));
    expect(area.selectionStart).toBe(0);
  });

  it("a double click in Read mode starts Write at the text clicked", async () => {
    editorApi();
    renderApp(planUrl);
    const item = await screen.findByRole("heading", { name: "Plan", level: 1 });
    // The heading's text node: in the note shown, the heading holds its copy buttons beside it.
    const text = document.createTreeWalker(item, NodeFilter.SHOW_TEXT).nextNode()!;
    Object.assign(document, { caretPositionFromPoint: () => ({ offsetNode: text, offset: 2 }) });
    try {
      fireEvent.doubleClick(item, { clientX: 10, clientY: 10 });
      const area = sourceOf(await screen.findByRole("textbox", { name: "Markdown source" }));
      expect(area.selectionStart).toBe("# Pl".length);
    } finally {
      delete (document as { caretPositionFromPoint?: unknown }).caretPositionFromPoint;
    }
  });

  it("with an open conflict, Ctrl+S keeps Write mode and the toast", async () => {
    editorApi([conflict(theirs, "v7")]);
    const { u } = await openInWrite();
    await typeInto(u, " mine");
    await wait(800);
    await screen.findByRole("alert", { name: "Changed elsewhere" });

    expect(fireEvent.keyDown(editorBox().el, { key: "s", ctrlKey: true })).toBe(false);
    await wait(0);
    expect(useEditor.getState().mode).toBe("write");
    expect(toast()).toBeInTheDocument();
    expect(editorBox().value).toBe(`${source} mine`);
  });

  it("a save that fails keeps Write mode on Ctrl+S", async () => {
    editorApi([() => json(500, {})]);
    const { u } = await openInWrite();
    await typeInto(u, " mine");
    fireEvent.keyDown(editorBox().el, { key: "s", ctrlKey: true });
    expect(await screen.findByRole("alert", { name: "Not saved" })).toBeInTheDocument();
    await wait(0);
    expect(useEditor.getState().mode).toBe("write");
    expect(editorBox().value).toBe(`${source} mine`);
  });

  it("while a dialog is open, Ctrl+S does nothing new", async () => {
    const puts = editorApi([conflict(theirs, "v7"), ok]);
    const { u } = await openInWrite();
    await typeInto(u, " mine");
    await wait(800);
    await u.click(within(await screen.findByRole("alert", { name: "Changed elsewhere" })).getByRole("button", { name: "view diff" }));
    screen.getByRole("dialog", { name: "Changed elsewhere" });

    expect(fireEvent.keyDown(document.activeElement!, { key: "s", ctrlKey: true })).toBe(true);
    await wait(0);
    expect(useEditor.getState().mode).toBe("write");
    expect(puts).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: "Changed elsewhere" })).toBeInTheDocument();
  });

  it("Ctrl+Shift+S and Alt+S are left alone", async () => {
    const puts = editorApi();
    const { u } = await openInWrite();
    await typeInto(u, "!");
    expect(fireEvent.keyDown(editorBox().el, { key: "S", ctrlKey: true, shiftKey: true })).toBe(true);
    expect(fireEvent.keyDown(editorBox().el, { key: "s", ctrlKey: true, altKey: true })).toBe(true);
    await wait(0);
    expect(useEditor.getState().mode).toBe("write");
    expect(puts).toHaveLength(0);
  });

  it("keeps another note from opening while a conflict is open", async () => {
    editorApi([conflict(theirs, "v7"), ok]);
    const { u, router } = await openInWrite();
    await typeInto(u, " mine");
    await wait(800);
    await screen.findByRole("alert", { name: "Changed elsewhere" });

    await u.click(screen.getByRole("button", { name: "Open file tree" }));
    await u.click(within(screen.getByRole("dialog", { name: "File tree" })).getByRole("button", { name: "roadmap" }));
    await wait(0);
    expect(router.state.location.pathname).toBe(planUrl);
    expect(useEditor.getState()).toMatchObject({ mode: "write", currentPath: PLAN });
    expect(editorBox().value).toBe(`${source} mine`);
    expect(toast()).toBeInTheDocument();
  });

  it("saves before another note opens", async () => {
    const puts = editorApi();
    const { u, router } = await openInWrite();
    await typeInto(u, " mine");
    await act(async () => {
      useEditor.getState().openNote("/Work/projects/roadmap.md");
      await router.navigate("/notes/Work/projects/roadmap.md");
    });
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/projects/roadmap.md"));
    expect(puts).toEqual([{ content: `${source} mine`, version: "v1" }]);
    expect(await screen.findByText("Roadmap text.")).toBeInTheDocument();
  });

  it("says “Not saved” when a save fails, keeps the text, and retries on request", async () => {
    const puts = editorApi([() => json(500, {}), ok]);
    const { u } = await openInWrite();
    await typeInto(u, " mine");
    await wait(800);
    const notSaved = await screen.findByRole("alert", { name: "Not saved" });
    expect(notSaved).toHaveTextContent("Not saved — retry");
    expect(editorBox().value).toBe(`${source} mine`);
    await u.click(within(notSaved).getByRole("button", { name: "retry" }));
    await waitFor(() => expect(puts[1]).toEqual({ content: `${source} mine`, version: "v1" }));
    await waitFor(() => expect(screen.queryByRole("alert", { name: "Not saved" })).not.toBeInTheDocument());
  });

  it("offline, a save fails at once, says Not saved, and online again saves the latest text once", async () => {
    let online = false;
    const tried: Put[] = [];
    editorApi([ok], undefined, {
      [`PUT /api/notes${PLAN}`]: async (r) => {
        const body = (await r.json()) as Put;
        tried.push(body);
        if (!online) throw new TypeError("Failed to fetch");
        return ok(body);
      },
    });
    const { u } = await openInWrite();
    onlineManager.setOnline(false);
    await typeInto(u, "a");
    await wait(1000);
    expect(await screen.findByRole("alert", { name: "Not saved" })).toHaveTextContent("Not saved — retry");
    expect(tried).toHaveLength(1);

    await typeInto(u, "b");
    await wait(800);
    expect(tried).toHaveLength(2);
    expect(tried[1].content).toBe(`${source}ab`);

    online = true;
    act(() => {
      onlineManager.setOnline(true);
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(screen.queryByRole("alert", { name: "Not saved" })).not.toBeInTheDocument());
    await wait(5000);
    expect(tried).toHaveLength(3);
    expect(tried[2]).toEqual({ content: `${source}ab`, version: "v1" });
  });
});

const sessionGone: Answer = () => json(401, { error: "Sign in first." });

/** Every value in both web storages, joined: what the browser would keep of this tab. */
const stored = () =>
  [localStorage, sessionStorage].flatMap((storage) => Array.from({ length: storage.length }, (_, i) => storage.getItem(storage.key(i)!))).join("\n");

async function signInAgain(u: ReturnType<typeof typist>) {
  await u.type(await screen.findByLabelText("Username"), "ada");
  await u.type(screen.getByLabelText("Password"), "correct horse battery");
  // A plain click: what follows (the sign-in, the note, its save) is awaited by the test, inside waitFor.
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

describe("A session that ends mid-edit", () => {
  const signInAs = (who = user) => ({ "POST /api/session": () => json(200, { user: who, previousSignInAt: null }) });

  it("keeps the unsaved text in memory only, and saves it on its version after signing in again", async () => {
    const puts = editorApi([sessionGone, ok], undefined, signInAs());
    const { u, router } = await openInWrite();
    await typeInto(u, " mine");
    await wait(800);
    await waitFor(() => expect(useEditor.getState().draft).not.toBeNull());

    expect(await screen.findByText("Your session has ended. Please sign in again.")).toBeInTheDocument();
    expect(router.state.location.search).toBe(`?next=${encodeURIComponent(planUrl)}`);
    expect(useEditor.getState().draft).toEqual({ username: "ada", path: PLAN, text: `${source} mine`, version: "v1" });
    expect(stored()).not.toContain("mine");
    // Without a session a save can only fail: nothing more is sent.
    expect(puts).toHaveLength(1);

    await signInAgain(u);

    await waitFor(() => expect(puts[1]).toEqual({ content: `${source} mine`, version: "v1" }));
    await waitFor(() => expect(editorBox().value).toBe(`${source} mine`));
    expect(router.state.location.pathname).toBe(planUrl);
    expect(useEditor.getState().draft).toBeNull();
  });

  it("leaves Write mode behind on the sign-in screen, with the text kept", async () => {
    editorApi([sessionGone, ok], undefined, signInAs());
    await openInWrite().then(({ u }) => typeInto(u, " mine"));
    await wait(800);
    await waitFor(() => expect(useEditor.getState().draft).not.toBeNull());

    expect(await screen.findByText("Your session has ended. Please sign in again.")).toBeInTheDocument();
    expect(useEditor.getState().mode).toBe("read");
    expect(useEditor.getState().draft?.text).toBe(`${source} mine`);
  });

  it("shows the conflict toast when the note changed meanwhile, with the text kept", async () => {
    const puts = editorApi([sessionGone, conflict(theirs, "v7")], undefined, signInAs());
    const { u, router } = await openInWrite();
    await typeInto(u, " mine");
    await wait(800);
    await waitFor(() => expect(useEditor.getState().draft).not.toBeNull());
    await screen.findByText("Your session has ended. Please sign in again.");

    await signInAgain(u);

    expect(await screen.findByRole("alert", { name: "Changed elsewhere" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(planUrl);
    expect(editorBox().value).toBe(`${source} mine`);
    expect(puts).toHaveLength(2);
  });

  it("drops the text, the note and the recent notes when someone else signs in", async () => {
    // From the sign-in on, the session is hers.
    let who = user;
    const liz = { ...user, id: "u2", username: "liz", display: "Liz" };
    const puts = editorApi([sessionGone, ok], undefined, {
      "GET /api/session": () => json(200, { user: who, previousSignInAt: null }),
      "POST /api/session": () => ((who = liz), json(200, { user: liz, previousSignInAt: null })),
    });
    const { u, router } = await openInWrite();
    await typeInto(u, " mine");
    await wait(800);
    await waitFor(() => expect(useEditor.getState().draft).not.toBeNull());
    await screen.findByText("Your session has ended. Please sign in again.");

    await signInAgain(u);

    // The vault overview, and the first vault taken up afresh (it was reset on the way).
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Your vaults" })).toBeInTheDocument();
      expect(useEditor.getState().activeVault).toBe("Work");
    });
    expect(router.state.location.pathname).toBe("/");
    expect(useEditor.getState()).toMatchObject({ draft: null, recentPaths: [], currentPath: null, mode: "read" });
    expect(puts).toHaveLength(1);
  });
});

describe("Signing out mid-edit", () => {
  const signOut = async (u: ReturnType<typeof typist>) => {
    await u.click(screen.getByRole("button", { name: "Open file tree" }));
    // The save before signing out settles within act(); a sign-out it lets through is awaited by the test.
    await act(async () => void fireEvent.click(within(screen.getByRole("dialog", { name: "File tree" })).getByRole("button", { name: "Sign out" })));
  };
  const sent = (fetch: ReturnType<typeof fakeApi>) => fetch.mock.calls.map(([r]) => `${r.method} ${new URL(r.url).pathname}`).filter((k) => !k.startsWith("GET"));

  it("saves the text first, and signs out once it is saved", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const bodies: Put[] = [];
    const { fetch } = editorApi([ok], undefined, {
      "DELETE /api/session": () => noContent(),
      [`PUT /api/notes${PLAN}`]: async (r) => {
        const body = (await r.json()) as Put;
        bodies.push(body);
        await gate;
        return ok(body);
      },
    });
    const { u, router } = await openInWrite();
    await typeInto(u, " mine");

    await signOut(u);
    await wait(50);
    expect(sent(fetch)).toEqual([`PUT /api/notes${PLAN}`]);
    release();

    await waitFor(() => expect(router.state.location.pathname).toBe("/signin"));
    expect(bodies).toEqual([{ content: `${source} mine`, version: "v1" }]);
    expect(sent(fetch)).toEqual([`PUT /api/notes${PLAN}`, "DELETE /api/session"]);
    // The note isn't read again between its save and the DELETE: that read would race it.
    const calls = fetch.mock.calls.map(([r]) => `${r.method} ${new URL(r.url).pathname}`);
    expect(calls.slice(calls.indexOf(`PUT /api/notes${PLAN}`), calls.indexOf("DELETE /api/session"))).not.toContain(`GET /api/notes${PLAN}`);
  });

  it("asks while the text can't be saved, and signs out only when told to", async () => {
    const puts = editorApi([conflict(theirs, "v7")], undefined, { "DELETE /api/session": () => noContent() });
    const { u, router } = await openInWrite();
    await typeInto(u, " mine");
    await wait(800);
    await screen.findByRole("alert", { name: "Changed elsewhere" });

    await signOut(u);
    const ask = await screen.findByRole("alertdialog", { name: "Sign out with unsaved changes?" });
    expect(sent(puts.fetch)).toEqual([`PUT /api/notes${PLAN}`]);
    await u.click(within(ask).getByRole("button", { name: "Stay" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe(planUrl);
    expect(useSession.getState().user).not.toBeNull();

    fireEvent.click(within(screen.getByRole("dialog", { name: "File tree" })).getByRole("button", { name: "Sign out" }));
    fireEvent.click(within(await screen.findByRole("alertdialog", { name: "Sign out with unsaved changes?" })).getByRole("button", { name: "Sign out anyway" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/signin"));
    expect(sent(puts.fetch)).toEqual([`PUT /api/notes${PLAN}`, "DELETE /api/session"]);
    expect(useEditor.getState().draft).toBeNull();
  });
});

describe("Done", () => {
  it("asks for the note again, so a read that started before the last save can't leave an older version on screen", async () => {
    let gets = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let server = noteView(PLAN, source, "v1");
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    editorApi(
      [
        (body) => {
          server = noteView(PLAN, body.content, "v2");
          return json(200, server);
        },
      ],
      () => json(200, server),
      {
        [`GET /api/notes${PLAN}`]: async () => {
          gets += 1;
          const answer = noteView(PLAN, server.content, server.version);
          // The second read is a focus refetch that the server answers late, with what it had then.
          if (gets === 2) await gate;
          return json(200, answer);
        },
      },
    );
    const { u } = await openInWrite(queryClient);
    void queryClient.refetchQueries({ queryKey: ["note", PLAN], exact: true });
    await typeInto(u, "{Enter}new task");
    await u.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(useEditor.getState().mode).toBe("read"));
    await act(async () => release());

    await waitFor(() => expect(queryClient.getQueryData<{ version: string }>(["note", PLAN])?.version).toBe("v2"));
    expect(await screen.findByRole("checkbox", { name: "new task" })).toBeInTheDocument();
    await wait(100);
    expect(queryClient.getQueryData<{ version: string }>(["note", PLAN])?.version).toBe("v2");
  });
});

describe("> [! completion", () => {
  const listbox = () => screen.queryByRole("listbox", { name: "Callout types" });
  const options = () => within(listbox()!).getAllByRole("option").map((o) => o.textContent);

  beforeEach(() => localStorage.removeItem("kumbu.recentCallouts"));

  it("lists the callout types by name or alias, and Enter writes the type, the bracket and a space", async () => {
    editorApi();
    const { u } = await openInWrite();
    await lineBelow(u, "> [[!");
    expect(options()).toHaveLength(14);
    await typeInto(u, "faq");
    expect(options()).toEqual(["Questionhelp, faq"]);
    await u.keyboard("{Enter}");
    expect(editorBox().value).toBe(`${source}\n> [!question] `);
    expect(listbox()).toBeNull();
  });

  it("puts the type picked last at the top the next time; Escape closes the list", async () => {
    editorApi();
    const { u } = await openInWrite();
    await lineBelow(u, "> [[!bu{Enter}Title{Enter}{Enter}> [[!");
    expect(options()[0]).toBe("Bug");
    await u.keyboard("{Escape}");
    expect(listbox()).toBeNull();
  });
});

describe("The block editors", () => {
  const withTable = "# Plan\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nAfter $x$.";
  const inTable = withTable.indexOf("| 1");

  /** Write mode on the note with a table (or `text`), the caret put at `caret` and left to rest. */
  async function writeAt(caret: number, text = withTable) {
    editorApi([ok], () => json(200, noteView(PLAN, text, "v1")));
    const opened = await openInWrite();
    const area = editorBox();
    area.setSelectionRange(caret, caret);
    await wait(300);
    // The phone's bar: the block editors are in its Insert row.
    await opened.u.click(screen.getByRole("button", { name: "Insert" }));
    return { ...opened, area };
  }

  it("the bar follows the caret into a table and a formula, once it rests", async () => {
    const { area } = await writeAt(0);
    expect(screen.getByRole("button", { name: "Insert table" })).toHaveAttribute("aria-pressed", "false");
    area.setSelectionRange(inTable, inTable);
    expect(barButton("Edit table")).not.toBeInTheDocument();
    await wait(300);
    expect(barButton("Edit table")).toHaveAttribute("aria-pressed", "true");
    area.setSelectionRange(withTable.length - 3, withTable.length - 3);
    await wait(300);
    expect(screen.getByRole("button", { name: "Insert table" })).toBeInTheDocument();
    expect(barButton("Edit formula")).toHaveAttribute("aria-pressed", "true");
  });

  it("Edit table opens the table, Done writes it into the note, the caret after it", async () => {
    const { u, area } = await writeAt(inTable);
    await u.click(barButton("Edit table")!);
    const cell = screen.getByRole("textbox", { name: "B2" });
    expect(cell).toHaveValue("2");
    await u.type(cell, "x");
    await u.click(within(screen.getByRole("dialog", { name: "Table" })).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog", { name: "Table" })).not.toBeInTheDocument();
    expect(area.value).toBe(withTable.replace("| 1 | 2 |", "| 1 | 2x |"));
    expect(area.el).toHaveFocus();
    const end = withTable.indexOf("\n\nAfter") + 1;
    expect([area.selectionStart, area.selectionEnd]).toEqual([end, end]);
  });

  it("a table's Edit in Read mode opens its editor in Write mode, and Read mode again once it closes", async () => {
    editorApi([ok], () => json(200, noteView(PLAN, withTable, "v1")));
    const u = typist();
    renderApp(planUrl);
    await u.click(await screen.findByRole("button", { name: "Edit table" }));
    expect(await screen.findByRole("textbox", { name: "B2" })).toHaveValue("2");
    await u.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(useEditor.getState().mode).toBe("read"));
    expect(screen.queryByRole("textbox", { name: "Markdown source" })).not.toBeInTheDocument();
  });

  it("shows an Edit button beside the block the caret rests in, which opens it, until the caret leaves", async () => {
    const { u, area } = await writeAt(inTable);
    const beside = screen.getAllByRole("button", { name: "Edit table" }).find((b) => !b.hasAttribute("aria-pressed"))!;
    expect(beside).toHaveAttribute("title", "Edit table (Alt+Enter)");
    await u.click(beside);
    expect(screen.getByRole("dialog", { name: "Table" })).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Cancel" }));
    area.setSelectionRange(0, 0);
    await wait(300);
    expect(screen.queryByRole("button", { name: "Edit table" })).not.toBeInTheDocument();
  });

  it("Insert table writes a new table after the caret's line, with blank lines around it, the caret after it", async () => {
    const { u, area } = await writeAt(3);
    await u.click(screen.getByRole("button", { name: "Insert table" }));
    await u.type(screen.getByRole("textbox", { name: "A1" }), "Name");
    await u.click(within(screen.getByRole("dialog", { name: "Table" })).getByRole("button", { name: "Done" }));
    const inserted = "| Name |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |";
    expect(area.value).toBe(withTable.replace("# Plan\n", `# Plan\n\n${inserted}\n`));
    const end = "# Plan\n\n".length + inserted.length;
    expect([area.selectionStart, area.selectionEnd]).toEqual([end, end]);
  });

  it("Insert table left with every cell empty inserts nothing", async () => {
    const { u, area } = await writeAt(3);
    await u.click(screen.getByRole("button", { name: "Insert table" }));
    await u.click(within(screen.getByRole("dialog", { name: "Table" })).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog", { name: "Table" })).not.toBeInTheDocument();
    expect(area.value).toBe(withTable);
  });

  it("Cancel leaves the note as it was, the caret where it was", async () => {
    const { u, area } = await writeAt(inTable);
    await u.click(barButton("Edit table")!);
    await u.click(screen.getByRole("button", { name: "Cancel" }));
    expect(area.value).toBe(withTable);
    expect(area.el).toHaveFocus();
    expect([area.selectionStart, area.selectionEnd]).toEqual([inTable, inTable]);
  });

  it("Insert formula opens the editor on the selection", async () => {
    const { u, area } = await writeAt(0);
    area.setSelectionRange(2, 6);
    await u.click(screen.getByRole("button", { name: "Insert formula" }));
    const popover = screen.getByRole("dialog", { name: "Formula" });
    await u.click(within(popover).getByRole("button", { name: "LaTeX" }));
    expect(within(popover).getByRole("textbox", { name: "LaTeX" })).toHaveValue("Plan");
  });

  it("Alt+Enter opens the block at the caret", async () => {
    const { area } = await writeAt(withTable.length - 3);
    expect(fireEvent.keyDown(area.el, { key: "Enter", code: "Enter", altKey: true })).toBe(false);
    const popover = screen.getByRole("dialog", { name: "Formula" });
    fireEvent.click(within(popover).getByRole("button", { name: "LaTeX" }));
    expect(within(popover).getByRole("textbox", { name: "LaTeX" })).toHaveValue("x");
  });

  const withPython = "# Plan\n\n```python\nx = 1\n```\n\nAfter $y$.";
  const inPython = withPython.indexOf("x = 1");
  const pythonCode = async () => screen.findByRole("textbox", { name: "Python code (Ctrl+M makes Tab move focus)" });

  it("Alt+Enter in a python block opens the Python editor", async () => {
    const { area } = await writeAt(inPython, withPython);
    expect(fireEvent.keyDown(area.el, { key: "Enter", code: "Enter", altKey: true })).toBe(false);
    expect(screen.getByRole("dialog", { name: "Python" })).toBeInTheDocument();
    expect(await pythonCode()).toHaveTextContent("x = 1");
  });

  it("the bar offers Edit Python block where the caret is in one, and it opens the Python editor", async () => {
    const { u, area } = await writeAt(withPython.length - 3, withPython);
    expect(barButton("Edit Python block")).not.toBeInTheDocument();
    area.setSelectionRange(inPython, inPython);
    await wait(300);
    const edit = barButton("Edit Python block")!;
    expect(edit).toHaveAttribute("aria-pressed", "true");
    await u.click(edit);
    expect(await pythonCode()).toHaveTextContent("x = 1");
  });

  it("Insert formula beside a python block still opens a formula, not the Python editor", async () => {
    const { u } = await writeAt(withPython.length - 3, withPython);
    await u.click(barButton("Edit formula")!);
    expect(screen.getByRole("dialog", { name: "Formula" })).toBeInTheDocument();
  });

  it("Alt+Enter where the caret is in no block is let through, and so is Ctrl+Alt+Enter in one", async () => {
    const { area } = await writeAt(0);
    expect(fireEvent.keyDown(area.el, { key: "Enter", code: "Enter", altKey: true })).toBe(true);
    area.setSelectionRange(inTable, inTable);
    expect(fireEvent.keyDown(area.el, { key: "Enter", code: "Enter", altKey: true, ctrlKey: true })).toBe(true);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(fireEvent.keyDown(area.el, { key: "Enter", code: "Enter", altKey: true })).toBe(false);
    expect(screen.getByRole("dialog", { name: "Table" })).toBeInTheDocument();
  });
});

describe("Formula cells in Write mode", () => {
  const money = ["# Money", "", "<!-- kumbu:table", "formulas:", '  Profit: "Revenue - Costs"', "-->", "| Month | Revenue | Costs | Profit |", "|---|--:|--:|--:|", "| Jan | 2000 | 300 | 1700 |", "| Feb | 1900 | 420 | 1480 |"].join("\n");
  const typed = money.replace("| 2000 |", "| 2500 |");
  const current = typed.replace("| 1700 |", "| 2200 |");

  /** Write mode on the money note, a cell of it typed in and the caret left at `caret` in the cell. */
  async function typedIn(caret: number) {
    const puts = editorApi([ok], () => json(200, noteView(PLAN, money, "v1")));
    await openInWrite();
    const area = editorBox();
    const at = money.indexOf("2000");
    area.setSelectionRange(at, at + 4);
    typeIn(area, "2500");
    area.setSelectionRange(caret, caret);
    return { area, puts };
  }

  it("recalculates once the caret leaves the cell that was typed in, the caret kept where it went", async () => {
    const at = typed.indexOf("2500") + 2;
    const { area } = await typedIn(at);
    expect(area.value).toBe(typed);
    const feb = typed.indexOf("| Feb") + 3;
    area.setSelectionRange(feb, feb);
    // The editor tells the move after its update.
    await act(async () => {});
    expect(area.value).toBe(current);
    expect(area.selectionStart).toBe(feb);
  });

  it("changes nothing while the caret only passes through a table", async () => {
    editorApi([ok], () => json(200, noteView(PLAN, money.replace("| 1700 |", "| 9 |"), "v1")));
    await openInWrite();
    const area = editorBox();
    for (const at of [money.indexOf("| Jan") + 3, money.indexOf("| Feb") + 3, 0]) {
      area.setSelectionRange(at, at);
      await act(async () => {});
    }
    expect(area.value).toBe(money.replace("| 1700 |", "| 9 |"));
  });

  it("saves the recalculated values when Write mode ends, with the caret still in the cell", async () => {
    const { puts } = await typedIn(typed.indexOf("2500") + 2);
    await act(() => useEditor.getState().endWrite());
    expect(puts.at(-1)?.content).toBe(current);
    expect(useEditor.getState().mode).toBe("read");
  });
});

describe("[[ completion", () => {
  const listbox = () => screen.queryByRole("listbox", { name: "Notes to link" });

  it("lists the vault's notes as the name is typed, and Enter inserts the link", async () => {
    editorApi();
    const { u } = await openInWrite();
    await lineBelow(u, "See [[[[");
    // The note itself isn't offered.
    expect(within(listbox()!).getAllByRole("option").map((o) => o.textContent)).toEqual(["roadmapWork / projects"]);
    await typeInto(u, "ro");
    expect(within(listbox()!).getByRole("option", { selected: true })).toHaveTextContent("roadmap");
    await u.keyboard("{Enter}");
    expect(editorBox().value).toBe(`${source}\nSee [[roadmap]]`);
    expect(editorBox().selectionStart).toBe(editorBox().value.length);
    expect(listbox()).toBeNull();
  });

  it("inserts on a tap and keeps the source focused; Escape closes the list", async () => {
    editorApi();
    const { u } = await openInWrite();
    await typeInto(u, " [[[[road");
    await u.click(within(listbox()!).getByRole("option"));
    expect(editorBox().value).toBe(`${source} [[roadmap]]`);
    expect(editorBox().el).toHaveFocus();

    await typeInto(u, " [[[[r");
    expect(listbox()).not.toBeNull();
    await u.keyboard("{Escape}");
    expect(listbox()).toBeNull();
    await typeInto(u, "o");
    expect(listbox()).toBeNull();
  });

  it("leaves Enter to an IME that is composing", async () => {
    editorApi();
    const { u } = await openInWrite();
    await typeInto(u, " [[[[ro");
    expect(listbox()).not.toBeNull();
    // CodeMirror leaves keys alone while it sees a composition, which jsdom can't make; the list must not pick.
    fireEvent.keyDown(editorBox().el, { key: "Enter", isComposing: true });
    fireEvent.keyDown(editorBox().el, { key: "Enter", keyCode: 229 });
    expect(editorBox().value).not.toContain("[[roadmap]]");
  });

  it("completes the [[ ]] the toolbar inserted", async () => {
    editorApi();
    const { u } = await openInWrite();
    await typeInto(u, " ");
    await u.click(screen.getByRole("button", { name: "Format" }));
    await u.click(screen.getByRole("button", { name: "Link" }));
    await typeInto(u, "road", { skipClick: true });
    expect(screen.getByRole("listbox", { name: "Notes to link" })).toBeInTheDocument();
    await u.keyboard("{Tab}");
    expect(editorBox().value).toBe(`${source} [[roadmap]]`);
  });
});

describe("[[ completion with notes of other vaults", () => {
  const team = "0123456789abcdef0123456789abcdef";
  const note = (path: string) => ({ name: path.split("/").at(-1), path, size: 1, kind: "note" });
  const vaultTree = (name: string, ...paths: string[]) => () => json(200, { root: { name, path: `/${name}`, folders: [], notes: paths.map(note) } });
  const rows = () => screen.queryAllByRole("option").map((o) => o.textContent);

  function vaults(own: object = {}) {
    return editorApi([ok], undefined, {
      "GET /api/vaults": () =>
        json(200, [
          { id: "w", name: "Work", notes: 2, ...own },
          { id: team, name: "Team", notes: 5 },
          { id: "s", name: "Secret", notes: 1, discreet: true },
        ]),
      "GET /api/vaults/Team/tree": vaultTree("Team", "/Team/road 1.md", "/Team/road 2.md", "/Team/road 3.md", "/Team/road 4.md", "/Team/road.png"),
      "GET /api/vaults/Secret/tree": vaultTree("Secret", "/Secret/road to nowhere.md"),
    });
  }

  it("come after the vault's own, three at most, and are linked by their web address", async () => {
    const { fetch } = vaults();
    const { u } = await openInWrite();
    await typeInto(u, " [[[[r");
    expect(rows()).toEqual(["roadmapWork / projects"]);
    await typeInto(u, "oa");
    await waitFor(() => expect(rows()).toEqual(["roadmapWork / projects", "road 1Team", "road 2Team", "road 3Team"]));
    expect(screen.queryByText(/will see this name/)).toBeNull();
    // A discreet vault is neither offered nor even read for it.
    expect(fetch.mock.calls.map(([r]) => new URL((r as Request).url).pathname)).not.toContain("/api/vaults/Secret/tree");
    await u.click(screen.getByRole("option", { name: /road 1/ }));
    expect(editorBox().value).toBe(`${source} [road 1](${window.location.origin}/n/${team}/road%201.md)`);
  });

  it("say, in a vault others read, that they will see it", async () => {
    vaults({ shared: true });
    const { u } = await openInWrite();
    await typeInto(u, " [[[[roa");
    expect(await screen.findByText("Others in Work will see this name and folder.")).toBeInTheDocument();
  });
});

describe("@ completion of dates", () => {
  const listbox = () => screen.queryByRole("listbox", { name: "Dates to link" });

  it("offers the day @tomorrow names, and Enter writes the day note's link", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 7, 10) });
    try {
      editorApi();
      const { u } = await openInWrite();
      await typeInto(u, " Call @tom");
      expect(within(listbox()!).getAllByRole("option").map((o) => o.textContent)).toEqual(["Tomorrow, Tuesday, December 8, 2026[[2026-12-08]]"]);
      await u.keyboard("{Enter}");
      expect(editorBox().value).toBe(`${source} Call [[2026-12-08]]`);
      expect(listbox()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers nothing for an address", async () => {
    editorApi();
    const { u } = await openInWrite();
    await typeInto(u, " anna@to");
    expect(listbox()).toBeNull();
  });
});

describe("[[ completion of headings and blocks", () => {
  const ROADMAP = "/Work/projects/roadmap.md";
  const roadmap = ["# Roadmap", "", "Why it matters. ^why", "", "## Next steps", "", "- ship it ^ship", "", "## C# [later]", "", "## The **road**map"].join("\n");
  const withRoadmap = (answer: () => Response | Promise<Response> = () => json(200, noteView(ROADMAP, roadmap, "r1"))) => editorApi([ok], undefined, { [`GET /api/notes${ROADMAP}`]: answer });
  const options = (name: string) => within(screen.getByRole("listbox", { name })).getAllByRole("option").map((o) => o.textContent);

  it("lists the headings of the note the name leads to, and inserts the one picked as a link can hold it", async () => {
    withRoadmap();
    const { u } = await openInWrite();
    await typeInto(u, " [[[[Roadmap#");
    expect(await screen.findByRole("listbox", { name: "Headings to link" })).toBeInTheDocument();
    expect(options("Headings to link")).toEqual(["RoadmapH1", "Next stepsH2", "C# [later]H2", "The roadmapH2"]);
    await typeInto(u, "c#");
    expect(screen.queryByRole("listbox", { name: "Headings to link" })).toBeNull();
    await typeInto(u, "{Backspace}{Backspace}lat");
    await u.keyboard("{Enter}");
    expect(editorBox().value).toBe(`${source} [[Roadmap#C later]]`);
  });

  it("inserts a heading as shown, without its Markdown marks, so the link renders", async () => {
    withRoadmap();
    const { u } = await openInWrite();
    await typeInto(u, " [[[[Roadmap#the road");
    await u.keyboard("{Enter}");
    expect(editorBox().value).toBe(`${source} [[Roadmap#The roadmap]]`);
  });

  it("lists the block ids that note has, with their text, and inserts one", async () => {
    withRoadmap();
    const { u } = await openInWrite();
    await typeInto(u, " [[[[roadmap#^");
    expect(await screen.findByRole("listbox", { name: "Blocks to link" })).toBeInTheDocument();
    expect(options("Blocks to link")).toEqual(["Why it matters.^why", "ship it^ship"]);
    await typeInto(u, "sh");
    await u.keyboard("{Enter}");
    expect(editorBox().value).toBe(`${source} [[roadmap#^ship]]`);
  });

  it("lists the open note's own headings after [[#, from the text as it is written", async () => {
    editorApi();
    const { u } = await openInWrite();
    await lineBelow(u, "## Fresh{Enter}[[[[#");
    expect(options("Headings to link")).toEqual(["PlanH1", "FreshH2"]);
    await typeInto(u, "fr");
    await u.keyboard("{Tab}");
    expect(editorBox().value).toBe(`${source}\n## Fresh\n[[#Fresh]]`);
  });

  it("takes a note it has read before from the cache, without reading it again", async () => {
    const fetch = withRoadmap().fetch;
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(["note", ROADMAP], noteView(ROADMAP, roadmap, "r1"));
    const { u } = await openInWrite(queryClient);
    await typeInto(u, " [[[[roadmap#");
    expect(await screen.findByRole("listbox", { name: "Headings to link" })).toBeInTheDocument();
    await typeInto(u, "{Backspace}{Backspace}{Backspace}{Backspace}{Backspace}{Backspace}{Backspace}{Backspace}[[roadmap#^");
    expect(await screen.findByRole("listbox", { name: "Blocks to link" })).toBeInTheDocument();
    const asked = fetch.mock.calls.map(([r]) => new URL((r as Request).url).pathname);
    expect(asked.filter((p) => p.includes("roadmap"))).toEqual([]);
  });

  it("says Loading… in a status region that is there before it, and Escape dismisses it", async () => {
    withRoadmap(() => new Promise(() => {}));
    const { u } = await openInWrite();
    await typeInto(u, " [[[[roadmap");
    const region = document.getElementById("link-completion-status");
    expect(region).toHaveAttribute("role", "status");
    expect(region).toHaveTextContent("");
    await typeInto(u, "#");
    expect(await screen.findByText("Loading…")).toBe(region);
    await u.keyboard("{Escape}");
    expect(screen.queryByText("Loading…")).toBeNull();
    expect(editorBox().value).toBe(`${source} [[roadmap#`);
    expect(screen.getByRole("textbox", { name: "Markdown source" })).toHaveFocus();
  });

  it("says Loading… while the note loads, and offers nothing for a name no note has", async () => {
    let answer!: () => void;
    const fetch = withRoadmap(() => new Promise((resolve) => (answer = () => resolve(json(200, noteView(ROADMAP, roadmap, "r1")))))).fetch;
    const { u } = await openInWrite();
    await typeInto(u, " [[[[roadmap#");
    expect(await screen.findByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByRole("listbox")).toBeNull();
    // Enter is still the editor's, which continues the list.
    await u.keyboard("{Enter}");
    expect(editorBox().value).toBe(`${source} [[roadmap#\n- [ ] `);
    await u.keyboard("{Control>}z{/Control}");
    expect(editorBox().value).toBe(`${source} [[roadmap#`);
    await act(async () => answer());
    await typeInto(u, "{Backspace}#");
    expect(await screen.findByRole("listbox", { name: "Headings to link" })).toBeInTheDocument();
    expect(screen.queryByText("Loading…")).toBeNull();

    await typeInto(u, "]] [[[[nothing#");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.queryByText("Loading…")).toBeNull();
    const asked = fetch.mock.calls.map(([r]) => new URL((r as Request).url).pathname);
    expect(asked.filter((p) => p.includes("nothing"))).toEqual([]);
  });
});

describe("Markdown link completion", () => {
  const ROADMAP = "/Work/projects/roadmap.md";
  const roadmap = ["# Roadmap", "", "## Next steps"].join("\n");
  const options = (name: string) => within(screen.getByRole("listbox", { name })).getAllByRole("option").map((o) => o.textContent);

  it("lists the notes after ](, and inserts the one picked by its path from the vault's root", async () => {
    editorApi();
    const { u } = await openInWrite();
    await typeInto(u, " [[the road](ro");
    expect(options("Notes to link")).toEqual(["roadmapWork / projects"]);
    fireEvent.keyDown(editorBox().el, { key: "Enter", code: "Enter" });
    expect(editorBox().value).toBe(`${source} [the road](/projects/roadmap.md)`);
    expect(editorBox().selectionStart).toBe(editorBox().value.length);
  });

  it("lists that note's headings after #, and inserts the one picked encoded", async () => {
    editorApi([ok], undefined, { [`GET /api/notes${ROADMAP}`]: () => json(200, noteView(ROADMAP, roadmap, "r1")) });
    const { u } = await openInWrite();
    await typeInto(u, " [[next](/projects/roadmap.md#ne");
    expect(await screen.findByRole("listbox", { name: "Headings to link" })).toBeInTheDocument();
    expect(options("Headings to link")).toEqual(["Next stepsH2"]);
    await u.keyboard("{Enter}");
    expect(editorBox().value).toBe(`${source} [next](/projects/roadmap.md#Next%20steps)`);
  });
});

describe("Named from its heading", () => {
  const UNTITLED = "/Home/Garden/Untitled.md";
  const untitledUrl = "/notes/Home/Garden/Untitled.md";
  const BEET = "/Home/Garden/Beet.md";
  type Move = { from: string; to: string; keepLinks: boolean; exact: boolean };

  // Unmounted first, as above: the store's change would otherwise reach a mounted shell outside act().
  afterEach(() => {
    cleanup();
    resetRenames();
    useSyncStatus.setState({ editors: {} });
  });

  /** The vault Home with its notes; PUTs and moves change them, and every PUT and move is logged in order. */
  function gardenApi({
    notes = { [UNTITLED]: "# ", [BEET]: "Beet text." },
    move,
    tree: treeHook,
    extra = {},
  }: {
    notes?: Record<string, string>;
    move?: (body: Move) => Response | Promise<Response>;
    /** Runs before each tree answer; what it awaits holds that answer. */
    tree?: () => void | Promise<void>;
    extra?: Parameters<typeof fakeApi>[0];
  } = {}) {
    const access = { level: "owner" };
    const store = new Map(Object.entries(notes).map(([p, content]) => [p, { content, version: "v1" }]));
    const log: string[] = [];
    const puts: { path: string; content: string }[] = [];
    const moves: Move[] = [];
    const pathOf = (r: Request) => decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
    const tree = () => ({
      damaged: 0,
      root: {
        name: "Home",
        path: "/Home",
        notes: [],
        folders: [{ name: "Garden", path: "/Home/Garden", folders: [], notes: [...store.keys()].map((p) => ({ name: p.slice(p.lastIndexOf("/") + 1), path: p, size: 1 })) }],
      },
    });
    const fetch = fakeApi({
      "GET /api/session": () => json(200, { user, previousSignInAt: null }),
      "GET /api/vaults": () => json(200, [{ name: "Home", notes: store.size, level: access.level }]),
      "GET /api/vaults/Home/tree": async () => {
        log.push("GET tree");
        await treeHook?.();
        return json(200, tree());
      },
      "GET /api/notes/*": (r) => {
        const note = store.get(pathOf(r));
        return note ? json(200, noteView(pathOf(r), note.content, note.version)) : json(404, { error: "Not found." });
      },
      "PUT /api/notes/*": async (r) => {
        const path = pathOf(r);
        const { content } = (await r.json()) as { content: string };
        log.push(`PUT ${path}`);
        puts.push({ path, content });
        const old = store.get(path);
        const version = old ? `v${Number(old.version.slice(1)) + 1}` : "v1";
        store.set(path, { content, version });
        return json(old ? 200 : 201, noteView(path, content, version));
      },
      "POST /api/move": async (r) => {
        const body = (await r.json()) as Move;
        moves.push(body);
        log.push(`MOVE ${body.from} → ${body.to}`);
        const answer = move && (await move(body));
        if (answer && !answer.ok) return answer;
        const note = store.get(body.from);
        if (!note) return json(404, { error: `There is no note at ${body.from}.` });
        store.delete(body.from);
        store.set(body.to, note);
        return json(200, { message: `Moved ${body.from} to ${body.to}`, path: body.to, version: note.version });
      },
      "GET /api/links/*": () => json(200, []),
      "GET /api/backlinks/*": () => json(200, []),
      "GET /api/changes": () => json(200, []),
      "GET /api/member-notices": () => json(200, []),
      ...extra,
    });
    return { fetch, log, puts, moves, store, access };
  }

  async function writeIn(url: string, queryClient?: QueryClient) {
    const u = typist();
    const router = renderApp(url, queryClient);
    await u.click(await screen.findByRole("button", { name: "Write" }));
    await screen.findByRole("textbox", { name: "Markdown source" });
    return { u, router };
  }
  const read = (u: ReturnType<typeof typist>) => u.click(screen.getByRole("button", { name: "Read" }));
  // Exact: a folder of that name appearing meanwhile can't take the note in.
  const named = (to: string, from = UNTITLED): Move => ({ from, to, keepLinks: false, exact: true });
  const openInTree = async (u: ReturnType<typeof typist>, name: string) => {
    await u.click(screen.getByRole("button", { name: "Open file tree" }));
    await u.click(within(screen.getByRole("dialog", { name: "File tree" })).getByRole("button", { name }));
  };
  const menuItems = async (u: ReturnType<typeof typist>, label: string) => {
    await u.click(screen.getByRole("button", { name: label }));
    const items = screen.getAllByRole("menuitem").map(menuText);
    await u.keyboard("{Escape}");
    return items;
  };

  it("starts a new note with `# ` and the caret after it", async () => {
    const { puts } = gardenApi({ notes: { [BEET]: "Beet text." } });
    const u = typist();
    const router = renderApp("/notes/Home/Garden/Beet.md");
    await screen.findByText("Beet text.");
    await u.click(screen.getByRole("button", { name: "New" }));
    await u.click(screen.getByRole("menuitem", { name: "New note" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(untitledUrl));
    expect(puts).toEqual([{ path: UNTITLED, content: "# " }]);
    await waitFor(() => expect(editorBox().value).toBe("# "));
    expect(editorBox().el).toHaveFocus();
    expect([editorBox().selectionStart, editorBox().selectionEnd]).toEqual([2, 2]);
  });

  it("names the note on Read, after its last save, and the URL follows", async () => {
    const { log, moves, store } = gardenApi();
    const { u, router } = await writeIn(untitledUrl);
    await typeInto(u, "Einkaufsliste");
    await wait(800);
    await read(u);
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Home/Garden/Einkaufsliste.md"));
    expect(moves).toEqual([named("/Home/Garden/Einkaufsliste.md")]);
    expect(log.filter((l) => !l.startsWith("GET")).at(-1)).toBe(`MOVE ${UNTITLED} → /Home/Garden/Einkaufsliste.md`);
    expect(store.get("/Home/Garden/Einkaufsliste.md")?.content).toBe("# Einkaufsliste");
    expect(useEditor.getState().currentPath).toBe("/Home/Garden/Einkaufsliste.md");
    // Found, not held on to: the note is read again after the move, which may render the heading anew.
    await screen.findByRole("heading", { level: 1, name: "Einkaufsliste" });
  });

  it("asks nothing more for the old name once the note is named", async () => {
    const { fetch } = gardenApi({ extra: { "GET /api/publications/*": () => json(404, { error: "Not found." }) } });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { u, router } = await writeIn(untitledUrl, queryClient);
    await typeInto(u, "Einkaufsliste");
    await wait(800);
    await read(u);
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Home/Garden/Einkaufsliste.md"));
    await screen.findByRole("heading", { level: 1, name: "Einkaufsliste" });
    await wait(100);
    const sent = fetch.mock.calls.map(([r]) => `${r.method} ${decodeURIComponent(new URL(r.url).pathname)}`);
    const after = sent.slice(sent.indexOf("POST /api/move") + 1);
    expect(after.filter((r) => r.includes("Untitled.md"))).toEqual([]);
    expect(after).toContain("GET /api/notes/Home/Garden/Einkaufsliste.md");
    // Gone once nothing shows it: a new note at the old name later doesn't show this one's text.
    cleanup();
    expect(queryClient.getQueryData(["note", UNTITLED])).toBeUndefined();
  });

  it("leaves highlight and maths marks out of the name", async () => {
    const { moves } = gardenApi();
    const { u, router } = await writeIn(untitledUrl);
    await typeInto(u, "==Tomaten== $x$");
    await read(u);
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Home/Garden/Tomaten%20x.md"));
    expect(moves).toEqual([named("/Home/Garden/Tomaten x.md")]);
  });

  it("keeps text typed just before Read", async () => {
    const { log, puts, store } = gardenApi();
    const { u, router } = await writeIn(untitledUrl);
    await typeInto(u, "Einkaufsliste{Enter}{Enter}- Tomaten");
    await read(u);
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Home/Garden/Einkaufsliste.md"));
    const writes = log.filter((l) => !l.startsWith("GET"));
    expect(writes.at(-1)).toBe(`MOVE ${UNTITLED} → /Home/Garden/Einkaufsliste.md`);
    expect(writes.slice(0, -1).every((l) => l === `PUT ${UNTITLED}`)).toBe(true);
    expect(puts.at(-1)?.content).toBe("# Einkaufsliste\n\n- Tomaten");
    expect(store.get("/Home/Garden/Einkaufsliste.md")?.content).toBe("# Einkaufsliste\n\n- Tomaten");
  });

  it("names it when another note opens, and stays on that note", async () => {
    const { moves } = gardenApi();
    const { u, router } = await writeIn(untitledUrl);
    await typeInto(u, "Einkaufsliste");
    await u.click(screen.getByRole("button", { name: "Open file tree" }));
    await u.click(within(screen.getByRole("dialog", { name: "File tree" })).getByRole("button", { name: "Beet" }));
    await waitFor(() => expect(moves).toEqual([named("/Home/Garden/Einkaufsliste.md")]));
    await wait(50);
    expect(router.state.location.pathname).toBe("/notes/Home/Garden/Beet.md");
    expect(useEditor.getState().currentPath).toBe(BEET);
    expect(useEditor.getState().recentPaths.slice(0, 2)).toEqual([BEET, "/Home/Garden/Einkaufsliste.md"]);
    expect(useEditor.getState().recentPaths).not.toContain(UNTITLED);
    await screen.findByText("Beet text.");
  });

  it("leaves it unnamed under a window, such as Settings, and in Write mode once that closes", async () => {
    const { moves } = gardenApi({ extra: { "GET /api/account/preferences": () => json(200, { askPasswordForDownloads: true }) } });
    const { u, router } = await writeIn(untitledUrl);
    await typeInto(u, "Einkaufsliste");
    await wait(800);
    await navigateAway(router, "/settings/general/appearance");
    const settings = await screen.findByRole("dialog", { name: "Settings" }, { timeout: 5_000 });
    await wait(800);
    expect(moves).toEqual([]);
    expect(router.state.location.pathname).toBe("/settings/general/appearance");
    await u.click(within(settings).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(untitledUrl));
    await wait(50);
    expect(moves).toEqual([]);
    expect(useEditor.getState().mode).toBe("write");
    expect(useEditor.getState().currentPath).toBe(UNTITLED);
  });

  // Not for a window, such as Settings: the note stays open under it, in Write mode.
  it("names it when leaving the notes for the board", async () => {
    const { moves } = gardenApi();
    const { u, router } = await writeIn(untitledUrl);
    await typeInto(u, "Einkaufsliste");
    await wait(800);
    await act(() => router.navigate("/board/Home"));
    await waitFor(() => expect(moves).toEqual([named("/Home/Garden/Einkaufsliste.md")]));
    await wait(50);
    expect(router.state.location.pathname).toBe("/board/Home");
    expect(useEditor.getState().recentPaths[0]).toBe("/Home/Garden/Einkaufsliste.md");
    expect(useEditor.getState().recentPaths).not.toContain(UNTITLED);
  });

  it("leaves a named note alone", async () => {
    const { moves, puts } = gardenApi({ notes: { "/Home/Garden/Markt.md": "# Einkaufsliste Samstag" } });
    const { u } = await writeIn("/notes/Home/Garden/Markt.md");
    await typeInto(u, "!");
    await read(u);
    await waitFor(() => expect(useEditor.getState().mode).toBe("read"));
    await wait(50);
    expect(puts).toEqual([{ path: "/Home/Garden/Markt.md", content: "# Einkaufsliste Samstag!" }]);
    expect(moves).toEqual([]);
  });

  it("renames an Obsidian `Untitled 1.md`", async () => {
    const { moves } = gardenApi({ notes: { "/Home/Garden/Untitled 1.md": "" } });
    const { u, router } = await writeIn("/notes/Home/Garden/Untitled%201.md");
    await typeInto(u, "# Beet");
    await read(u);
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Home/Garden/Beet.md"));
    expect(moves).toEqual([named(BEET, "/Home/Garden/Untitled 1.md")]);
  });

  it("skips while someone else edits the note", async () => {
    const { moves } = gardenApi();
    const { u } = await writeIn(untitledUrl);
    act(() => useSyncStatus.setState({ editors: { [presenceKey("Home", "Garden/Untitled.md")]: ["Bob"] } }));
    await typeInto(u, "Einkaufsliste");
    await read(u);
    await waitFor(() => expect(useEditor.getState().mode).toBe("read"));
    await wait(50);
    expect(moves).toEqual([]);
  });

  it("sends no move while text is unsaved", async () => {
    const { moves, puts } = gardenApi({ notes: { [UNTITLED]: "# Einkaufsliste" } });
    const { u } = await writeIn(untitledUrl);
    await typeInto(u, "{Enter}- Tomaten");
    // Write mode ended under the editor, without its guard (a role lowered meanwhile): what was typed is sent as it
    // goes, and a move now could overtake that save.
    act(() => useEditor.getState().setMode("read"));
    await wait(50);
    await waitFor(() => expect(puts.at(-1)).toEqual({ path: UNTITLED, content: "# Einkaufsliste\n- Tomaten" }));
    expect(moves).toEqual([]);
  });

  it("says so when the move fails, once", async () => {
    const { moves, store } = gardenApi({ move: () => json(409, { error: "There is a note named Einkaufsliste.md there already." }) });
    const { u, router } = await writeIn(untitledUrl);
    await typeInto(u, "Einkaufsliste");
    await read(u);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't name the note from its heading: There is a note named Einkaufsliste.md there already.");
    expect(router.state.location.pathname).toBe(untitledUrl);
    expect(store.get(UNTITLED)?.content).toBe("# Einkaufsliste");

    // Said for that note only; coming back to it without a new Write session sends nothing again.
    await openInTree(u, "Beet");
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Home/Garden/Beet.md"));
    expect(screen.queryByText(/Couldn't name the note/)).not.toBeInTheDocument();
    await openInTree(u, "Untitled");
    await waitFor(() => expect(router.state.location.pathname).toBe(untitledUrl));
    await screen.findByText(/Couldn't name the note/);
    await wait(50);
    expect(moves).toHaveLength(1);
  });

  it("gives up after 15 s without an answer, says so, and lets Write mode start again", async () => {
    const { moves } = gardenApi({ move: () => new Promise<Response>(() => {}) });
    const { u, router } = await writeIn(untitledUrl);
    await typeInto(u, "Einkaufsliste");
    await read(u);
    await waitFor(() => expect(moves).toHaveLength(1));
    expect(screen.getByRole("button", { name: "Write" })).toBeDisabled();
    await wait(15_000);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't name the note from its heading: The server didn't answer in time.");
    expect(screen.getByRole("button", { name: "Write" })).toBeEnabled();
    expect(router.state.location.pathname).toBe(untitledUrl);
  });

  it("leaves a note alone that was moved by hand from Write mode", async () => {
    const { moves } = gardenApi();
    const { u, router } = await writeIn(untitledUrl);
    await typeInto(u, "Einkaufsliste");
    await wait(800);
    await u.click(screen.getByRole("button", { name: "Open file tree" }));
    await u.click(within(screen.getByRole("dialog", { name: "File tree" })).getByRole("button", { name: "Actions for Untitled" }));
    await u.click(screen.getByRole("menuitem", { name: "Rename or move…" }));
    const dialog = await screen.findByRole("dialog", { name: /Rename or move/ });
    await u.clear(within(dialog).getByLabelText("Name"));
    await u.type(within(dialog).getByLabelText("Name"), "Markt");
    await u.click(within(dialog).getByRole("button", { name: "Move" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Home/Garden/Markt.md"));
    await wait(100);
    expect(moves).toEqual([{ from: UNTITLED, to: "/Home/Garden/Markt.md", keepLinks: false, exact: false }]);
    expect(screen.queryByText(/Couldn't name the note/)).not.toBeInTheDocument();
  });

  it("names two untitled notes left one after the other, each by a fresh look at the folder", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { moves } = gardenApi({
      notes: { [UNTITLED]: "# ", "/Home/Garden/Untitled 2.md": "# ", [BEET]: "Beet text." },
      move: (body) => (body.from === UNTITLED ? gate.then(() => json(200, {})) : json(200, {})),
    });
    const { u } = await writeIn(untitledUrl);
    await typeInto(u, "Einkaufsliste");
    await read(u);
    await waitFor(() => expect(moves).toHaveLength(1));

    await openInTree(u, "Untitled 2");
    await u.click(await screen.findByRole("button", { name: "Write" }));
    await typeInto(u, "Einkaufsliste", {}, sourceOf(await screen.findByRole("textbox", { name: "Markdown source" })));
    await openInTree(u, "Beet");
    await screen.findByText("Beet text.");
    await wait(50);
    expect(moves).toHaveLength(1);

    await act(async () => release());
    await waitFor(() => expect(moves).toEqual([named("/Home/Garden/Einkaufsliste.md"), named("/Home/Garden/Einkaufsliste 2.md", "/Home/Garden/Untitled 2.md")]));
  });

  it("offers no Rename or move for the note while it is being named", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { moves } = gardenApi({ move: () => gate.then(() => json(200, {})) });
    const { u, router } = await writeIn(untitledUrl);
    await typeInto(u, "Einkaufsliste");
    await read(u);
    await waitFor(() => expect(moves).toHaveLength(1));
    expect(await menuItems(u, "Note actions")).not.toContain("Rename or move…");
    await u.click(screen.getByRole("button", { name: "Open file tree" }));
    expect(await menuItems(u, "Actions for Untitled")).not.toContain("Rename or move…");
    expect(await menuItems(u, "Actions for Beet")).toContain("Rename or move…");

    await act(async () => release());
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Home/Garden/Einkaufsliste.md"));
    await screen.findByRole("button", { name: "Actions for Einkaufsliste" });
    expect(await menuItems(u, "Actions for Einkaufsliste")).toContain("Rename or move…");
  });

  it("leaves it alone once the vault is only read", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { moves, puts, access } = gardenApi();
    const { u } = await writeIn(untitledUrl, queryClient);
    await typeInto(u, "Einkaufsliste");
    await wait(800);
    await waitFor(() => expect(puts.at(-1)?.content).toBe("# Einkaufsliste"));
    // The role was lowered: the vault list read again says so, and Write mode ends.
    access.level = "read";
    await act(() => queryClient.invalidateQueries({ queryKey: ["vaults"] }));
    await waitFor(() => expect(useEditor.getState().mode).toBe("read"));
    await wait(100);
    expect(moves).toEqual([]);
  });

  it("stops when the session ends while it looks at the folder", async () => {
    let holding = false;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { moves } = gardenApi({ tree: () => (holding ? gate : undefined) });
    const { u } = await writeIn(untitledUrl);
    await typeInto(u, "Einkaufsliste");
    await wait(800);
    holding = true;
    await read(u);
    await waitFor(() => expect(useEditor.getState().mode).toBe("read"));
    await wait(50);
    act(() => useSession.getState().reset());
    await act(async () => release());
    await wait(100);
    expect(moves).toEqual([]);
    expect(screen.queryByText(/Couldn't name the note/)).not.toBeInTheDocument();
  });

  it("sends no move when the user signs out from Write mode", async () => {
    const { moves, puts } = gardenApi({ extra: { "DELETE /api/session": () => noContent() } });
    const { u, router } = await writeIn(untitledUrl);
    await typeInto(u, "Einkaufsliste");
    await u.click(screen.getByRole("button", { name: "Open file tree" }));
    await act(async () => void fireEvent.click(within(screen.getByRole("dialog", { name: "File tree" })).getByRole("button", { name: "Sign out" })));
    await waitFor(() => expect(router.state.location.pathname).toBe("/signin"));
    await wait(100);
    expect(puts.at(-1)?.content).toBe("# Einkaufsliste");
    expect(moves).toEqual([]);
  });

  it("doesn't enter Write while the move is in flight, and saves nothing to the old path after it", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { log, moves } = gardenApi({ move: () => gate.then(() => json(200, {})) });
    const { u, router } = await writeIn(untitledUrl);
    await typeInto(u, "Einkaufsliste");
    await read(u);
    await waitFor(() => expect(moves).toHaveLength(1));
    expect(screen.getByRole("button", { name: "Write" })).toBeDisabled();
    act(() => useEditor.getState().setMode("write"));
    expect(useEditor.getState().mode).toBe("read");
    act(() => useEditor.getState().openNote(UNTITLED, "write"));
    expect(useEditor.getState().mode).toBe("read");

    await act(async () => release());
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Home/Garden/Einkaufsliste.md"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Write" })).toBeEnabled());
    await wait(1000);
    expect(log.slice(log.indexOf(`MOVE ${UNTITLED} → /Home/Garden/Einkaufsliste.md`))).not.toContain(`PUT ${UNTITLED}`);
  });

  it("opens a second new note and stays on it", async () => {
    const { puts } = gardenApi();
    const { u, router } = await writeIn(untitledUrl);
    await typeInto(u, "Einkaufsliste");
    await read(u);
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Home/Garden/Einkaufsliste.md"));

    await u.click(screen.getByRole("button", { name: "New" }));
    await u.click(screen.getByRole("menuitem", { name: "New note" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(untitledUrl));
    expect(puts.at(-1)).toEqual({ path: UNTITLED, content: "# " });
    await waitFor(() => expect(editorBox().value).toBe("# "));
    await wait(100);
    expect(router.state.location.pathname).toBe(untitledUrl);
    expect(useEditor.getState()).toMatchObject({ currentPath: UNTITLED, mode: "write" });
  });

  it("sends nothing for an untitled note without a heading", async () => {
    const { log, moves } = gardenApi();
    const { u } = await writeIn(untitledUrl);
    await wait(50);
    const before = log.length;
    await read(u);
    await waitFor(() => expect(useEditor.getState().mode).toBe("read"));
    await wait(50);
    expect(log.slice(before)).not.toContain("GET tree");
    expect(moves).toEqual([]);
  });

  it("moves once under StrictMode, when Write mode really ends", async () => {
    const { moves } = gardenApi({ notes: { [UNTITLED]: "# Beet" } });
    const u = typist();
    const router = createMemoryRouter(routes, { initialEntries: [untitledUrl] });
    render(
      <StrictMode>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </StrictMode>,
    );
    await u.click(await screen.findByRole("button", { name: "Write" }));
    await screen.findByRole("textbox", { name: "Markdown source" });
    await wait(100);
    expect(moves).toEqual([]);
    await read(u);
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Home/Garden/Beet.md"));
    await wait(100);
    expect(moves).toEqual([named(BEET)]);
  });
});

describe("Insert template", () => {
  const MEETING = "/Work/Templates/Meeting.md";
  const meeting = "---\ntags: [meeting]\n---\n## {{title}} on {{date}}\n";
  const notesIn = (folder: string, names: string[]) => names.map((n) => ({ name: n, path: `${folder}/${n}`, size: 1 }));
  const templates = {
    name: "Templates",
    path: "/Work/Templates",
    folders: [{ name: "Daily", path: "/Work/Templates/Daily", folders: [], notes: notesIn("/Work/Templates/Daily", ["Day.md"]) }],
    notes: [...notesIn("/Work/Templates", ["Meeting.md", "Review.md"]), { name: "scan.png", path: "/Work/Templates/scan.png", size: 1, kind: "image" }],
  };
  const withTemplates = { ...tree, root: { ...tree.root, folders: [...tree.root.folders, templates] } };
  const list = () => screen.queryByRole("listbox", { name: "Templates" });
  const names = () => within(list()!).getAllByRole("option").map((o) => o.textContent);

  /** The plan note in Write mode, `content` its text, with the vault's templates (`root` its tree). */
  async function writing(content = source, root = withTemplates) {
    vi.setSystemTime(new Date("2026-11-19T23:30:00Z"));
    const puts = editorApi([ok], () => json(200, noteView(PLAN, content, "v1")), {
      "GET /api/vaults/Work/tree": () => json(200, root),
      [`GET /api/notes${MEETING}`]: () => json(200, noteView(MEETING, meeting, "m1")),
      "GET /api/account/calendar": () => json(200, { zone: "Europe/Vienna", serverZone: "UTC" }),
      "PUT /api/notes/Work/Templates/Untitled.md": () => json(201, noteView("/Work/Templates/Untitled.md", "# ", "u1")),
    });
    const opened = await openInWrite();
    // The phone's bar: Insert template is in its Insert row.
    await opened.u.click(screen.getByRole("button", { name: "Insert" }));
    return { ...opened, puts };
  }

  it("lists the notes under Templates by name, their folder below it, and filters them as typed", async () => {
    const { u } = await writing();
    await u.click(screen.getByRole("button", { name: "Insert template" }));
    expect(screen.getByRole("combobox", { name: "Find a template" })).toHaveFocus();
    await waitFor(() => expect(names()).toEqual(["DayDaily", "Meeting", "Review"]));
    await u.keyboard("rev");
    expect(names()).toEqual(["Review"]);
  });

  it("Enter inserts the chosen one at the caret, its properties merged, in the user's zone; the template stays as it was", async () => {
    const { u, puts } = await writing();
    editorBox().setSelectionRange(source.indexOf("write"), source.indexOf("write") + "write".length);
    await u.click(screen.getByRole("button", { name: "Insert template" }));
    await waitFor(() => expect(list()).not.toBeNull());
    await u.keyboard("meet{Enter}");
    // 23:30 in UTC is past midnight in Vienna.
    const body = "## plan on 2026-11-20\n";
    const expected = `---\ntags:\n  - meeting\n---\n${source.replace("write", body)}`;
    await waitFor(() => expect(editorBox().value).toBe(expected));
    expect(list()).toBeNull();
    expect(editorBox().el).toHaveFocus();
    const caret = expected.indexOf(body) + body.length;
    expect([editorBox().selectionStart, editorBox().selectionEnd]).toEqual([caret, caret]);
    await wait(800);
    await waitFor(() => expect(puts).toEqual([{ content: expected, version: "v1" }]));
    // Only the plan was written; the template was only read.
    const writes = puts.fetch.mock.calls.map(([r]) => `${r.method} ${new URL(r.url).pathname}`).filter((k) => !k.startsWith("GET"));
    expect(writes).toEqual([`PUT /api/notes${PLAN}`]);
  });

  it("inserts only the body where the note's properties can't be read, and says so", async () => {
    const content = "---\nnested:\n  key: v\n---\n# Plan\n";
    const { u } = await writing(content);
    editorBox().setSelectionRange(content.length, content.length);
    await u.click(screen.getByRole("button", { name: "Insert template" }));
    await waitFor(() => expect(list()).not.toBeNull());
    await u.keyboard("meet{Enter}");
    await waitFor(() => expect(editorBox().value).toBe(`${content}## plan on 2026-11-20\n`));
    expect(screen.getByRole("status", { name: "Template" })).toHaveTextContent("The template's properties weren't added: this note's properties can't be read.");
  });

  it("tells assistive technology the toolbar button opens a listbox, and whether it is open", async () => {
    const { u } = await writing();
    const button = screen.getByRole("button", { name: "Insert template" });
    expect(button).toHaveAttribute("aria-haspopup", "listbox");
    expect(button).toHaveAttribute("aria-expanded", "false");
    await u.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
  });

  it("points the combobox at an element that is there while listing and matching nothing", async () => {
    const controlled = () => {
      const box = screen.getByRole("combobox", { name: "Find a template" });
      const id = box.getAttribute("aria-controls");
      expect(id).toBeTruthy();
      expect(document.getElementById(id!)).not.toBeNull();
      return box;
    };
    const { u } = await writing();
    await u.click(screen.getByRole("button", { name: "Insert template" }));
    controlled();
    await waitFor(() => expect(names()).toHaveLength(3));
    const box = controlled();
    expect(box.getAttribute("aria-activedescendant")).toBe(within(list()!).getAllByRole("option")[0].id);
    await u.keyboard("nothing like it");
    expect(screen.getByText("No template matches")).toBeInTheDocument();
    expect(controlled()).toHaveAttribute("aria-expanded", "false");
    expect(controlled()).not.toHaveAttribute("aria-activedescendant");
  });

  it("points the combobox at an element that is there without templates too", async () => {
    const { u } = await writing(source, tree);
    await u.click(screen.getByRole("button", { name: "Insert template" }));
    await screen.findByText(/No templates yet/);
    const id = screen.getByRole("combobox", { name: "Find a template" }).getAttribute("aria-controls");
    expect(document.getElementById(id!)).not.toBeNull();
  });

  it("keeps the hint's status region there, and clears its text when the list opens again, from the palette too", async () => {
    const content = "---\nnested:\n  key: v\n---\n# Plan\n";
    const { u } = await writing(content);
    const status = screen.getByRole("status", { name: "Template" });
    expect(status).toHaveTextContent("");
    editorBox().setSelectionRange(content.length, content.length);
    await u.click(screen.getByRole("button", { name: "Insert template" }));
    await waitFor(() => expect(list()).not.toBeNull());
    await u.keyboard("meet{Enter}");
    await waitFor(() => expect(status).toHaveTextContent("this note's properties can't be read"));
    act(() => useEditor.getState().setTemplates(true));
    await waitFor(() => expect(list()).not.toBeNull());
    expect(screen.getByRole("status", { name: "Template" })).toBe(status);
    expect(status).toHaveTextContent("");
  });

  it("Escape closes the list and gives the editor its caret back", async () => {
    const { u } = await writing();
    editorBox().setSelectionRange(3, 3);
    await u.click(screen.getByRole("button", { name: "Insert template" }));
    await u.keyboard("{Escape}");
    expect(list()).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Find a template" })).toBeNull();
    expect(editorBox().el).toHaveFocus();
    expect(editorBox().selectionStart).toBe(3);
    expect(editorBox().value).toBe(source);
  });

  it("without templates, says where they come from and makes the first with New template", async () => {
    const { u, router } = await writing(source, tree);
    await u.click(screen.getByRole("button", { name: "Insert template" }));
    expect(await screen.findByText("No templates yet. Notes in a folder named Templates at the top of this vault show up here.")).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "New template" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/Templates/Untitled.md"));
    expect(useEditor.getState()).toMatchObject({ currentPath: "/Work/Templates/Untitled.md", mode: "write" });
  });

  it("is a command in the palette while a note is in Write mode, and not in Read mode", async () => {
    const { u } = await writing();
    const palette = async () => {
      act(() => useEditor.getState().setOverlay("palette"));
      await u.type(await screen.findByRole("combobox", { name: "Find a command, vault or note" }), "insert template");
    };
    await palette();
    await u.click(await screen.findByRole("option", { name: "Insert template, plan" }));
    await waitFor(() => expect(list()).not.toBeNull());
    expect(screen.getByRole("combobox", { name: "Find a template" })).toHaveFocus();
    await u.keyboard("{Escape}");

    await act(() => useEditor.getState().endWrite());
    await palette();
    await wait(50);
    expect(screen.queryByRole("option", { name: "Insert template, plan" })).toBeNull();
  });
});

describe("Offline in a vault this device doesn't keep", () => {
  afterEach(() => {
    setOfflineWrites(null);
    useOfflineMode.setState({ offline: false });
  });

  /** The connection goes: offline writes on, with no copy of Work on this device. */
  const goOffline = () =>
    act(() => {
      setOfflineWrites({ vaultFor: () => null, written() {} });
      useOfflineMode.setState({ offline: true });
    });

  it("dims Write and the note's writing actions with Needs a connection, and the note stays readable", async () => {
    editorApi();
    renderApp(planUrl);
    await screen.findByRole("button", { name: "Write" });
    expect(screen.getByRole("button", { name: "Write" })).toBeEnabled();
    goOffline();
    const write = screen.getByRole("button", { name: "Write" });
    expect(write).toBeDisabled();
    expect(write).toHaveAttribute("title", "Needs a connection");
    const bar = screen.getByRole("group", { name: "This note" });
    for (const name of ["Rename or move", "Move to trash"]) {
      expect(within(bar).getByRole("button", { name })).toBeDisabled();
      expect(within(bar).getByRole("button", { name })).toHaveAttribute("title", "Needs a connection");
    }
    expect(screen.getByRole("checkbox", { name: /write the roadmap/ })).toBeDisabled();
    expect(screen.getByText("write the roadmap")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Note actions" }));
    const item = screen.getByRole("menuitem", { name: /^Move to trash/ });
    expect(item).toBeDisabled();
    expect(item).toHaveTextContent("Needs a connection");
    // Reading stays: what the copy can show is offered as before.
    expect(screen.getByRole("menuitem", { name: /^Find in note/ })).toBeEnabled();
  });

  it("keeps text written when the connection went, and leaving asks Discard or Stay", async () => {
    editorApi();
    const { u, router } = await openInWrite();
    await typeInto(u, " mine");
    goOffline();
    await wait(1000);
    expect(editorBox().value).toBe(`${source} mine`);

    await navigateAway(router, "/notes/Work/projects/roadmap.md");
    const asking = await screen.findByRole("alertdialog", { name: "Discard what isn't saved?" });
    await u.click(within(asking).getByRole("button", { name: "Stay" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(router.state.location.pathname).toBe(planUrl);
    expect(editorBox().value).toBe(`${source} mine`);

    await wait(50);
    await navigateAway(router, "/notes/Work/projects/roadmap.md");
    await u.click(within(await screen.findByRole("alertdialog", { name: "Discard what isn't saved?" })).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/projects/roadmap.md"));
    expect(await screen.findByText("Roadmap text.")).toBeInTheDocument();
  });
});

describe("Offline after a reload, in a vault kept here", () => {
  afterEach(() => {
    setOfflineWrites(null);
    useOfflineMode.setState({ offline: false });
  });

  /**
   * Reloaded offline and unlocked: the vault list can't be read, the copy keeps the plan note in Work (as `mirror`,
   * Work's own or a read-only one), agreed with Kumbu² once, so trashing it is a change waiting.
   */
  async function reloadedOffline(mirror?: (vaults: Record<string, VaultMirror>) => VaultMirror) {
    const copy = await offlineCopy();
    const work = mirror?.(copy.vaults) ?? copy.vaults.Work!;
    await copy.vaults.Work!.files().writeIf("projects/plan.md", null, source);
    await copy.vaults.Work!.stateStore().save({ bases: { "projects/plan.md": await versionOf(source) }, cursor: null, lastFullAt: null, lastSyncAt: null });
    setOfflineWrites({ vaultFor: (path) => (vaultOfPath(path) === "Work" ? { mirror: work, inVault: path.split("/").slice(2).join("/") } : null), written() {} });
    useOfflineMode.setState({ offline: true });
    return copy;
  }
  const vaultOfPath = (path: string) => path.split("/")[1];
  const unreadList = { "GET /api/vaults": () => Promise.reject(new TypeError("Failed to fetch")) };

  it("offers Delete note, which trashes into the copy, and dims the server's actions with Needs a connection", async () => {
    const { vaults } = await reloadedOffline();
    const api = editorApi([ok], undefined, unreadList);
    renderApp(planUrl);
    await screen.findByRole("button", { name: "Write" });
    await userEvent.click(screen.getByRole("button", { name: "Note actions" }));
    expect(screen.getByRole("menuitem", { name: "Move to trash" })).toBeEnabled();
    for (const name of ["Rename or move", "Flag"]) {
      const item = screen.getByRole("menuitem", { name: new RegExp(`^${name}`) });
      expect(item).toBeDisabled();
      expect(item).toHaveTextContent("Needs a connection");
    }
    await userEvent.keyboard("{Escape}");

    const bar = screen.getByRole("group", { name: "This note" });
    expect(within(bar).getByRole("button", { name: "Move to trash" })).toBeEnabled();
    expect(within(bar).getByRole("button", { name: "Rename or move" })).toBeDisabled();
    expect(within(bar).getByRole("button", { name: "Rename or move" })).toHaveAttribute("title", "Needs a connection");

    await userEvent.click(screen.getByRole("button", { name: "Note actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Move to trash" }));
    await waitFor(() => expect(vaults.Work!.waiting()).toBe(1));
    expect(vaults.Work!.entry("projects/plan.md")?.local).toBeUndefined();
    expect(api.fetch.mock.calls.some(([r]) => (r as Request).method === "DELETE")).toBe(false);
  });

  it("gives a read-only member no change actions, and Write stays off", async () => {
    await reloadedOffline((vaults) => vaults.Team!);
    editorApi([ok], undefined, unreadList);
    renderApp(planUrl);
    expect(await screen.findByRole("button", { name: "Write" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: /write the roadmap/ })).toBeDisabled();
    expect(within(screen.getByRole("group", { name: "This note" })).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Zen mode"]);
    await userEvent.click(screen.getByRole("button", { name: "Note actions" }));
    expect(screen.queryByRole("menuitem", { name: /^Move to trash/ })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /^Rename or move/ })).toBeNull();
  });

  /** The plan note's row menu in the file tree. */
  async function rowMenu() {
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    await userEvent.click(await screen.findByRole("button", { name: "Actions for plan" }));
  }

  it("offers Move to trash in the tree's row menu too, Rename or move dimmed with Needs a connection", async () => {
    await reloadedOffline();
    editorApi([ok], undefined, unreadList);
    renderApp(planUrl);
    await screen.findByRole("button", { name: "Write" });
    await rowMenu();
    expect(screen.getByRole("menuitem", { name: "Move to trash" })).toBeEnabled();
    const rename = screen.getByRole("menuitem", { name: /^Rename or move/ });
    expect(rename).toBeDisabled();
    expect(rename).toHaveTextContent("Needs a connection");
  });

  it("gives a read-only member no change actions in the tree's row menu", async () => {
    await reloadedOffline((vaults) => vaults.Team!);
    editorApi([ok], undefined, unreadList);
    renderApp(planUrl);
    await screen.findByRole("button", { name: "Write" });
    await rowMenu();
    expect(screen.getByRole("menuitem", { name: "Copy file path" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /^Move to trash/ })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /^Rename or move/ })).toBeNull();
  });

  it("opens Add property… where the copy may write", async () => {
    await reloadedOffline();
    editorApi([ok], undefined, unreadList);
    renderApp(planUrl);
    await screen.findByRole("button", { name: "Write" });
    await userEvent.click(screen.getByRole("button", { name: "Note actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Add property…" }));
    expect(await screen.findByRole("dialog", { name: "Add property" })).toBeInTheDocument();
  });

  it("gives no change actions in a vault the list was read without", async () => {
    // Removed, or a discreet vault hidden: what the copy knows of it gives nothing the list doesn't.
    await reloadedOffline();
    editorApi([ok], undefined, { "GET /api/vaults": () => json(200, [{ name: "Home", notes: 1 }]) });
    renderApp(planUrl);
    await screen.findByRole("button", { name: "Write" });
    expect(within(screen.getByRole("group", { name: "This note" })).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Zen mode"]);
    await userEvent.click(screen.getByRole("button", { name: "Note actions" }));
    expect(screen.queryByRole("menuitem", { name: /^Move to trash/ })).toBeNull();
  });
});

describe("Offline in a vault kept here, without a reload", () => {
  afterEach(() => {
    setOfflineWrites(null);
    useOfflineMode.setState({ offline: false });
  });

  it("dims the bar's Rename or move with Needs a connection, and Delete note stays", async () => {
    editorApi();
    renderApp(planUrl);
    await screen.findByRole("button", { name: "Write" });
    const { vaults } = await offlineCopy();
    act(() => {
      setOfflineWrites({ vaultFor: (path) => ({ mirror: vaults.Work!, inVault: path.split("/").slice(2).join("/") }), written() {} });
      useOfflineMode.setState({ offline: true });
    });
    const bar = screen.getByRole("group", { name: "This note" });
    expect(within(bar).getByRole("button", { name: "Rename or move" })).toBeDisabled();
    expect(within(bar).getByRole("button", { name: "Rename or move" })).toHaveAttribute("title", "Needs a connection");
    expect(within(bar).getByRole("button", { name: "Move to trash" })).toBeEnabled();
    expect(within(bar).getByRole("button", { name: "Move to trash" })).toHaveAttribute("title", "Move to trash");
  });
});

describe("Find and replace in the note", () => {
  it("Ctrl+F opens the bar with the selection as the find text, and Esc takes the focus back to the text", async () => {
    editorApi();
    const { u } = await openInWrite();
    editorBox().setSelectionRange(2, 6);
    expect(fireEvent.keyDown(editorBox().el, { key: "f", code: "KeyF", ctrlKey: true })).toBe(false);
    const field = await screen.findByRole("searchbox", { name: "Find" });
    expect(field).toHaveValue("Plan");
    expect(field).toHaveFocus();
    expect(screen.getByRole("search", { name: "Find in note" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Replace with" })).toBeNull();
    await u.keyboard("{Escape}");
    expect(screen.queryByRole("search", { name: "Find in note" })).toBeNull();
    expect(editorBox().el).toHaveFocus();
    expect([editorBox().selectionStart, editorBox().selectionEnd]).toEqual([2, 6]);
  });

  it("Ctrl+H opens it with the replace row", async () => {
    editorApi();
    await openInWrite();
    expect(fireEvent.keyDown(editorBox().el, { key: "h", code: "KeyH", ctrlKey: true })).toBe(false);
    expect(await screen.findByRole("textbox", { name: "Replace with" })).toBeInTheDocument();
  });

  it("Ctrl+H in Read mode switches to Write with the replace row open", async () => {
    editorApi();
    renderApp(planUrl);
    await screen.findByRole("heading", { name: "Plan", level: 1 });
    expect(fireEvent.keyDown(document.body, { key: "h", code: "KeyH", ctrlKey: true })).toBe(false);
    await screen.findByRole("textbox", { name: "Markdown source" });
    expect(await screen.findByRole("textbox", { name: "Replace with" })).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Find" })).toHaveFocus();
  });
});

describe("Pasting a table", () => {
  const sheet = "Item\tPrice\r\nTea\t3.5\r\n";
  const table = "| Item | Price |\n| --- | --- |\n| Tea | 3.5 |";
  const clipboard = (data: Record<string, string>) => ({ clipboardData: { getData: (type: string) => data[type] ?? "" } });
  const caretAtEnd = () => editorBox().setSelectionRange(source.length, source.length);

  it("makes rows from a spreadsheet a table at once, and the hint pastes them as text instead", async () => {
    editorApi();
    await openInWrite();
    caretAtEnd();
    expect(fireEvent.paste(editorBox().el, clipboard({ "text/plain": sheet, "text/html": "<table><tr><td>Item</td></tr></table>" }))).toBe(false);
    expect(editorBox().value).toBe(`${source}\n\n${table}`);
    fireEvent.click(within(screen.getByRole("status", { name: "Paste" })).getByRole("button", { name: "paste as text" }));
    expect(editorBox().value).toBe(`${source}Item\tPrice\nTea\t3.5\n`);
    expect(screen.queryByRole("button", { name: "paste as text" })).not.toBeInTheDocument();
  });

  it("pastes CSV text as text, and the hint makes it a table", async () => {
    editorApi();
    await openInWrite();
    caretAtEnd();
    const csv = "Item;Price\nTea;3,5";
    // CodeMirror writes the text itself.
    fireEvent.paste(editorBox().el, clipboard({ "text/plain": csv }));
    expect(editorBox().value).toBe(source + csv);
    fireEvent.click(screen.getByRole("button", { name: "make it a table" }));
    expect(editorBox().value).toBe(`${source}\n\n| Item | Price |\n| --- | --- |\n| Tea | 3,5 |`);
  });

  it("leaves text that isn't a table, and a paste with Ctrl+Shift+V, as it is, without a hint", async () => {
    editorApi();
    await openInWrite();
    caretAtEnd();
    const letter = "Dear Ann, thanks.\nSee you, soon, I hope.";
    fireEvent.paste(editorBox().el, clipboard({ "text/plain": letter }));
    fireEvent.keyDown(editorBox().el, { key: "V", ctrlKey: true, shiftKey: true });
    fireEvent.paste(editorBox().el, clipboard({ "text/plain": sheet, "text/html": "<table></table>" }));
    // As it is: CodeMirror writes the plain text.
    expect(editorBox().value).toBe(source + letter + sheet.replaceAll("\r\n", "\n"));
    expect(within(screen.getByRole("status", { name: "Paste" })).queryByRole("button")).not.toBeInTheDocument();
  });

  it("makes selected text a link when a URL is pasted onto it, one step of Undo, and Ctrl+Shift+V pastes the URL as it is", async () => {
    editorApi();
    const { u } = await openInWrite();
    const at = source.indexOf("the roadmap");
    editorBox().setSelectionRange(at, at + "the roadmap".length);
    fireEvent.paste(editorBox().el, clipboard({ "text/plain": "https://example.org/roadmap" }));
    expect(editorBox().value).toBe(source.replace("the roadmap", "[the roadmap](https://example.org/roadmap)"));
    expect(editorBox().selectionStart).toBe(editorBox().value.length);
    await u.keyboard("{Control>}z{/Control}");
    expect(editorBox().value).toBe(source);

    editorBox().setSelectionRange(at, at + "the roadmap".length);
    fireEvent.keyDown(editorBox().el, { key: "V", ctrlKey: true, shiftKey: true });
    fireEvent.paste(editorBox().el, clipboard({ "text/plain": "https://example.org/roadmap" }));
    expect(editorBox().value).toBe(source.replace("the roadmap", "https://example.org/roadmap"));
  });

  it("drops the hint at the next key", async () => {
    editorApi();
    const { u } = await openInWrite();
    caretAtEnd();
    fireEvent.paste(editorBox().el, clipboard({ "text/plain": sheet, "text/html": "<table></table>" }));
    await u.keyboard("x");
    expect(screen.queryByRole("button", { name: "paste as text" })).not.toBeInTheDocument();
  });
});

describe("Dictation", () => {
  const voiceApi = (voice: unknown = voiceReady) =>
    editorApi([ok], undefined, {
      "GET /api/voice": () => (voice ? json(200, voice) : json(404, { error: "This server doesn't offer voice." })),
      "POST /api/voice/token": () => json(200, { token: "t1", seconds: 120 }),
    });

  it("offers no microphone where voice isn't offered", async () => {
    voiceApi(null);
    await openInWrite();
    expect(screen.queryByRole("button", { name: "Dictate" })).toBeNull();
  });

  it("shows no microphone where only reading is offered", async () => {
    voiceApi({ ...voiceReady, dictate: false });
    await openInWrite();
    expect(screen.queryByRole("button", { name: "Dictate" })).toBeNull();
  });

  it("shows what is said greyed above the text, and types each committed passage at the caret, spaced", async () => {
    voiceApi();
    const { track } = fakeMicrophone();
    const { u } = await openInWrite();
    const area = editorBox();
    area.setSelectionRange(6, 6);
    await u.click(await screen.findByRole("button", { name: "Dictate" }));
    await waitFor(() => expect(dictationSockets()).toHaveLength(1));
    const socket = dictationSockets()[0];
    expect(new URL(socket.url).searchParams.get("language_code")).toBe("en");
    expect(screen.getByText("Starting the microphone…")).toHaveAttribute("role", "status");
    socket.open();
    socket.frame({ message_type: "session_started" });
    expect(screen.getByText("Listening…")).toBeInTheDocument();
    expect(barButton("Dictate")).toHaveAttribute("aria-pressed", "true");
    socket.frame({ message_type: "partial_transcript", text: "and the" });
    expect(screen.getByText("and the")).toBeInTheDocument();
    expect(area.value).toBe(source);
    socket.frame({ message_type: "committed_transcript", text: "and the budget." });
    expect(area.value).toBe("# Plan and the budget.\n\n- [ ] write the roadmap");
    expect(area.selectionStart).toBe(22);
    expect(screen.queryByText("and the")).toBeNull();
    await u.click(barButton("Dictate")!);
    expect(socket.closed).toBe(true);
    expect(track.stop).toHaveBeenCalled();
    expect(screen.queryByText("Listening…")).toBeNull();
  });

  it("on stop, waits for what is still being said and types it before it ends", async () => {
    voiceApi();
    const { track } = fakeMicrophone();
    const { u } = await openInWrite();
    const area = editorBox();
    area.setSelectionRange(6, 6);
    await u.click(await screen.findByRole("button", { name: "Dictate" }));
    await waitFor(() => expect(dictationSockets()).toHaveLength(1));
    const socket = dictationSockets()[0];
    socket.open();
    socket.frame({ message_type: "session_started" });
    socket.frame({ message_type: "partial_transcript", text: "and the bud" });
    await u.click(barButton("Dictate")!);
    expect(track.stop).toHaveBeenCalled();
    expect(socket.closed).toBe(false);
    expect(screen.getByText("Finishing…")).toHaveAttribute("role", "status");
    expect(screen.getByText("and the bud")).toBeInTheDocument();
    socket.frame({ message_type: "committed_transcript", text: "and the budget." });
    expect(area.value).toBe("# Plan and the budget.\n\n- [ ] write the roadmap");
    expect(socket.closed).toBe(true);
    expect(screen.queryByText("Finishing…")).toBeNull();
    expect(barButton("Dictate")).toHaveAttribute("aria-pressed", "false");
  });

  it("offers the agent a cleanup once a dictation that wrote something ends, and none after one that wrote nothing", async () => {
    voiceApi();
    fakeMicrophone();
    const { u } = await openInWrite();
    await u.click(await screen.findByRole("button", { name: "Dictate" }));
    await waitFor(() => expect(dictationSockets()).toHaveLength(1));
    dictationSockets()[0].open();
    dictationSockets()[0].frame({ message_type: "session_started" });
    await u.click(barButton("Dictate")!);
    expect(screen.queryByText("Give this note to your agent to clean up?")).toBeNull();
    await u.click(barButton("Dictate")!);
    await waitFor(() => expect(dictationSockets()).toHaveLength(2));
    const socket = dictationSockets()[1];
    socket.open();
    socket.frame({ message_type: "session_started" });
    socket.frame({ message_type: "committed_transcript", text: "and the budget." });
    await u.click(barButton("Dictate")!);
    const offer = screen.getByText("Give this note to your agent to clean up?").parentElement!;
    await u.click(within(offer).getByRole("button", { name: "Hand to agent…" }));
    expect(useHandoffDialog.getState()).toMatchObject({ path: PLAN, suggestion: "Clean up this dictated transcript: punctuation, grammar, paragraphs and headings; keep my wording. Where something doesn't make sense, ask me rather than guess." });
    expect(screen.queryByText("Give this note to your agent to clean up?")).toBeNull();
    closeHandoff();
  });

  it("takes the note's language from its properties", async () => {
    editorApi([ok], () => json(200, noteView(PLAN, "---\nlang: de\n---\nText", "v1")), {
      "GET /api/voice": () => json(200, voiceReady),
      "POST /api/voice/token": () => json(200, { token: "t1", seconds: 120 }),
    });
    fakeMicrophone();
    const { u } = await openInWrite();
    await u.click(await screen.findByRole("button", { name: "Dictate" }));
    await waitFor(() => expect(dictationSockets()).toHaveLength(1));
    expect(new URL(dictationSockets()[0].url).searchParams.get("language_code")).toBe("de");
  });

  it("stops as Write mode ends", async () => {
    voiceApi();
    const { track } = fakeMicrophone();
    const { u } = await openInWrite();
    await u.click(await screen.findByRole("button", { name: "Dictate" }));
    await waitFor(() => expect(dictationSockets()).toHaveLength(1));
    await u.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Markdown source" })).toBeNull());
    expect(dictationSockets()[0].closed).toBe(true);
    expect(track.stop).toHaveBeenCalled();
  });

  it("says why it stopped, until closed", async () => {
    voiceApi();
    const { getUserMedia } = fakeMicrophone();
    getUserMedia.mockRejectedValueOnce(new DOMException("denied", "NotAllowedError"));
    const { u } = await openInWrite();
    await u.click(await screen.findByRole("button", { name: "Dictate" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The browser may not use the microphone.");
    expect(barButton("Dictate")).toHaveAttribute("aria-pressed", "false");
    await u.click(within(alert).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
