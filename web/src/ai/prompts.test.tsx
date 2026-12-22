// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { VaultView } from "../api/notes";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { aiInfo as baseInfo, aiVault, noModel } from "../test/ai";
import { fakeApi, json, renderApp, user } from "../test/app";
import { homeVault, promptNote } from "./prompts";
import { closeRun, useAiRun } from "./run";

afterEach(() => {
  closeRun();
  useAiRun.setState({ accepting: null, picking: null, prompting: null, studio: null });
  cleanup();
  localStorage.clear();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const aiInfo = {
  ...baseInfo,
  remembered: { "prompt:/Work/Prompts/Minutes.md": "thorough" },
  targets: ["Deutsch"],
  glossary: [{ term: "Kumbu²", note: "note-taking app" }],
  recentPrompts: ["/Work/Prompts/Gone.md", "/Team/Prompts/Limited.md", "/Work/Prompts/Minutes.md", "/Work/Prompts/Broken.md", "/Work/Prompts/Tidy.md", "/Work/Prompts/Haiku.md"],
};

const prompt = (name: string, extra: object = {}) => ({
  path: `/Work/Prompts/${name}.md`,
  name,
  text: `Do ${name}.`,
  mode: "new",
  level: "balanced",
  version: `p-${name}`,
  problem: null,
  shared: false,
  acceptance: null,
  changedBy: null,
  ...extra,
});
const prompts = [
  prompt("Minutes", { text: "Turn this into minutes.", mode: "show", level: "quick" }),
  prompt("Broken", { problem: "Unknown mode 'sideways': replace, insert, new or show." }),
  prompt("Tidy", { mode: "replace" }),
  prompt("Haiku"),
];
/** Of a vault whose owner allows nothing the person has (deepened AI actions spec §4). */
const limited = prompt("Limited", { path: "/Team/Prompts/Limited.md", shared: true, resolved: { quick: noModel("The owner limits it."), balanced: noModel("The owner limits it."), thorough: noModel("The owner limits it.") } });

const content = "---\ntags: [work]\n---\n# inbox\n\nwe met the team.\n";
const minutesNote = "---\nkumbu-prompt: 1\nmode: show\nlevel: quick\ntags: [ai]\n---\nTurn this into minutes.\n";

const stream = (...frames: object[]) => new Response(frames.map((f) => JSON.stringify(f) + "\n").join(""), { status: 200, headers: { "Content-Type": "application/x-ndjson" } });
const note = (path: string, text: string, version: string) =>
  json(200, { path, content: text, version, lastWriter: "ada", lastWriteAt: "2026-12-08T09:00:00Z", current: true, readOnlyMine: false, readOnlyOwner: false, notForAiMine: false, notForAiOwner: false });

/**
 * The server: `/Work/inbox.md` in the caller's own vault, the saved prompts above, a glossary at the vault's root.
 * `runs` records what a run was asked, `puts` what was written, `settings` what the settings were sent, `asked` the
 * deletes and restores.
 */
function server({ run = (): Response => stream(), put = (): Response | null => null, listed = prompts } = {}) {
  const runs: unknown[] = [];
  const puts: { path: string; body: { content: string; version?: string } }[] = [];
  const settings: unknown[] = [];
  const asked: string[] = [];
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ id: "v1", name: "Work", notes: 1, embeddings: "internal", pending: false, canWrite: true, level: "owner", readOnlyMine: false, readOnlyOwner: false, notForAi: false }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [{ name: "inbox.md", path: "/Work/inbox.md", size: 10 }] } }),
    "GET /api/account/favourites": () => json(200, { favourites: [] }),
    "GET /api/notes/Work/inbox.md": () => note("/Work/inbox.md", content, "v1"),
    "GET /api/notes/Work/Prompts/Minutes.md": () => note("/Work/Prompts/Minutes.md", minutesNote, "p-Minutes"),
    "GET /api/ai/glossary": (r) =>
      new URL(r.url).searchParams.get("vault") === "Work"
        ? json(200, [
            { path: "/Work/Glossary.md", kind: "glossary", count: 1, problem: null, targets: [], rows: [["Tidesson", "the studio"]] },
            { path: "/Work/People/Names.md", kind: "glossary", count: 0, problem: "No table or list of terms found.", targets: [], rows: [] },
            { path: "/Work/Translations.md", kind: "translations", count: 1, problem: null, targets: ["English", "Deutsch"], rows: [["Zeitwarp", "Timewarp", null]] },
          ])
        : json(404, { error: "No such vault." }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/member-notices": () => json(200, []),
    "GET /api/ai": () => json(200, aiInfo),
    "GET /api/ai/vaults/Work": () => json(200, aiVault),
    "GET /api/ai/prompts": () => json(200, listed),
    "PUT /api/ai/settings": async (r) => {
      settings.push(await r.json());
      return new Response(null, { status: 204 });
    },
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
    "DELETE /api/notes/Work/Prompts/Tidy.md": () => {
      asked.push("DELETE /api/notes/Work/Prompts/Tidy.md");
      return new Response(null, { status: 204 });
    },
    "POST /api/restore/Work/Prompts/Tidy.md": () => {
      asked.push("POST /api/restore/Work/Prompts/Tidy.md");
      return note("/Work/Prompts/Tidy.md", "---\nmode: replace\n---\nDo Tidy.\n", "p2");
    },
    "GET /api/account/embeddings-key": () => json(200, { offered: false, keySaved: false, last4: null, refusedAt: null }),
    "GET /api/voice": () => json(404, { error: "No voice." }),
    "GET /api/account/preferences": () => json(200, {}),
  });
  return { runs, puts, settings, asked };
}

async function openBee() {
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

const result = () => screen.findByRole("region", { name: "AI result" });
const start = { t: "start", level: "quick", model: "Claude Haiku 5.5", effort: "low", mode: "show" };

describe("the bee menu's prompts (AI actions spec §2)", () => {
  it("lists the three prompts last used that are still there, a broken one greyed out with its reason", async () => {
    server();
    renderApp("/notes/Work/inbox.md");
    const menu = await openBee();
    expect(await menu.findByRole("menuitem", { name: /^Minutes/ })).toHaveTextContent("Thorough");
    const items = menu.getAllByRole("menuitem").map((i) => i.textContent);
    expect(items.filter((i) => /^(Minutes|Broken|Tidy|Haiku|Gone)/.test(i!))).toEqual(["MinutesThorough · Claude Opus 5.5", "BrokenBalanced · Claude Sonnet 5.5", "TidyBalanced · Claude Sonnet 5.5"]);
    expect(menu.getByRole("menuitem", { name: /^Broken/ })).toBeDisabled();
    expect(menu.getByRole("menuitem", { name: /^Broken/ })).toHaveAttribute("title", "Unknown mode 'sideways': replace, insert, new or show.");
    expect(menu.getByText("Preview")).toBeInTheDocument();
    expect(menu.getByRole("menuitem", { name: "Custom prompt…" })).toBeEnabled();
    expect(menu.getByRole("menuitem", { name: "AI actions…" })).toBeEnabled();
  });

  it("runs a listed prompt at once, at its remembered level, and shows its answer without Accept", async () => {
    const { runs } = server({ run: () => stream({ ...start, level: "thorough", name: "Minutes" }, { t: "text", d: "Three decisions." }, { t: "done", stop: "end_turn", in: 1, out: 1 }) });
    renderApp("/notes/Work/inbox.md");
    await userEvent.click(await (await openBee()).findByRole("menuitem", { name: /^Minutes/ }));
    const view = within(await result());
    expect(view.getByRole("heading", { name: "Minutes" })).toBeInTheDocument();
    expect(await view.findByRole("status")).toHaveTextContent(/^Done in/);
    expect(runs).toEqual([{ vault: "Work", path: "inbox.md", version: "v1", action: "prompt", level: "thorough", target: null, prompt: { path: "/Work/Prompts/Minutes.md" } }]);
    expect(view.queryByRole("button", { name: /^Accept/ })).not.toBeInTheDocument();
    expect(view.getByRole("button", { name: "Copy" })).toBeEnabled();
  });

  it("makes a new note named after the prompt, with no language", async () => {
    const { puts } = server({ run: () => stream({ ...start, mode: "new", name: "Haiku" }, { t: "text", d: "Old pond." }, { t: "done", stop: "end_turn", in: 1, out: 1 }) });
    renderApp("/notes/Work/inbox.md");
    const sheet = await openSheet();
    await userEvent.click(sheet.getByRole("button", { name: "Run Haiku" }));
    const view = within(await result());
    expect(view.getByText("Accept creates “inbox (Haiku)” beside this note.")).toBeInTheDocument();
    await userEvent.click(await view.findByRole("button", { name: "Accept (new note)" }));
    await waitFor(() => expect(puts).toEqual([{ path: "/Work/inbox (Haiku).md", body: { content: "Old pond.\n" } }]));
  });
});

describe("the Custom prompt sheet (spec §6.3)", () => {
  it("lists every saved prompt with its mode and level; one with a problem says it and can't run", async () => {
    server();
    renderApp("/notes/Work/inbox.md");
    const sheet = await openSheet();
    const rows = within(sheet.getByRole("list", { name: "Saved prompts" })).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([
      "MinutesShow only · WorkThorough · Claude Opus 5.5Run",
      "BrokenUnknown mode 'sideways': replace, insert, new or show.Run",
      "TidyReplace the note · WorkBalanced · Claude Sonnet 5.5Run",
      "HaikuNew note · WorkBalanced · Claude Sonnet 5.5Run",
    ]);
    expect(sheet.getByRole("button", { name: "Run Broken" })).toBeDisabled();
    await userEvent.click(sheet.getByRole("button", { name: /^Broken/ }));
    expect(sheet.getByRole("alert")).toHaveTextContent("Unknown mode 'sideways'");
    expect(sheet.getByRole("button", { name: "Run" })).toBeDisabled();
    expect(sheet.getByText("Preview")).toBeInTheDocument();
  });

  it("can't run where its own vault's rules leave no model, and says why", async () => {
    server({ listed: [...prompts, limited] });
    renderApp("/notes/Work/inbox.md");
    const sheet = await openSheet();
    expect(sheet.getByRole("button", { name: "Run Limited" })).toBeDisabled();
    expect(sheet.getByRole("button", { name: "Run Limited" })).toHaveAttribute("title", "The owner limits it.");
    expect(sheet.getByRole("button", { name: "Run Haiku" })).toBeEnabled();
  });

  it("greys it out in the bee too, with the same reason", async () => {
    server({ listed: [limited, ...prompts] });
    renderApp("/notes/Work/inbox.md");
    const menu = await openBee();
    expect(await menu.findByRole("menuitem", { name: /^Limited/ })).toBeDisabled();
    expect(menu.getByRole("menuitem", { name: /^Limited/ })).toHaveAttribute("title", "The owner limits it.");
  });

  it("finds prompts by name or text behind the magnifier, open or not remembered on this device", async () => {
    server();
    renderApp("/notes/Work/inbox.md");
    let sheet = await openSheet();
    expect(sheet.queryByRole("searchbox")).not.toBeInTheDocument();
    await userEvent.click(sheet.getByRole("button", { name: "Search prompts" }));
    await userEvent.type(sheet.getByRole("searchbox"), "minutes");
    expect(within(sheet.getByRole("list", { name: "Saved prompts" })).getAllByRole("listitem")).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Close custom prompt" }));
    sheet = await openSheet();
    expect(sheet.getByRole("searchbox")).toHaveValue("");
  });

  it("runs a selected prompt unchanged as itself", async () => {
    const { runs } = server({ run: () => stream(start, { t: "done", stop: "end_turn", in: 1, out: 1 }) });
    renderApp("/notes/Work/inbox.md");
    const sheet = await openSheet();
    await userEvent.click(sheet.getByRole("button", { name: /^Minutes/ }));
    expect(sheet.getByRole("heading", { name: "Edit · Prompts/Minutes.md" })).toBeInTheDocument();
    expect(sheet.getByLabelText("Prompt")).toHaveValue("Turn this into minutes.");
    await userEvent.click(sheet.getByRole("button", { name: "Run" }));
    await result();
    expect(runs).toEqual([{ vault: "Work", path: "inbox.md", version: "v1", action: "prompt", level: "quick", target: null, prompt: { path: "/Work/Prompts/Minutes.md" } }]);
  });

  it("runs an edited prompt once, as it stands, unsaved", async () => {
    const { runs } = server({ run: () => stream(start, { t: "done", stop: "end_turn", in: 1, out: 1 }) });
    renderApp("/notes/Work/inbox.md");
    const sheet = await openSheet();
    await userEvent.click(sheet.getByRole("button", { name: /^Minutes/ }));
    await userEvent.type(sheet.getByLabelText("Prompt"), " Keep it short.");
    await userEvent.selectOptions(sheet.getByLabelText("Level"), "Balanced");
    await userEvent.click(sheet.getByRole("button", { name: "Run" }));
    const view = within(await result());
    expect(runs).toEqual([{ vault: "Work", path: "inbox.md", version: "v1", action: "prompt", level: "balanced", target: null, prompt: { path: "/Work/Prompts/Minutes.md", text: "Turn this into minutes. Keep it short.", mode: "show" } }]);
    expect(view.getByRole("heading", { name: "Custom prompt" })).toBeInTheDocument();
  });

  it("saves a new prompt as a note in Prompts/ of the note's own vault", async () => {
    const { puts } = server();
    renderApp("/notes/Work/inbox.md");
    const sheet = await openSheet();
    expect(sheet.getByRole("heading", { name: "New prompt · Prompts/ in Work" })).toBeInTheDocument();
    await userEvent.type(sheet.getByLabelText("Name"), "Actions/Owners");
    await userEvent.type(sheet.getByLabelText("Prompt"), "List the action items with their owners.");
    await userEvent.selectOptions(sheet.getByLabelText("Result"), "Insert on top");
    await userEvent.click(sheet.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(puts).toEqual([
        { path: "/Work/Prompts/Actions-Owners.md", body: { content: "---\nkumbu-prompt: 1\nmode: insert\nlevel: balanced\n---\nList the action items with their owners.\n" } },
      ]),
    );
  });

  it("refuses a name taken in that folder, case aside, with a message", async () => {
    const { puts } = server();
    renderApp("/notes/Work/inbox.md");
    const sheet = await openSheet();
    await userEvent.type(sheet.getByLabelText("Name"), "minutes");
    await userEvent.type(sheet.getByLabelText("Prompt"), "Something else.");
    await userEvent.click(sheet.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("There is already a prompt “minutes” in Prompts/ of Work.")).toBeInTheDocument();
    expect(puts).toEqual([]);
  });

  it("saves an edited prompt over its note, keeping its other properties, and forgets its remembered level", async () => {
    const { puts, settings } = server();
    renderApp("/notes/Work/inbox.md");
    const sheet = await openSheet();
    await userEvent.click(sheet.getByRole("button", { name: /^Minutes/ }));
    await userEvent.selectOptions(sheet.getByLabelText("Result"), "New note");
    await userEvent.click(sheet.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(settings).toEqual([{ forget: ["prompt:/Work/Prompts/Minutes.md"] }]));
    expect(puts).toEqual([
      { path: "/Work/Prompts/Minutes.md", body: { content: "---\nkumbu-prompt: 1\nmode: new\nlevel: quick\ntags: [ai]\n---\nTurn this into minutes.\n", version: "p-Minutes" } },
    ]);
  });

  it("saves a copy as “<name> (copy)” beside it", async () => {
    const { puts } = server();
    renderApp("/notes/Work/inbox.md");
    const sheet = await openSheet();
    await userEvent.click(sheet.getByRole("button", { name: /^Tidy/ }));
    await userEvent.click(sheet.getByRole("button", { name: "Save as copy" }));
    await waitFor(() => expect(puts).toEqual([{ path: "/Work/Prompts/Tidy (copy).md", body: { content: "---\nkumbu-prompt: 1\nmode: replace\nlevel: balanced\n---\nDo Tidy.\n" } }]));
  });
});

describe("deleting a prompt", () => {
  it("moves its note to the trash, with Undo in the message", async () => {
    const { asked } = server();
    renderApp("/notes/Work/inbox.md");
    const sheet = await openSheet();
    await userEvent.click(sheet.getByRole("button", { name: /^Tidy/ }));
    await userEvent.click(sheet.getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("“Tidy” moved to trash")).toBeInTheDocument();
    expect(sheet.getByRole("heading", { name: "New prompt · Prompts/ in Work" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(asked).toEqual(["DELETE /api/notes/Work/Prompts/Tidy.md", "POST /api/restore/Work/Prompts/Tidy.md"]));
  });
});

describe("the AI actions studio (spec §7)", () => {
  it("runs Translate at a level picked, into the target typed", async () => {
    const { runs } = server({ run: () => stream({ ...start, mode: "new" }, { t: "done", stop: "end_turn", in: 1, out: 1 }) });
    renderApp("/notes/Work/inbox.md");
    await userEvent.click((await openBee()).getByRole("menuitem", { name: "AI actions…" }));
    const studio = within(await screen.findByRole("dialog", { name: "AI actions" }));
    await userEvent.click(studio.getByRole("radio", { name: "Translate…" }));
    await userEvent.click(studio.getByRole("radio", { name: /^Thorough/ }));
    expect(studio.getByRole("radio", { name: /^Thorough/ })).toHaveTextContent("Claude Opus 5.5 via Anthropic · high");
    await userEvent.clear(studio.getByLabelText("To"));
    await userEvent.type(studio.getByLabelText("To"), "Wiener Dialekt");
    await userEvent.click(studio.getByRole("button", { name: "Run" }));
    await result();
    expect(runs).toEqual([{ vault: "Work", path: "inbox.md", version: "v1", action: "translate", level: "thorough", target: "Wiener Dialekt" }]);
  });

  it("shows a saved prompt read-only, with Edit… into the prompt sheet", async () => {
    server();
    renderApp("/notes/Work/inbox.md");
    await userEvent.click((await openBee()).getByRole("menuitem", { name: "AI actions…" }));
    const studio = within(await screen.findByRole("dialog", { name: "AI actions" }));
    await userEvent.click(await studio.findByRole("radio", { name: /^Minutes/ }));
    expect(studio.getByText("Turn this into minutes.")).toBeInTheDocument();
    expect(studio.getByRole("radio", { name: /^Thorough/ })).toBeChecked();
    await userEvent.click(studio.getByRole("button", { name: "Edit…" }));
    const sheet = within(await screen.findByRole("dialog", { name: "Custom prompt" }));
    expect(await sheet.findByRole("heading", { name: "Edit · Prompts/Minutes.md" })).toBeInTheDocument();
  });

  it("has the levels, and the notes the vault's glossary comes from, in tabs of their own", async () => {
    server();
    const router = renderApp("/notes/Work/inbox.md");
    await userEvent.click((await openBee()).getByRole("menuitem", { name: "AI actions…" }));
    const studio = within(await screen.findByRole("dialog", { name: "AI actions" }));
    await userEvent.click(studio.getByRole("tab", { name: "Levels" }));
    expect(studio.getByRole("combobox", { name: "Model for Quick" })).toHaveValue("auto");
    expect(studio.getByText("Runs with Claude Haiku 5.5 via Anthropic · low")).toBeInTheDocument();
    expect(studio.getByRole("button", { name: "Levels in Work…" })).toBeInTheDocument();
    await userEvent.click(studio.getByRole("tab", { name: "Glossary" }));
    const sources = within(studio.getByRole("region", { name: "Where the glossary of Work comes from" }));
    const rows = await sources.findAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([
      "Glossary.mdGlossary terms: 1OpenTermWhat it isTidessonthe studio",
      "People/Names.mdNo table or list of terms found.Open",
      "Translations.mdFixed translations: 1OpenTermEnglishDeutschZeitwarpTimewarp",
    ]);
    expect(within(rows[2]).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Term", "English", "Deutsch"]);
    await userEvent.click(sources.getByRole("button", { name: "Open People/Names.md" }));
    expect(screen.queryByRole("dialog", { name: "AI actions" })).not.toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/People/Names.md"));
  });

  it("shows the personal glossary beside the vault's", async () => {
    server();
    renderApp("/notes/Work/inbox.md");
    await userEvent.click((await openBee()).getByRole("menuitem", { name: "AI actions…" }));
    const studio = within(await screen.findByRole("dialog", { name: "AI actions" }));
    await userEvent.click(studio.getByRole("tab", { name: "Glossary" }));
    expect(within(studio.getByRole("region", { name: "Your personal glossary" })).getByRole("cell", { name: "Kumbu²" })).toBeInTheDocument();
  });
});

describe("prompt notes", () => {
  it("writes the format of spec §6.1, keeping other properties of a note saved over", () => {
    expect(promptNote(" Do it. ", "show", "quick")).toBe("---\nkumbu-prompt: 1\nmode: show\nlevel: quick\n---\nDo it.\n");
    expect(promptNote("New.", "new", "thorough", "---\nmode: sideways\ntags: [x]\nlevel: odd\n---\nOld.\n")).toBe("---\nkumbu-prompt: 1\nmode: new\nlevel: thorough\ntags: [x]\n---\nNew.\n");
  });

  it("keeps a new prompt in the note's vault if it is the person's own, else where the last one was used", () => {
    const vault = (name: string, owner: string | null = null) => ({ name, owner, canWrite: true }) as VaultView;
    const vaults = [vault("Home"), vault("Work"), vault("Team", "bob")];
    expect(homeVault(vaults, "Work", [])).toBe("Work");
    expect(homeVault(vaults, "Team", ["/Work/Prompts/Minutes.md"])).toBe("Work");
    expect(homeVault(vaults, "Team", [])).toBe("Home");
    expect(homeVault([vault("Team", "bob")], "Team", [])).toBeNull();
  });
});
