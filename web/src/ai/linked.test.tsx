// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { aiInfo, aiVault } from "../test/ai";
import { fakeApi, json, renderApp, user } from "../test/app";
import type { AiLinkedNote } from "./api";
import { rowsOf } from "./LinkedNotes";
import { closeRun, openStudio, useAiRun } from "./run";

afterEach(() => {
  closeRun();
  useAiRun.setState({ accepting: null, picking: null, prompting: null, studio: null });
  cleanup();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const linked = (name: string, size = 10, extra: Partial<AiLinkedNote> = {}): AiLinkedNote => ({ path: `/Work/${name}.md`, version: `${name}-1`, size, leftOut: null, ...extra });
const notes = [linked("Plan"), linked("Diary", 20, { leftOut: "not-for-ai" }), { path: "Todo", version: null, size: 0, leftOut: "ambiguous" as const }, linked("Team", 15)];
const stream = (...frames: object[]) => new Response(frames.map((f) => JSON.stringify(f) + "\n").join(""), { status: 200, headers: { "Content-Type": "application/x-ndjson" } });
const promptOf = (name: string, acceptance: "accepted" | null) => ({ path: `/Work/Prompts/${name}.md`, name, text: "Go.", mode: "show", level: "quick", version: "p1", problem: null, shared: false, acceptance, changedBy: acceptance && "bea" });

function server({ kind = "normal", refuse = false } = {}) {
  const runs: { links?: object[]; prompt?: object }[] = [];
  const asked: string[] = [];
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ id: "v1", name: "Work", kind, notes: 1, embeddings: "internal", pending: false, canWrite: true, level: "owner", readOnlyMine: false, readOnlyOwner: false, notForAi: false }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [{ name: "inbox.md", path: "/Work/inbox.md", size: 10 }] } }),
    "GET /api/account/favourites": () => json(200, { favourites: [] }),
    "GET /api/notes/Work/inbox.md": () =>
      json(200, { path: "/Work/inbox.md", content: "# inbox\n\n[[Plan]]\n", version: "v1", lastWriter: "ada", lastWriteAt: "2026-12-08T09:00:00Z", current: true, readOnlyMine: false, readOnlyOwner: false, notForAiMine: false, notForAiOwner: false }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/member-notices": () => json(200, []),
    "GET /api/ai": () => json(200, aiInfo),
    "GET /api/ai/vaults/Work": () => json(200, aiVault),
    "GET /api/ai/prompts": () => json(200, [promptOf("Mine", null), promptOf("Ours", "accepted")]),
    "GET /api/ai/links": (r) => {
      asked.push(new URL(r.url).search);
      return refuse ? json(409, { error: "The note changed meanwhile." }) : json(200, { notes, maxNotes: 10, maxCharacters: 100_000 });
    },
    "POST /api/ai/run": async (r) => {
      runs.push(await r.json());
      return stream({ t: "start", level: "quick", model: "Claude Haiku 5.5", upstream: "Anthropic", effort: "low", mode: "replace" }, { t: "text", d: "Fixed." }, { t: "done", stop: "end_turn", in: 1, out: 1 });
    },
    "GET /api/account/embeddings-key": () => json(200, { offered: false, keySaved: false, last4: null, refusedAt: null }),
    "GET /api/voice": () => json(404, { error: "No voice." }),
    "GET /api/account/preferences": () => json(200, {}),
  });
  return { runs, asked };
}

async function studio() {
  renderApp("/notes/Work/inbox.md");
  await screen.findByRole("button", { name: "AI" });
  openStudio("/Work/inbox.md");
  const sheet = within(await screen.findByRole("dialog", { name: "AI actions" }));
  await sheet.findByRole("radio", { name: /^Mine/ });
  return sheet;
}
const box = { name: "With linked notes" };
const result = async () => within(await screen.findByRole("region", { name: "AI result" }));

describe("what of the linked notes goes out (deepened AI actions spec §3)", () => {
  const out = (list: AiLinkedNote[], without: string[] = [], limits = { maxNotes: 2, maxCharacters: 100 }) => rowsOf({ notes: list, ...limits }, new Set(without)).map((r) => (r.out ? "out" : r.over ? "over" : "no"));

  it("takes them in order up to either limit; one left out or unticked takes no room", () => {
    expect(out([linked("a"), linked("b"), linked("c")])).toEqual(["out", "out", "over"]);
    expect(out([linked("a"), linked("b"), linked("c")], ["/Work/a.md"])).toEqual(["no", "out", "out"]);
    expect(out([linked("a", 60), linked("b", 60), linked("c", 40)])).toEqual(["out", "over", "out"]);
    expect(out([linked("a", 60, { leftOut: "not-for-ai" }), linked("b", 60), linked("c", 40)])).toEqual(["no", "out", "out"]);
  });
});

describe("linked notes in the studio", () => {
  it("is off, asks for nothing and sends none until switched on", async () => {
    const { runs, asked } = server();
    const sheet = await studio();
    expect(await sheet.findByRole("checkbox", box)).not.toBeChecked();
    await userEvent.click(sheet.getByRole("button", { name: "Run" }));
    expect(await (await result()).findByText("Fixed.")).toBeInTheDocument();
    expect(asked).toEqual([]);
    expect(runs[0]).not.toHaveProperty("links");
  });

  it("lists what goes out, names what doesn't, sends the ticked, and Run again sends the same", async () => {
    const { runs, asked } = server();
    const sheet = await studio();
    await userEvent.click(await sheet.findByRole("checkbox", box));
    const list = within(await sheet.findByRole("list", { name: "Linked notes" }));
    expect(asked).toEqual(["?vault=Work&path=inbox.md&version=v1"]);
    expect(list.getByRole("checkbox", { name: /Diary\.md.*Not for AI/ })).toBeDisabled();
    expect(list.getByRole("checkbox", { name: /Todo.*several notes/ })).toBeDisabled();
    expect(sheet.getByText(/^Going out: 2 of at most 10 notes, 25 of/)).toBeInTheDocument();
    await userEvent.click(list.getByRole("checkbox", { name: /Team\.md/ }));
    expect(sheet.getByText(/^Going out: 1 of/)).toBeInTheDocument();
    await userEvent.click(sheet.getByRole("button", { name: "Run" }));

    const view = await result();
    expect(await view.findByText("Fixed.")).toBeInTheDocument();
    expect(view.getByRole("status")).toHaveTextContent("linked notes: 1");
    await userEvent.click(within(view.getByRole("group", { name: "Run again" })).getByRole("button", { name: "Quick" }));
    await (await result()).findByText("Fixed.");
    const links = [{ path: "/Work/Plan.md", version: "Plan-1" }];
    expect(runs.map((r) => r.links)).toEqual([links, links]);

    // Not remembered.
    openStudio("/Work/inbox.md");
    expect(await screen.findByRole("checkbox", box)).not.toBeChecked();
  });

  it("isn't offered with a prompt others can change, and what was ticked stays here", async () => {
    const { runs } = server();
    const sheet = await studio();
    await userEvent.click(await sheet.findByRole("checkbox", box));
    await sheet.findByText(/^Going out: 2/);
    await userEvent.click(sheet.getByRole("radio", { name: /^Mine/ }));
    expect(sheet.getByRole("checkbox", box)).toBeInTheDocument();
    await userEvent.click(sheet.getByRole("radio", { name: /^Ours/ }));
    expect(sheet.queryByRole("checkbox", box)).not.toBeInTheDocument();
    await userEvent.click(sheet.getByRole("button", { name: "Run" }));
    await (await result()).findByText("Fixed.");
    expect(runs[0]).not.toHaveProperty("links");
  });

  it("runs nothing while the list can't be read", async () => {
    server({ refuse: true });
    const sheet = await studio();
    await userEvent.click(await sheet.findByRole("checkbox", box));
    expect(await sheet.findByRole("alert")).toHaveTextContent("The note changed meanwhile.");
    expect(sheet.getByRole("button", { name: "Run" })).toBeDisabled();
  });

  it("isn't offered on a selection", async () => {
    server();
    const sheet = await studio();
    await sheet.findByRole("checkbox", box);
    useEditor.setState({ selected: { path: "/Work/inbox.md", from: 0, to: 3 } });
    await expect.poll(() => sheet.queryByRole("checkbox", box)).toBeNull();
  });
});
