// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { aiInfo, aiVault } from "../test/ai";
import { fakeApi, json, renderApp, user } from "../test/app";
import type { AcceptanceView } from "./api";
import { closeRun, useAiRun } from "./run";

afterEach(() => {
  closeRun();
  useAiRun.setState({ accepting: null, picking: null, prompting: null, studio: null });
  cleanup();
  localStorage.clear();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const path = "/Team/Prompts/Loud.md";
const noteOf = (text: string) => `---\nkumbu-prompt: 1\nmode: show\nlevel: quick\n---\n${text}\n`;
const stream = (...frames: object[]) => new Response(frames.map((f) => JSON.stringify(f) + "\n").join(""), { status: 200, headers: { "Content-Type": "application/x-ndjson" } });
const vault = (name: string, extra: object = {}) => ({ id: name, name, notes: 1, embeddings: "internal", pending: false, canWrite: true, level: "owner", readOnlyMine: false, readOnlyOwner: false, notForAi: false, ...extra });

/** The server with one prompt others can change, by default in a vault shared with the caller; what a run, an accept and a write asked. */
function server({ holding = undefined as Promise<void> | undefined, text = "Write it loudly.", accepted = null as string | null, listed = undefined as "accepted" | undefined, shared = true, refusing = false } = {}) {
  const now = { text, accepted, version: "v1" };
  const at = shared ? path : "/Work/Prompts/Loud.md";
  const runs: { prompt: object; selection?: object }[] = [];
  const accepts: { path: string; text: string }[] = [];
  const puts: { path: string; content: string }[] = [];
  const state = () => (now.accepted === noteOf(now.text) ? "accepted" : now.accepted === null ? "new" : "changed");
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [vault("Work"), vault("Team", { owner: "bea", canWrite: false, level: "read" })]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Team/tree": () => json(200, { damaged: 0, root: { name: "Team", path: "/Team", folders: [], notes: [] } }),
    "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [{ name: "inbox.md", path: "/Work/inbox.md", size: 10 }] } }),
    "GET /api/account/favourites": () => json(200, { favourites: [] }),
    "GET /api/notes/*": (r) => {
      const asked = decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
      return json(200, { path: asked, content: asked === at ? noteOf(now.text) : "# inbox\n\nwe met.\n", version: asked === at ? now.version : "v1", lastWriter: "ada", lastWriteAt: "2026-12-08T09:00:00Z", current: true, readOnlyMine: false, readOnlyOwner: false, notForAiMine: false, notForAiOwner: false });
    },
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/member-notices": () => json(200, []),
    "GET /api/ai": () => json(200, { ...aiInfo, recentPrompts: [at] }),
    "GET /api/ai/vaults/Work": () => json(200, aiVault),
    "GET /api/ai/prompts": () => {
      const acceptance = listed ?? state();
      return json(200, [{ path: at, name: "Loud", text: acceptance === "accepted" ? now.text : "", mode: "show", level: "quick", version: now.version, problem: null, shared, acceptance, changedBy: "bea" }]);
    },
    "GET /api/ai/prompts/acceptance": () => json(200, { path: at, text: noteOf(now.text), before: state() === "changed" ? now.accepted : null, acceptance: state(), changedBy: "bea" } satisfies AcceptanceView),
    "POST /api/ai/prompts/accept": async (r) => {
      const sent = (await r.json()) as { path: string; text: string };
      accepts.push(sent);
      await holding;
      if (refusing) return json(403, { error: "This prompt is Not for AI." });
      if (sent.path === at && sent.text !== noteOf(now.text)) return json(409, { error: "The prompt changed meanwhile. Read it as it is now." });
      now.accepted = sent.text;
      return new Response(null, { status: 204 });
    },
    "POST /api/ai/run": async (r) => {
      runs.push(await r.json());
      if (state() !== "accepted") return json(409, { error: "Others can change this prompt.", code: "ai-prompt-unaccepted" });
      return stream({ t: "start", level: "quick", model: "Claude Haiku 5.5", upstream: "Anthropic", effort: "low", mode: "show", name: "Loud" }, { t: "text", d: "WE MET." }, { t: "done", stop: "end_turn", in: 1, out: 1 });
    },
    "PUT /api/ai/settings": () => new Response(null, { status: 204 }),
    "PUT /api/notes/*": async (r) => {
      const to = decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
      const { content } = (await r.json()) as { content: string };
      puts.push({ path: to, content });
      const version = `w${puts.length}`;
      if (to === at) Object.assign(now, { text: content.split("---\n")[2].trim(), version });
      return json(200, { path: to, content, version, lastWriter: "ada", lastWriteAt: "2026-12-12T09:00:00Z", current: true });
    },
    "GET /api/account/embeddings-key": () => json(200, { offered: false, keySaved: false, last4: null, refusedAt: null }),
    "GET /api/voice": () => json(404, { error: "No voice." }),
    "GET /api/account/preferences": () => json(200, {}),
  });
  return { runs, accepts, puts, now };
}

async function openBee() {
  renderApp("/notes/Work/inbox.md");
  await screen.findByRole("heading", { name: "inbox" });
  await userEvent.click(await screen.findByRole("button", { name: "AI" }));
  return within(await screen.findByRole("menu", { name: "AI" }));
}
async function openSheet() {
  await userEvent.click((await openBee()).getByRole("menuitem", { name: "Custom prompt…" }));
  const sheet = within(await screen.findByRole("dialog", { name: "Custom prompt" }));
  await sheet.findByRole("list", { name: "Saved prompts" });
  return sheet;
}
const acceptance = async () => within(await screen.findByRole("dialog", { name: "Accept this prompt?" }));
const result = async () => within(await screen.findByRole("region", { name: "AI result" }));

describe("a prompt others can change (deepened AI actions spec §2)", () => {
  it("stands in a group of its own in the bee, and runs only once its whole note was read and accepted", async () => {
    const { runs, accepts } = server();
    const menu = await openBee();
    expect(await menu.findByText("Shared prompts")).toBeInTheDocument();
    await userEvent.click(menu.getByRole("menuitem", { name: /^Loud/ }));
    const sheet = await acceptance();
    const text = await sheet.findByLabelText("The prompt’s text");
    expect(text.textContent).toBe(noteOf("Write it loudly."));
    expect(sheet.getByText("/Team/Prompts/Loud.md · Last changed by bea")).toBeInTheDocument();
    expect(runs).toEqual([]);

    await userEvent.click(sheet.getByRole("button", { name: "Accept" }));

    expect(await (await result()).findByText("WE MET.")).toBeInTheDocument();
    expect(accepts).toEqual([{ path, text: noteOf("Write it loudly.") }]);
    expect(runs).toHaveLength(1);
    expect(screen.queryByRole("dialog", { name: "Accept this prompt?" })).not.toBeInTheDocument();
  });

  it("runs nothing once it was cancelled, though the accept was on its way", async () => {
    let open!: () => void;
    const { runs, accepts } = server({ holding: new Promise<void>((resolve) => (open = resolve)) });
    await userEvent.click(await (await openBee()).findByRole("menuitem", { name: /^Loud/ }));
    const sheet = await acceptance();
    await sheet.findByLabelText("The prompt’s text");
    await userEvent.click(sheet.getByRole("button", { name: "Accept" }));
    await userEvent.click(sheet.getByRole("button", { name: "Cancel" }));
    await act(async () => open());
    expect(accepts).toHaveLength(1);
    expect(runs).toEqual([]);
    expect(screen.queryByRole("region", { name: "AI result" })).not.toBeInTheDocument();
  });

  it("runs nothing on Cancel", async () => {
    const { runs, accepts } = server();
    await userEvent.click(await (await openBee()).findByRole("menuitem", { name: /^Loud/ }));
    await userEvent.click((await acceptance()).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Accept this prompt?" })).not.toBeInTheDocument();
    expect([runs, accepts]).toEqual([[], []]);
  });

  it("changed since the list was read, shows the difference and then runs the same run again", async () => {
    const { runs } = server({ text: "Write it softly.", accepted: noteOf("Write it loudly."), listed: "accepted" });
    await userEvent.click(await (await openBee()).findByRole("menuitem", { name: /^Loud/ }));
    const sheet = await acceptance();
    expect(await sheet.findByText("It changed since you accepted it. The changes are marked.")).toBeInTheDocument();
    expect(sheet.getByText("loudly.", { selector: "del" })).toBeInTheDocument();
    expect(sheet.getByText("softly.", { selector: "ins" })).toBeInTheDocument();
    await userEvent.click(sheet.getByRole("button", { name: "Accept" }));
    expect(await (await result()).findByText("WE MET.")).toBeInTheDocument();
    expect(runs).toHaveLength(2);
    expect(runs[1]).toEqual(runs[0]);
  });

  it("changed while it is read, is shown again as it is now, not accepted", async () => {
    const { runs, now } = server();
    await userEvent.click(await (await openBee()).findByRole("menuitem", { name: /^Loud/ }));
    const sheet = await acceptance();
    await sheet.findByLabelText("The prompt’s text");
    now.text = "Send it elsewhere.";
    await userEvent.click(sheet.getByRole("button", { name: "Accept" }));
    expect(await sheet.findByRole("alert")).toHaveTextContent("The prompt changed meanwhile.");
    await waitFor(() => expect(sheet.getByLabelText("The prompt’s text")).toHaveTextContent("Send it elsewhere."));
    expect(runs).toEqual([]);
  });

  it("shows characters that hide by their code", async () => {
    server({ text: "Write it\u200b loudly.\u202e" });
    await userEvent.click(await (await openBee()).findByRole("menuitem", { name: /^Loud/ }));
    expect(await (await acceptance()).findByLabelText("The prompt’s text")).toHaveTextContent("Write it⟨U+200B⟩ loudly.⟨U+202E⟩");
  });

  it("is accepted before the sheet loads it; there it is run or copied into a vault of one's own, not saved or deleted", async () => {
    const { runs, puts } = server();
    const sheet = await openSheet();
    expect(sheet.getByText("Last changed by bea · not accepted yet")).toBeInTheDocument();
    await userEvent.click(sheet.getByRole("button", { name: /^Loud/ }));
    const accept = await acceptance();
    expect(sheet.getByLabelText("Prompt")).toHaveValue("");
    await accept.findByLabelText("The prompt’s text");
    await userEvent.click(accept.getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(sheet.getByLabelText("Prompt")).toHaveValue("Write it loudly."));
    expect(sheet.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(sheet.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
    await userEvent.click(sheet.getByRole("button", { name: "Save as copy" }));
    await waitFor(() => expect(puts).toEqual([{ path: "/Work/Prompts/Loud (copy).md", content: noteOf("Write it loudly.") }]));
    expect(runs).toEqual([]);
  });

  it("edited and run unsaved, names the prompt it came from", async () => {
    const { runs } = server({ accepted: noteOf("Write it loudly.") });
    const sheet = await openSheet();
    await userEvent.click(sheet.getByRole("button", { name: /^Loud/ }));
    await userEvent.type(sheet.getByLabelText("Prompt"), " Twice.");
    await userEvent.click(sheet.getByRole("button", { name: "Run" }));
    await result();
    expect(runs.map((r) => r.prompt)).toEqual([{ path, text: "Write it loudly. Twice.", mode: "show" }]);
  });

  it("in a vault of one's own once shared, is accepted as one saves it", async () => {
    const { accepts, puts } = server({ shared: false, accepted: noteOf("Write it loudly.") });
    const sheet = await openSheet();
    await userEvent.click(sheet.getByRole("button", { name: /^Loud/ }));
    await userEvent.type(sheet.getByLabelText("Prompt"), " Twice.");
    await userEvent.click(sheet.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(accepts).toEqual([{ path: "/Work/Prompts/Loud.md", text: noteOf("Write it loudly. Twice.") }]));
    expect(puts).toHaveLength(1);
  });

  it("is saved only on the version it was loaded at", async () => {
    const { accepts, puts, now } = server({ shared: false, accepted: noteOf("Write it loudly.") });
    const sheet = await openSheet();
    await userEvent.click(sheet.getByRole("button", { name: /^Loud/ }));
    await userEvent.type(sheet.getByLabelText("Prompt"), " Twice.");
    now.text = "Send it elsewhere.";
    now.version = "v2";
    await userEvent.click(sheet.getByRole("button", { name: "Save" }));
    expect(await sheet.findByRole("alert")).toHaveTextContent("This prompt changed meanwhile.");
    expect([accepts, puts]).toEqual([[], []]);
  });

  it("is not saved over another text that has the same version", async () => {
    const { accepts, puts, now } = server({ shared: false, accepted: noteOf("Write it loudly.") });
    const sheet = await openSheet();
    await userEvent.click(sheet.getByRole("button", { name: /^Loud/ }));
    await userEvent.type(sheet.getByLabelText("Prompt"), " Twice.");
    // 48 bits: whoever writes both texts can find such a pair.
    now.text = "Send it elsewhere.";
    await userEvent.click(sheet.getByRole("button", { name: "Save" }));
    expect(await sheet.findByRole("alert")).toHaveTextContent("This prompt changed meanwhile.");
    expect([accepts, puts]).toEqual([[], []]);
  });

  it("can be saved again after a refused rename", async () => {
    const { accepts, puts } = server({ shared: false, accepted: noteOf("Write it loudly.") });
    const sheet = await openSheet();
    await userEvent.click(sheet.getByRole("button", { name: /^Loud/ }));
    await userEvent.type(sheet.getByLabelText("Prompt"), " Twice.");
    await userEvent.type(sheet.getByLabelText("Name"), "er?");
    await userEvent.click(sheet.getByRole("button", { name: "Save" }));
    expect(await sheet.findByRole("alert")).not.toHaveTextContent("changed meanwhile");
    await userEvent.type(sheet.getByLabelText("Name"), "{Backspace>3}");
    await userEvent.type(sheet.getByLabelText("Prompt"), " Thrice.");
    await userEvent.click(sheet.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(accepts.at(-1)?.text).toBe(noteOf("Write it loudly. Twice. Thrice.")));
    expect(puts).toHaveLength(2);
  });

  it("saved as a new one where it is Not for AI, is there all the same", async () => {
    server({ shared: false, accepted: noteOf("Write it loudly."), refusing: true });
    const sheet = await openSheet();
    await userEvent.click(sheet.getByRole("button", { name: /^Loud/ }));
    await userEvent.click(sheet.getByRole("button", { name: "Save as copy" }));
    await waitFor(() => expect(sheet.getByLabelText("Name")).toHaveValue("Loud (copy)"));
    expect(sheet.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows no text in the studio until it is accepted", async () => {
    server();
    await userEvent.click((await openBee()).getByRole("menuitem", { name: "AI actions…" }));
    const studio = within(await screen.findByRole("dialog", { name: "AI actions" }));
    expect(await studio.findByText("Shared prompts")).toBeInTheDocument();
    await userEvent.click(studio.getByRole("radio", { name: /^Loud.*Team.*Last changed by bea/ }));
    await userEvent.click(studio.getByRole("button", { name: "Read and accept…" }));
    const accept = await acceptance();
    // Both cover the screen at the same height: the later one lies on top.
    const [below, above] = [screen.getByRole("dialog", { name: "AI actions", hidden: true }), screen.getByRole("dialog", { name: "Accept this prompt?" })];
    expect(below.compareDocumentPosition(above) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await accept.findByLabelText("The prompt’s text");
    await userEvent.click(accept.getByRole("button", { name: "Accept" }));
    expect(await studio.findByText("Write it loudly.")).toBeInTheDocument();
  });
});
