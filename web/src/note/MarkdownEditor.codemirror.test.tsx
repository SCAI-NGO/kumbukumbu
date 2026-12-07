// SPDX-License-Identifier: AGPL-3.0-or-later
// Write mode on CodeMirror (ADR 0118): CodeMirror's own part, its undo, list continuation, find marks and keys, beside
// MarkdownEditor.test.tsx, which tests Write mode's behaviour.
import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";
import { dictationSockets, fakeMicrophone, voiceReady } from "../test/microphone";

vi.mock("mathlive", () => import("./blocks/mathliveFake"));

const desktop = () => vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {} }));

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const PLAN = "/Work/projects/plan.md";
const source = "# Plan\n\n- [ ] write the roadmap";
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
function editorApi(text = source) {
  const puts: Put[] = [];
  let current = noteView(PLAN, text, "v1");
  fakeApi({
    "GET /api/voice": () => json(200, voiceReady),
    "POST /api/voice/token": () => json(200, { token: "t1", seconds: 120 }),
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 2 }]),
    "GET /api/vaults/Work/tree": () => json(200, tree),
    [`GET /api/notes${PLAN}`]: () => json(200, current),
    [`PUT /api/notes${PLAN}`]: async (r) => {
      const body = (await r.json()) as Put;
      puts.push(body);
      current = noteView(PLAN, body.content, `v${Number(body.version.slice(1)) + 1}`);
      return json(200, current);
    },
    "GET /api/notes/*": (r) => json(200, noteView(decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length)), "Roadmap text.", "r1")),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
  });
  return puts;
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const box = () => screen.getByRole("textbox", { name: "Markdown source" });
const view = () => EditorView.findFromDOM(box())!;
const text = () => view().state.doc.toString();
const selection = () => [view().state.selection.main.from, view().state.selection.main.to];

/** Typing at the caret, as CodeMirror reads it from the keyboard. */
const type = (typed: string) =>
  act(() => {
    const v = view();
    const { from, to } = v.state.selection.main;
    v.dispatch({ changes: { from, to, insert: typed }, selection: EditorSelection.cursor(from + typed.length), userEvent: "input.type" });
  });
const caretAt = (at: number) => act(() => view().dispatch({ selection: EditorSelection.cursor(at) }));

async function openInWrite(text = source) {
  const puts = editorApi(text);
  const u = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderApp(`/notes${PLAN}`);
  await u.click(await screen.findByRole("button", { name: "Write" }));
  await screen.findByRole("textbox", { name: "Markdown source" });
  return { u, puts };
}

describe("Write mode on CodeMirror", () => {
  it("is the editor: the source, focused, in the write size, with the id the app finds it by", async () => {
    await openInWrite();
    expect(box()).toHaveAttribute("contenteditable", "true");
    expect(box().id).toBe("markdown-source");
    expect(text()).toBe(source);
    expect(box()).toHaveFocus();
    expect(box().closest(".cm-editor")!.parentElement!.className).toMatch(/\btext-\(length:--write-size\)/);
  });

  it("saves what is typed 800 ms after the last keystroke", async () => {
    const { puts } = await openInWrite();
    caretAt(source.length);
    await type(" now");
    expect(puts).toHaveLength(0);
    await wait(800);
    await waitFor(() => expect(puts).toEqual([{ content: `${source} now`, version: "v1" }]));
  });

  it("a toolbar's format goes into the undo, one step back", async () => {
    desktop();
    const { u } = await openInWrite();
    act(() => view().dispatch({ selection: EditorSelection.range(2, 6) }));
    await u.click(screen.getByRole("button", { name: /^Bold/ }));
    expect(text()).toBe("# **Plan**\n\n- [ ] write the roadmap");
    await u.click(screen.getByRole("button", { name: /^Undo/ }));
    expect(text()).toBe(source);
  });

  it("Ctrl+B is the toolbar's, not CodeMirror's", async () => {
    desktop();
    await openInWrite();
    act(() => view().dispatch({ selection: EditorSelection.range(2, 6) }));
    fireEvent.keyDown(box(), { key: "b", code: "KeyB", ctrlKey: true });
    expect(text()).toBe("# **Plan**\n\n- [ ] write the roadmap");
  });

  it("Alt+↑ and Alt+↓ move a list item with its children, one step of Undo each", async () => {
    const list = "- a\n  - a1\n- b";
    await openInWrite(list);
    caretAt(1);
    fireEvent.keyDown(box(), { key: "ArrowDown", code: "ArrowDown", altKey: true });
    expect(text()).toBe("- b\n- a\n  - a1");
    expect(selection()).toEqual([5, 5]);
    fireEvent.keyDown(box(), { key: "z", code: "KeyZ", ctrlKey: true });
    expect(text()).toBe(list);
    fireEvent.keyDown(box(), { key: "ArrowUp", code: "ArrowUp", altKey: true });
    expect(text()).toBe(list);
  });

  it("continues a list on Enter", async () => {
    await openInWrite();
    caretAt(source.length);
    fireEvent.keyDown(box(), { key: "Enter", code: "Enter" });
    expect(text()).toBe(`${source}\n- [ ] `);
  });

  it("Enter on an empty item ends the list, also on the second item, and leaves no blank line", async () => {
    await openInWrite("- a");
    caretAt(3);
    fireEvent.keyDown(box(), { key: "Enter", code: "Enter" });
    expect(text()).toBe("- a\n- ");
    fireEvent.keyDown(box(), { key: "Enter", code: "Enter" });
    expect(text()).toBe("- a\n");
  });

  it("Enter on an empty nested item moves it out a level, without trailing spaces", async () => {
    await openInWrite("- a\n  - b");
    caretAt(9);
    fireEvent.keyDown(box(), { key: "Enter", code: "Enter" });
    expect(text()).toBe("- a\n  - b\n  - ");
    fireEvent.keyDown(box(), { key: "Enter", code: "Enter" });
    expect(text()).toBe("- a\n  - b\n- ");
  });

  it("Ctrl+Shift+Z redoes on every platform, as the toolbar's Redo says", async () => {
    desktop();
    await openInWrite();
    act(() => view().dispatch({ selection: EditorSelection.range(2, 6) }));
    fireEvent.keyDown(box(), { key: "b", code: "KeyB", ctrlKey: true });
    fireEvent.keyDown(box(), { key: "z", code: "KeyZ", ctrlKey: true });
    expect(text()).toBe(source);
    fireEvent.keyDown(box(), { key: "Z", code: "KeyZ", keyCode: 90, ctrlKey: true, shiftKey: true });
    expect(text()).toBe("# **Plan**\n\n- [ ] write the roadmap");
  });

  it("a completion is its own undo step, apart from what is typed right after it", async () => {
    await openInWrite();
    caretAt(source.length);
    await type(" [[ro");
    await screen.findByRole("listbox", { name: "Notes to link" });
    fireEvent.keyDown(box(), { key: "Enter", code: "Enter" });
    await type(" more");
    fireEvent.keyDown(box(), { key: "z", code: "KeyZ", ctrlKey: true });
    expect(text()).toBe(`${source} [[roadmap]]`);
  });

  it("[[ completes a link with Enter", async () => {
    await openInWrite();
    caretAt(source.length);
    await type(" [[ro");
    const listbox = await screen.findByRole("listbox", { name: "Notes to link" });
    expect(box()).toHaveAttribute("aria-controls", "link-completion");
    expect(within(listbox).getByRole("option", { selected: true })).toHaveTextContent("roadmap");
    fireEvent.keyDown(box(), { key: "Enter", code: "Enter" });
    expect(text()).toBe(`${source} [[roadmap]]`);
    expect(selection()).toEqual([text().length, text().length]);
  });

  it("leaves the Enter that confirms an IME's composition to the IME, not to the list", async () => {
    await openInWrite();
    caretAt(source.length);
    await type(" [[ro");
    await screen.findByRole("listbox", { name: "Notes to link" });
    // CodeMirror itself leaves keys alone while it sees a composition, which jsdom can't make; the list must not pick.
    fireEvent.keyDown(box(), { key: "Enter", isComposing: true });
    expect(text()).not.toContain("[[roadmap]]");
  });

  it("Alt+Enter opens the table at the caret, and Done writes it back", async () => {
    const withTable = "# Plan\n\n| a | b |\n|---|---|\n| 1 | 2 |\n";
    const { u } = await openInWrite(withTable);
    caretAt(withTable.indexOf("| 1"));
    fireEvent.keyDown(box(), { key: "Enter", code: "Enter", altKey: true });
    const cell = await screen.findByRole("textbox", { name: "B2" });
    await u.type(cell, "x");
    await u.click(within(screen.getByRole("dialog", { name: "Table" })).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(text()).toBe(withTable.replace("| 1 | 2 |", "| 1 | 2x |")));
  });

  it("the find bar marks the matches in the editor and selects the current one", async () => {
    const { u } = await openInWrite("one two one");
    fireEvent.keyDown(box(), { key: "f", code: "KeyF", ctrlKey: true });
    const find = await screen.findByRole("searchbox", { name: /Find/ }).catch(() => screen.getByRole("textbox", { name: /Find/ }));
    await u.type(find, "one");
    await waitFor(() => expect(document.querySelectorAll(".cm-find-match")).toHaveLength(2));
    expect(document.querySelectorAll(".cm-find-current")).toHaveLength(1);
    expect(selection()).toEqual([0, 3]);
    await u.keyboard("{Escape}");
    await waitFor(() => expect(document.querySelectorAll(".cm-find-match")).toHaveLength(0));
  });

  it("pastes a spreadsheet's cells as a table, which the hint turns back into the text", async () => {
    const { u } = await openInWrite("Before\n");
    caretAt(7);
    const data = { "text/plain": "a\tb\n1\t2", "text/html": "<table><tr><td>a</td></tr></table>" } as Record<string, string>;
    fireEvent.paste(box(), { clipboardData: { getData: (type: string) => data[type] ?? "" } });
    expect(text()).toContain("| a | b |");
    await u.click(screen.getByRole("button", { name: "paste as text" }));
    expect(text()).toBe("Before\na\tb\n1\t2");
  });

  it("Done saves what is pending and shows Read mode", async () => {
    const { u, puts } = await openInWrite();
    caretAt(source.length);
    await type("!");
    await u.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(puts).toEqual([{ content: `${source}!`, version: "v1" }]));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Markdown source" })).toBeNull());
  });

  it("checks spelling once it is switched on, for this note on this device, and sets the languages the chip detected", async () => {
    desktop();
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["en-GB", "de-AT"]);
    const prose = "The keeper winds the clockwork in the tower, and it is late.\n\nDer Wärter zieht die Uhr im Turm auf, und das ist gut so.";
    const { u } = await openInWrite(prose);
    expect(box()).toHaveAttribute("spellcheck", "false");
    await u.click(screen.getByRole("button", { name: "Spell check" }));
    expect(box()).toHaveAttribute("spellcheck", "true");
    expect([...box().querySelectorAll(".cm-line")].map((l) => l.getAttribute("lang"))).toEqual(["en", null, "de"]);
    expect(localStorage.getItem(`kumbu.query.spelling:${PLAN}`)).toBe("true");

    await u.click(screen.getByRole("button", { name: "Detected: English, Deutsch" }));
    await u.click(screen.getByRole("menuitemcheckbox", { name: "français" }));
    expect(text()).toBe(`---\nlang: [en, de, fr]\n---\n${prose}`);
    expect(screen.getByRole("button", { name: "Languages: English, Deutsch, français" })).toBeInTheDocument();
    fireEvent.keyDown(box(), { key: "z", code: "KeyZ", ctrlKey: true });
    expect(text()).toBe(prose);

    await u.click(screen.getByRole("button", { name: "Spell check" }));
    expect(box()).toHaveAttribute("spellcheck", "false");
    expect(localStorage.getItem(`kumbu.query.spelling:${PLAN}`)).toBeNull();
  });
});

describe("Dictation on CodeMirror", () => {
  it("types each committed passage at the caret, spaced, and undo takes back one passage at a time", async () => {
    desktop();
    fakeMicrophone();
    const { u } = await openInWrite();
    caretAt(6);
    fireEvent.keyDown(box(), { key: "D", code: "KeyD", ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(dictationSockets()).toHaveLength(1));
    const socket = dictationSockets()[0];
    socket.open();
    socket.frame({ message_type: "session_started" });
    expect(screen.getByRole("button", { name: /^Dictate/ })).toHaveAttribute("aria-pressed", "true");
    socket.frame({ message_type: "partial_transcript", text: "and the" });
    expect(text()).toBe(source);
    socket.frame({ message_type: "committed_transcript", text: "and the budget." });
    await wait(1000);
    socket.frame({ message_type: "committed_transcript", text: "Soon." });
    expect(text()).toBe("# Plan and the budget. Soon.\n\n- [ ] write the roadmap");
    expect(selection()).toEqual([28, 28]);
    await u.click(screen.getByRole("button", { name: /^Undo/ }));
    expect(text()).toBe("# Plan and the budget.\n\n- [ ] write the roadmap");
    fireEvent.keyDown(box(), { key: "D", code: "KeyD", ctrlKey: true, shiftKey: true });
    expect(socket.closed).toBe(true);
  });
});
