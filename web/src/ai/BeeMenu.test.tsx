// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { aiInfo as baseInfo, aiVault, autoResolved, noModel } from "../test/ai";
import { fakeApi, json, renderApp, user } from "../test/app";
import { closeRun, useAiRun } from "./run";

afterEach(() => {
  closeRun();
  useAiRun.setState({ picking: null });
  cleanup();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const aiInfo = { ...baseInfo, remembered: { translate: "thorough" }, targets: ["Deutsch", "Wiener Dialekt"] };

const body = "# inbox\n\nwe met teh team.\n";
const content = `---\ntags: [work]\n---\n${body}`;

/** An answer of NDJSON frames, as the server streams a run. */
const stream = (...frames: object[]) => new Response(frames.map((f) => JSON.stringify(f) + "\n").join(""), { status: 200, headers: { "Content-Type": "application/x-ndjson" } });

/**
 * The server: `/Work/inbox.md` (frontmatter and a body) in the caller's own vault, Not for AI where `notForAi` says
 * so; AI actions as `ai` says (null: not offered). `runs` records what a run was asked, `puts` what was written.
 */
function server({ ai = aiInfo as object | null, vault = aiVault as object, notForAi = false, run = (): Response => stream(), put = (): Response | null => null } = {}) {
  const runs: unknown[] = [];
  const puts: { path: string; body: { content: string; version?: string } }[] = [];
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ id: "v1", name: "Work", notes: 1, embeddings: "internal", pending: false, canWrite: true, level: "owner", readOnlyMine: false, readOnlyOwner: false, notForAi }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [{ name: "inbox.md", path: "/Work/inbox.md", size: 10 }] } }),
    "GET /api/account/favourites": () => json(200, { favourites: [] }),
    "GET /api/notes/Work/inbox.md": () =>
      json(200, { path: "/Work/inbox.md", content, version: "v1", lastWriter: "ada", lastWriteAt: "2026-12-08T09:00:00Z", current: true, readOnlyMine: false, readOnlyOwner: false, notForAiMine: false, notForAiOwner: false }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/member-notices": () => json(200, []),
    "GET /api/ai": () => (ai ? json(200, ai) : json(404, { error: "This server doesn't offer AI actions." })),
    "GET /api/ai/vaults/Work": () => json(200, vault),
    "POST /api/ai/run": async (r) => {
      runs.push(await r.json());
      return run();
    },
    "PUT /api/notes/*": async (r) => {
      const path = decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
      const sent = (await r.json()) as { content: string; version?: string };
      puts.push({ path, body: sent });
      return put() ?? json(200, { path, content: sent.content, version: "v2", lastWriter: "ada", lastWriteAt: "2026-12-12T09:00:00Z", current: true });
    },
    "GET /api/account/embeddings-key": () => json(200, { offered: false, keySaved: false, last4: null, refusedAt: null }),
    "GET /api/voice": () => json(404, { error: "No voice." }),
    "GET /api/account/preferences": () => json(200, {}),
  });
  return { runs, puts };
}

async function openBee() {
  await screen.findByRole("heading", { name: "inbox" });
  await userEvent.click(await screen.findByRole("button", { name: "AI" }));
  return screen.findByRole("menu", { name: "AI" });
}

const result = () => screen.findByRole("region", { name: "AI result" });

describe("the bee menu (AI actions spec §2)", () => {
  it("leaves the robot where the server offers no AI actions", async () => {
    server({ ai: null });
    renderApp("/notes/Work/inbox.md");
    expect(await screen.findByRole("button", { name: "Hand to agent…" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "AI" })).not.toBeInTheDocument();
  });

  it("offers the four actions with their levels, and Hand to agent below them", async () => {
    server();
    renderApp("/notes/Work/inbox.md");
    const menu = within(await openBee());
    expect(menu.getByRole("menuitem", { name: /^Proofread/ })).toHaveTextContent("Quick");
    expect(menu.getByRole("menuitem", { name: /^Fair copy/ })).toHaveTextContent("Balanced");
    expect(menu.getByRole("menuitem", { name: /^Summary/ })).toHaveTextContent("Balanced");
    expect(menu.getByRole("menuitem", { name: /^Translate…/ })).toHaveTextContent("last: DeutschThorough");
    expect(menu.getByRole("separator")).toBeInTheDocument();
    expect(menu.getByRole("menuitem", { name: "Hand to agent…" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Hand to agent…" })).not.toBeInTheDocument();
  });

  it("greys the actions out in a vault that is Not for AI, Hand to agent still there", async () => {
    server({ notForAi: true });
    renderApp("/notes/Work/inbox.md");
    const menu = within(await openBee());
    for (const name of [/^Proofread/, /^Fair copy/, /^Summary/, /^Translate…/]) {
      expect(menu.getByRole("menuitem", { name })).toBeDisabled();
      expect(menu.getByRole("menuitem", { name })).toHaveAttribute("title", "This vault is Not for AI");
    }
    expect(menu.getByRole("menuitem", { name: "Hand to agent…" })).toBeEnabled();
  });

  it("chips each action with the model its level resolves to in this vault, and greys out one whose level has none", async () => {
    const vault = { ...aiVault, resolved: { ...autoResolved, quick: noModel() } };
    server({ vault });
    renderApp("/notes/Work/inbox.md");
    const menu = within(await openBee());
    await waitFor(() => expect(menu.getByRole("menuitem", { name: /^Proofread/ })).toBeDisabled());
    expect(menu.getByRole("menuitem", { name: /^Proofread/ })).toHaveAttribute("title", "No allowed model for this level in this vault.");
    expect(menu.getByRole("menuitem", { name: /^Fair copy/ })).toBeEnabled();
    expect(menu.getByRole("menuitem", { name: /^Fair copy/ })).toHaveTextContent("Balanced · Claude Sonnet 5.5");
    expect(menu.getByRole("menuitem", { name: /^Translate…/ })).toHaveTextContent("Thorough · Claude Opus 5.5");
  });

  it("greys every action out in an adult vault while the server's adult mode is off, with its sentence", async () => {
    server({ ai: { ...aiInfo, adultMode: false }, vault: { ...aiVault, adult: true } });
    renderApp("/notes/Work/inbox.md");
    const menu = within(await openBee());
    const sentence = "This server has adult mode off, so adult vaults have no AI actions.";
    await waitFor(() => expect(menu.getByRole("menuitem", { name: /^Proofread/ })).toHaveAttribute("title", sentence));
    for (const name of [/^Proofread/, /^Fair copy/, /^Summary/, /^Translate…/, /^Custom prompt…/, /^AI actions…/]) expect(menu.getByRole("menuitem", { name })).toBeDisabled();
    expect(menu.getByRole("menuitem", { name: "Hand to agent…" })).toBeEnabled();
  });

  it("leads to Settings › Services › AI actions without a key", async () => {
    const { runs } = server({ ai: { ...aiInfo, connected: [] } });
    const router = renderApp("/notes/Work/inbox.md");
    const menu = within(await openBee());
    expect(menu.getByText("Connect an AI provider in Settings › Services › AI actions to use these.")).toBeInTheDocument();
    await userEvent.click(menu.getByRole("menuitem", { name: "Proofread" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/services/ai-actions"));
    expect(runs).toEqual([]);
  });
});

describe("a run and its Accept (spec §8)", () => {
  const start = { t: "start", level: "quick", model: "Claude Haiku 5.5", upstream: "Anthropic", effort: "low", mode: "replace" };

  it("streams a proofread and replaces the body on top of the version it ran on", async () => {
    const { runs, puts } = server({ run: () => stream(start, { t: "thinking", n: 0 }, { t: "text", d: "# inbox\n\nWe met " }, { t: "text", d: "the team." }, { t: "done", stop: "end_turn", in: 9, out: 5 }) });
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(within(await openBee()).getByRole("menuitem", { name: /^Proofread/ }));
    const view = within(await result());
    expect(await view.findByRole("status")).toHaveTextContent(/^Done in \d+\.\d s · Quick · Claude Haiku 5\.5 via Anthropic · low$/);
    expect(runs).toEqual([{ vault: "Work", path: "inbox.md", version: "v1", action: "proofread", level: "quick", target: null }]);
    await userEvent.click(view.getByRole("button", { name: "Changes" }));
    expect(view.getByText("teh", { selector: "del" })).toBeInTheDocument();
    expect(view.getByText("the", { selector: "ins" })).toBeInTheDocument();
    await userEvent.click(view.getByRole("button", { name: "Accept (replace note)" }));
    await waitFor(() => expect(puts).toEqual([{ path: "/Work/inbox.md", body: { content: "---\ntags: [work]\n---\n# inbox\n\nWe met the team.\n", version: "v1" } }]));
    await waitFor(() => expect(screen.queryByRole("region", { name: "AI result" })).not.toBeInTheDocument());
  });

  it("offers Run again only at the levels that resolve to a model in this vault", async () => {
    server({ vault: { ...aiVault, resolved: { ...autoResolved, thorough: noModel() } }, run: () => stream(start, { t: "done", stop: "end_turn", in: 1, out: 1 }) });
    renderApp("/notes/Work/inbox.md");
    const menu = within(await openBee());
    await waitFor(() => expect(menu.getByRole("menuitem", { name: /^Translate…/ })).toBeDisabled());
    await userEvent.click(menu.getByRole("menuitem", { name: /^Proofread/ }));
    const again = within(within(await result()).getByRole("group", { name: "Run again" }));
    expect(again.getByRole("button", { name: "Balanced" })).toBeEnabled();
    expect(again.getByRole("button", { name: "Thorough" })).toBeDisabled();
    expect(again.getByRole("button", { name: "Thorough" })).toHaveAttribute("title", "No allowed model for this level in this vault.");
  });

  it("refuses Accept on a note changed meanwhile, and offers Run again", async () => {
    server({
      run: () => stream(start, { t: "text", d: "Fixed." }, { t: "done", stop: "end_turn", in: 1, out: 1 }),
      put: () => json(409, { error: "Changed.", current: { content: "newer", version: "v2" } }),
    });
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(within(await openBee()).getByRole("menuitem", { name: /^Proofread/ }));
    const view = within(await result());
    await userEvent.click(await view.findByRole("button", { name: "Accept (replace note)" }));
    expect(await view.findByRole("alert")).toHaveTextContent("The note changed meanwhile.");
    expect(view.getByRole("group", { name: "Run again" })).toBeInTheDocument();
  });

  it("puts a summary on top of the body", async () => {
    const { puts } = server({ run: () => stream({ ...start, level: "balanced", mode: "insert" }, { t: "text", d: "## Summary\n\nA meeting." }, { t: "done", stop: "end_turn", in: 1, out: 1 }) });
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(within(await openBee()).getByRole("menuitem", { name: /^Summary/ }));
    const view = within(await result());
    expect(view.queryByRole("button", { name: "Changes" })).not.toBeInTheDocument();
    await userEvent.click(await view.findByRole("button", { name: "Accept (insert on top)" }));
    await waitFor(() => expect(puts[0]?.body).toEqual({ content: `---\ntags: [work]\n---\n## Summary\n\nA meeting.\n\n---\n\n${body}`, version: "v1" }));
  });

  it("translates into a language picked, as a new note beside the original", async () => {
    const { runs, puts } = server({ run: () => stream({ ...start, level: "thorough", mode: "new" }, { t: "text", d: "# Eingang" }, { t: "done", stop: "end_turn", in: 1, out: 1 }) });
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(within(await openBee()).getByRole("menuitem", { name: /^Translate…/ }));
    const sheet = within(await screen.findByRole("dialog", { name: "Translate" }));
    expect(sheet.getByLabelText("To")).toHaveValue("Deutsch");
    await userEvent.click(sheet.getByRole("button", { name: "English" }));
    await userEvent.click(sheet.getByRole("button", { name: "Translate" }));
    const view = within(await result());
    expect(runs).toEqual([{ vault: "Work", path: "inbox.md", version: "v1", action: "translate", level: "thorough", target: "English" }]);
    expect(view.getByText("Accept creates “inbox (English)” beside this note.")).toBeInTheDocument();
    await userEvent.click(await view.findByRole("button", { name: "Accept (new note)" }));
    await waitFor(() => expect(puts).toEqual([{ path: "/Work/inbox (English).md", body: { content: "---\nlang: en\n---\n# Eingang\n" } }]));
  });

  it("keeps the text of a refusal to copy, but not to accept", async () => {
    server({ run: () => stream(start, { t: "text", d: "Part" }, { t: "done", stop: "refusal", in: 1, out: 1 }) });
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(within(await openBee()).getByRole("menuitem", { name: /^Proofread/ }));
    const view = within(await result());
    expect(await view.findByRole("alert")).toHaveTextContent("Anthropic declined this note.");
    expect(view.getByRole("button", { name: "Accept (replace note)" })).toBeDisabled();
    expect(view.getByRole("button", { name: "Copy" })).toBeEnabled();
  });

  it("says the server's sentence for a run it refuses", async () => {
    server({ run: () => json(429, { error: "Two actions are running already." }) });
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(within(await openBee()).getByRole("menuitem", { name: /^Proofread/ }));
    expect(await within(await result()).findByRole("alert")).toHaveTextContent("Two actions are running already.");
  });

  it("shows the server's sentence for a run refused for budget", async () => {
    const sentence = "Your AI budget on this server is used up until 1 January. You can add your own key in Settings › Services.";
    server({ run: () => json(429, { error: sentence, code: "ai-budget" }) });
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(within(await openBee()).getByRole("menuitem", { name: /^Proofread/ }));
    expect(await within(await result()).findByRole("alert")).toHaveTextContent(sentence);
  });

  it("says an error frame in a plain line", async () => {
    server({ run: () => stream(start, { t: "error", kind: "key" }) });
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(within(await openBee()).getByRole("menuitem", { name: /^Proofread/ }));
    expect(await within(await result()).findByRole("alert")).toHaveTextContent("Anthropic refused your key.");
  });

  it("shows how much reasoning came while the model thinks", async () => {
    // Left open, as an upstream still thinking leaves it.
    const open = () =>
      new Response(
        new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode([start, { t: "thinking", n: 0 }, { t: "thinking", n: 12345 }].map((f) => JSON.stringify(f) + "\n").join(""))) }),
        { status: 200, headers: { "Content-Type": "application/x-ndjson" } },
      );
    server({ run: open });
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(within(await openBee()).getByRole("menuitem", { name: /^Proofread/ }));
    expect(await within(await result()).findByRole("status")).toHaveTextContent(/^Thinking… \d+s · 12,345 characters of reasoning · Quick/);
  });

  it("says an upstream that stopped answering", async () => {
    server({ run: () => stream(start, { t: "thinking", n: 40 }, { t: "error", kind: "timeout" }) });
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(within(await openBee()).getByRole("menuitem", { name: /^Proofread/ }));
    expect(await within(await result()).findByRole("alert")).toHaveTextContent("Anthropic stopped answering. Run it again, or choose another model.");
  });

  it("says an error before the start frame with a neutral word for the provider", async () => {
    server({ run: () => stream({ t: "error", kind: "unavailable" }) });
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(within(await openBee()).getByRole("menuitem", { name: /^Proofread/ }));
    expect(await within(await result()).findByRole("alert")).toHaveTextContent("The AI provider is unavailable right now. Try again later.");
  });
});
