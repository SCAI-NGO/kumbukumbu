// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient } from "@tanstack/react-query";
import { undo } from "@codemirror/commands";
import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { dismissToast } from "../components/Toast";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { aiInfo, aiVault } from "../test/ai";
import { fakeApi, json, renderApp, user } from "../test/app";
import { closeRun, useAiRun } from "./run";

afterEach(() => {
  closeRun();
  dismissToast();
  useAiRun.setState({ picking: null, prompting: null, studio: null });
  cleanup();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const content = "---\ntags: [work]\n---\n# inbox\n\nwe met teh team.\n\nAfter.\n";

const stream = (...frames: object[]) => new Response(frames.map((f) => JSON.stringify(f) + "\n").join(""), { status: 200, headers: { "Content-Type": "application/x-ndjson" } });
const start = { t: "start", level: "quick", model: "Claude Haiku 5.5", upstream: "Anthropic", effort: "low", mode: "replace" };
const fixed = () => stream(start, { t: "text", d: "We met the team." }, { t: "done", stop: "end_turn", in: 1, out: 1 });

/** The server: one note, each write its next version; a write on another version is a 409. */
function server({ text = content, failing = false, saving }: { text?: string; failing?: boolean; saving?: Promise<void> } = {}) {
  const note = { content: text, n: 1 };
  const runs: { version: string; selection?: { from: number; to: number } }[] = [];
  const puts: { content: string; version?: string }[] = [];
  const view = () => ({ path: "/Work/inbox.md", content: note.content, version: `v${note.n}`, lastWriter: "ada", lastWriteAt: "2026-12-08T09:00:00Z", current: true, readOnlyMine: false, readOnlyOwner: false, notForAiMine: false, notForAiOwner: false });
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ id: "v1", name: "Work", notes: 1, embeddings: "internal", pending: false, canWrite: true, level: "owner", readOnlyMine: false, readOnlyOwner: false, notForAi: false }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [{ name: "inbox.md", path: "/Work/inbox.md", size: 10 }] } }),
    "GET /api/account/favourites": () => json(200, { favourites: [] }),
    "GET /api/notes/Work/inbox.md": () => json(200, view()),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/member-notices": () => json(200, []),
    "GET /api/ai": () => json(200, { ...aiInfo, targets: ["Deutsch"] }),
    "GET /api/ai/vaults/Work": () => json(200, aiVault),
    "GET /api/ai/prompts": () => json(200, []),
    "POST /api/ai/run": async (r) => {
      runs.push(await r.json());
      return fixed();
    },
    "PUT /api/notes/*": async (r) => {
      const sent = (await r.json()) as { content: string; version?: string };
      await saving;
      if (failing) return json(500, { error: "No." });
      if (sent.version !== `v${note.n}`) return json(409, { error: "Changed.", current: view() });
      puts.push(sent);
      note.content = sent.content;
      note.n++;
      return json(200, view());
    },
    "GET /api/account/embeddings-key": () => json(200, { offered: false, keySaved: false, last4: null, refusedAt: null }),
    "GET /api/voice": () => json(404, { error: "No voice." }),
    "GET /api/account/preferences": () => json(200, {}),
  });
  return { runs, puts, note };
}

const editor = () => EditorView.findFromDOM(screen.getByRole("textbox", { name: "Markdown source", hidden: true }))!;
const written = () => editor().state.doc.toString();

async function write(queryClient?: QueryClient) {
  renderApp("/notes/Work/inbox.md", queryClient);
  await userEvent.click(await screen.findByRole("button", { name: "Write" }));
  await screen.findByRole("textbox", { name: "Markdown source" });
}

/** Selects `text` in the editor, as a drag over it does; its range. */
async function select(text: string) {
  const from = written().indexOf(text);
  const range = { from, to: from + text.length };
  await act(async () => editor().dispatch({ selection: EditorSelection.single(range.from, range.to) }));
  return range;
}
const type = (at: number, insert: string) => act(async () => editor().dispatch({ changes: { from: at, insert }, userEvent: "input.type" }));

async function openBee() {
  await userEvent.click(await screen.findByRole("button", { name: "AI" }));
  return within(await screen.findByRole("menu", { name: "AI" }));
}
const result = async () => within(await screen.findByRole("region", { name: "AI result" }));

describe("AI actions on a selection (deepened AI actions spec §1)", () => {
  it("runs on the range alone, and Accept puts the result in its place in the open editor", async () => {
    const { runs, puts } = server();
    await write();
    const range = await select("we met teh team.");
    const menu = await openBee();
    expect(menu.getByText("On the selection")).toBeInTheDocument();
    await userEvent.click(menu.getByRole("menuitem", { name: /^Proofread/ }));
    const view = await result();
    expect(await view.findByRole("status")).toHaveTextContent("on the selection");
    expect(runs).toEqual([expect.objectContaining({ version: "v1", selection: range })]);
    await userEvent.click(view.getByRole("button", { name: "Changes" }));
    expect(view.getByText("teh", { selector: "del" })).toBeInTheDocument();
    expect(view.queryByText(/After/)).not.toBeInTheDocument();

    await userEvent.click(view.getByRole("button", { name: "Accept (replace selection)" }));

    const next = content.replace("we met teh team.", "We met the team.");
    await waitFor(() => expect(puts).toEqual([{ content: next, version: "v1" }]));
    expect(written()).toBe(next);
    expect(screen.queryByRole("region", { name: "AI result" })).not.toBeInTheDocument();
    // The editor goes on from the version Accept wrote: no conflict with one's own result.
    await type(written().length, "More.");
    await waitFor(() => expect(puts[1]).toEqual({ content: `${next}More.`, version: "v2" }), { timeout: 3000 });
  });

  it("saves what isn't saved first, so the range means the same text on the server", async () => {
    const { runs, puts } = server();
    await write();
    await type(content.indexOf("we met"), "Yesterday ");
    const range = await select("we met teh team.");
    await userEvent.click((await openBee()).getByRole("menuitem", { name: /^Proofread/ }));
    await result();
    expect(puts).toHaveLength(1);
    expect(runs).toEqual([expect.objectContaining({ version: "v2", selection: range })]);
  });

  it("runs nothing where the text can't be saved, and says so", async () => {
    const { runs } = server({ failing: true });
    await write();
    await type(content.indexOf("we met"), "Yesterday ");
    await select("we met teh team.");
    await userEvent.click((await openBee()).getByRole("menuitem", { name: /^Proofread/ }));
    expect(await screen.findByText("Your text isn’t saved yet, so the AI action didn’t start.")).toBeInTheDocument();
    expect(runs).toEqual([]);
  });

  it("runs nothing on a selection in a note whose line ends the editor shows differently", async () => {
    const { runs } = server({ text: content.replaceAll("\n", "\r\n") });
    await write();
    await select("we met teh team.");
    await userEvent.click((await openBee()).getByRole("menuitem", { name: /^Proofread/ }));
    expect(await screen.findByText(/^The saved note isn’t the same as the text in the editor/)).toBeInTheDocument();
    expect(runs).toEqual([]);
  });

  it("offers no selection in the properties: the action runs on the note", async () => {
    const { runs } = server();
    await write();
    await select("[work]\n---\n# inbox");
    const menu = await openBee();
    expect(menu.getByText("Quick actions")).toBeInTheDocument();
    await userEvent.click(menu.getByRole("menuitem", { name: /^Proofread/ }));
    await result();
    expect(runs).toHaveLength(1);
    expect(runs[0]).not.toHaveProperty("selection");
  });

  it("puts nothing over a text changed since, and runs again only while the note is as it was", async () => {
    const { puts } = server();
    await write();
    await select("we met teh team.");
    await userEvent.click((await openBee()).getByRole("menuitem", { name: /^Proofread/ }));
    const view = await result();
    await view.findByText(/^Done in/);
    expect(view.getByRole("button", { name: "Balanced" })).toBeEnabled();
    await type(content.indexOf("we met"), "Yesterday ");
    await userEvent.click(view.getByRole("button", { name: "Accept (replace selection)" }));
    expect(await view.findByRole("alert")).toHaveTextContent("The note changed meanwhile. Select the text again and start over.");
    expect(written()).toContain("Yesterday we met teh team.");
    await waitFor(() => expect(view.getByRole("button", { name: "Balanced" })).toBeDisabled(), { timeout: 3000 });
    expect(puts.every((p) => p.content.includes("teh"))).toBe(true);
  });

  it("leaves a newer version written elsewhere alone: the editor asks", async () => {
    const { note, puts } = server();
    await write();
    await select("we met teh team.");
    await userEvent.click((await openBee()).getByRole("menuitem", { name: /^Proofread/ }));
    const view = await result();
    await view.findByText(/^Done in/);
    note.content = "Somebody else's.\n";
    note.n = 7;
    await userEvent.click(view.getByRole("button", { name: "Accept (replace selection)" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "keep mine" })).toBeInTheDocument());
    expect(note.content).toBe("Somebody else's.\n");
    expect(puts).toEqual([]);
  });

  it("keeps the range for another language, and says it in the sheet", async () => {
    const { runs } = server();
    await write();
    const range = await select("we met teh team.");
    await userEvent.click((await openBee()).getByRole("menuitem", { name: /^Translate…/ }));
    const sheet = within(await screen.findByRole("dialog", { name: "Translate" }));
    expect(sheet.getByText("Runs on the selected text only; the result replaces just that.")).toBeInTheDocument();
    await userEvent.click(sheet.getByRole("button", { name: "Translate" }));
    const view = await result();
    await view.findByText(/^Done in/);
    expect(view.getByRole("button", { name: "Accept (replace selection)" })).toBeInTheDocument();
    await act(async () => editor().dispatch({ selection: EditorSelection.cursor(0) }));
    await userEvent.click(view.getByRole("button", { name: "Other language…" }));
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Translate" })).getByRole("button", { name: "Translate" }));
    await waitFor(() => expect(runs).toHaveLength(2));
    expect(runs[1]).toMatchObject({ version: "v1", selection: range });
  });
});

describe("what a run is on is settled by the press", () => {
  const gate = () => {
    let open!: () => void;
    return { saving: new Promise<void>((resolve) => (open = resolve)), open: () => act(async () => open()) };
  };

  it("stays the text selected then, though the caret went elsewhere while it was saved", async () => {
    const { saving, open } = gate();
    const { runs } = server({ saving });
    await write();
    await type(content.indexOf("we met"), "Yesterday ");
    const range = await select("we met teh team.");
    const menu = await openBee();
    await userEvent.click(menu.getByRole("menuitem", { name: /^Proofread/ }));
    await act(async () => editor().dispatch({ selection: EditorSelection.cursor(written().length) }));
    await open();
    await result();
    expect(runs).toEqual([expect.objectContaining({ selection: range })]);
  });

  it("stays the text pressed on, though the same words were selected elsewhere while it was saved", async () => {
    const { saving, open } = gate();
    const { runs } = server({ text: "TODO\n\nTODO\n", saving });
    await write();
    await type(written().length, "Yesterday");
    const range = await select("TODO");
    await userEvent.click((await openBee()).getByRole("menuitem", { name: /^Proofread/ }));
    await act(async () => editor().dispatch({ selection: EditorSelection.single(6, 10) }));
    await open();
    await result();
    expect(runs).toEqual([expect.objectContaining({ selection: range })]);
  });

  it("stays the whole note, though text was selected while it was saved, and a second press starts nothing", async () => {
    const { saving, open } = gate();
    const { runs } = server({ saving });
    await write();
    await type(content.indexOf("we met"), "Yesterday ");
    await userEvent.click((await openBee()).getByRole("menuitem", { name: /^Proofread/ }));
    await userEvent.click((await openBee()).getByRole("menuitem", { name: /^Fair copy/ }));
    await select("we met teh team.");
    await open();
    await result();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ action: "proofread" });
    expect(runs[0]).not.toHaveProperty("selection");
  });

  it("runs nothing where the selected text went while it was saved", async () => {
    const { saving, open } = gate();
    const { runs } = server({ saving });
    await write();
    await type(content.indexOf("we met"), "Yesterday ");
    await select("we met teh team.");
    await userEvent.click((await openBee()).getByRole("menuitem", { name: /^Proofread/ }));
    await act(async () => editor().dispatch({ changes: { from: written().indexOf("teh"), to: written().indexOf("teh") + 3, insert: "the" }, userEvent: "input.type" }));
    await open();
    expect(await screen.findByText("The note changed meanwhile. Select the text again and start over.", {}, { timeout: 3000 })).toBeInTheDocument();
    expect(runs).toEqual([]);
  });

  it("is the whole note again on Run again, whatever is selected by then", async () => {
    const { runs } = server();
    await write();
    await userEvent.click((await openBee()).getByRole("menuitem", { name: /^Proofread/ }));
    const view = await result();
    await view.findByText(/^Done in/);
    await select("we met teh team.");
    await userEvent.click(view.getByRole("button", { name: "Balanced" }));
    await waitFor(() => expect(runs).toHaveLength(2));
    expect(runs[1]).not.toHaveProperty("selection");
  });
});

describe("a run on the whole note in Edit mode", () => {
  it("runs nothing while the editor hasn't taken a newer version: its result could not go in", async () => {
    const { runs } = server();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    await write(queryClient);
    await act(async () => void queryClient.setQueryData(["note", "/Work/inbox.md"], (note: object) => ({ ...note, content: "Somebody else's.\n", version: "v2" })));
    await userEvent.click((await openBee()).getByRole("menuitem", { name: /^Proofread/ }));
    expect(await screen.findByText(/^A newer version of this note was saved elsewhere/)).toBeInTheDocument();
    expect(runs).toEqual([]);
  });

  it("is accepted through the open editor, one step of its undo", async () => {
    const { puts } = server();
    await write();
    await userEvent.click((await openBee()).getByRole("menuitem", { name: /^Proofread/ }));
    const view = await result();
    await userEvent.click(await view.findByRole("button", { name: "Accept (replace note)" }));
    const next = "---\ntags: [work]\n---\nWe met the team.\n";
    await waitFor(() => expect(puts).toEqual([{ content: next, version: "v1" }]));
    expect(written()).toBe(next);
    await act(async () => void undo(editor()));
    expect(written()).toBe(content);
  });
});
