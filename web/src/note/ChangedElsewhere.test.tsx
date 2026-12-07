// SPDX-License-Identifier: AGPL-3.0-or-later
import { focusManager } from "@tanstack/react-query";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deviceOf } from "../api/activity";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";
import { setAutoRefresh, storedAutoRefresh } from "./autoRefresh";
import { movedTo } from "./ChangedElsewhere";
import { source as sourceOf, typeInto } from "../test/source";

beforeEach(() => localStorage.clear());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
  localStorage.clear();
});

const PLAN = "/Work/plan.md";
const tree = { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [{ name: "plan.md", path: PLAN, size: 10 }] } };
const texts: Record<string, string> = { v1: "# Plan\n\nFirst.\n\nSecond.\n", v2: "# Plan\n\nFirst.\n\nSecond, changed by liz.\n" };

/** The note as the server holds it: its version (a hash of the text, so a text written again has its version again), and the minute of its last write. */
type Server = {
  version: string;
  writer: string;
  kind: string | null;
  at: number;
  gone: string | null;
  failNotes: boolean;
  noteReads: number;
  gate: Promise<void> | null;
};
const newServer = (): Server => ({ version: "v1", writer: "ada", kind: null, at: 0, gone: null, failNotes: false, noteReads: 0, gate: null });
// Writes are minutes before the test runs, not on a fixed day: the bar says how long ago, and a fixed day ages into "last month".
const START = Math.floor(Date.now() / 60_000) * 60_000 - 30 * 60_000;
const iso = (minute: number) => new Date(START + minute * 60_000).toISOString();
const note = (s: Server) => ({ path: PLAN, content: texts[s.version], version: s.version, lastWriter: s.writer, lastWriteAt: iso(s.at), current: true });

/** Someone writes `version` elsewhere, a minute after the last write. */
function writeElsewhere(s: Server, version: string, writer = "liz", kind: string | null = null) {
  s.version = version;
  s.writer = writer;
  s.kind = kind;
  s.at += 1;
}

function api(server: Server, puts: unknown[] = [], previousSignInAt: string | null = null, extra: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 1, embeddings: "internal" }]),
    "GET /api/vaults/Work/tree": () => json(200, tree),
    "GET /api/notes/Work/plan.md": async () => {
      server.noteReads++;
      if (server.gate) await server.gate;
      return server.failNotes && server.noteReads > 1 ? json(500, { error: "" }) : json(200, note(server));
    },
    "GET /api/version/Work/plan.md": () =>
      server.gone !== null
        ? json(404, { error: server.gone })
        : json(200, { path: PLAN, version: server.version, lastWriter: server.writer, lastWriteAt: iso(server.at), lastWriterKind: server.kind }),
    "PUT /api/notes/Work/plan.md": async (r) => {
      const body = (await r.json()) as { content: string; version: string };
      puts.push(body);
      if (body.version !== server.version) {
        return json(409, { error: "changed", current: { content: texts[server.version], version: server.version } });
      }
      texts.v9 = body.content;
      writeElsewhere(server, "v9", "ada", "self");
      return json(200, note(server));
    },
    // Any other note: one the test made (a copy of the text), with its path.
    "PUT /api/notes/*": async (r) => {
      const notePath = decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
      puts.push({ path: notePath, ...((await r.json()) as object) });
      return json(201, { path: notePath, content: "", version: "n1", lastWriter: "ada", lastWriteAt: iso(server.at), current: true });
    },
    "GET /api/notes/*": (r) =>
      json(200, { path: decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length)), content: "", version: "n1", lastWriter: "ada", lastWriteAt: iso(0), current: true }),
    "GET /api/version/*": () => json(404, { error: "" }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    // An agent's write since the previous sign-in: liz's key wrote the version shown last.
    "GET /api/changes": () => json(200, server.writer.startsWith("liz") ? [{ path: PLAN, writer: "liz", lastWriteAt: iso(server.at), version: server.version }] : []),
    ...extra,
  });
}

/** The page went to the background and came back: the version is asked for at once. */
const backToThePage = () =>
  act(() => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });

const settle = () => new Promise((r) => setTimeout(r, 50));

const bar = () => screen.findByRole("region", { name: "Changed elsewhere" });

describe("deviceOf", () => {
  it("is the part of the key name after Obsidian, or the whole label", () => {
    expect(deviceOf("Work – Obsidian Android-7Q")).toBe("Android-7Q");
    expect(deviceOf("liz")).toBe("liz");
    expect(deviceOf("Work – Obsidian My Obsidian Phone")).toBe("My Obsidian Phone");
  });
});

describe("a change made elsewhere to the open note, in Read mode", () => {
  it("is shown in a bar, and the text on screen stays until Refresh, which tints what changed", async () => {
    const server = newServer();
    api(server);
    renderApp("/notes/Work/plan.md");
    expect(await screen.findByText("Second.")).toBeInTheDocument();

    writeElsewhere(server, "v2", "liz (edit)");
    backToThePage();

    expect(await bar()).toHaveTextContent("liz changed this note");
    expect(screen.getByText("Second.")).toBeInTheDocument();

    await userEvent.click(within(await bar()).getByRole("button", { name: "Refresh" }));

    expect(await screen.findByText("Second, changed by liz.")).toBeInTheDocument();
    expect([...document.querySelectorAll("[data-changed]")].map((e) => e.textContent?.trim())).toEqual(["Second, changed by liz."]);
    expect(screen.queryByRole("region", { name: "Changed elsewhere" })).not.toBeInTheDocument();
  });

  it("is shown once when an agent made it: the agent banner offers Refresh, and no second bar says the same", async () => {
    const server = newServer();
    api(server, [], "2026-10-24T08:00:00Z");
    renderApp("/notes/Work/plan.md");
    expect(await screen.findByText("Second.")).toBeInTheDocument();

    writeElsewhere(server, "v2", "liz (edit)");
    backToThePage();

    const banner = await screen.findByRole("region", { name: "Agent changes" });
    await waitFor(() => expect(within(banner).getByRole("button", { name: "Refresh" })).toBeInTheDocument());
    expect(screen.queryByRole("region", { name: "Changed elsewhere" })).not.toBeInTheDocument();

    await userEvent.click(within(banner).getByRole("button", { name: "Refresh" }));

    expect(await screen.findByText("Second, changed by liz.")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Agent changes" })).queryByRole("button", { name: "Refresh" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Changed elsewhere" })).not.toBeInTheDocument();
  });

  it("reads the notes it embeds again on Refresh", async () => {
    const server = newServer();
    texts.e1 = "# Plan\n\n![[road]]\n";
    texts.e2 = "# Plan\n\n![[road]]\n\nMore.\n";
    server.version = "e1";
    let road = "Road one.";
    const ROAD = "/Work/road.md";
    api(server, [], null, {
      "GET /api/links/Work/plan.md": () => json(200, [{ line: 3, raw: "![[road]]", target: "road", kind: "note", path: ROAD, candidates: [] }]),
      "GET /api/notes/Work/road.md": () => json(200, { path: ROAD, content: road, version: road, lastWriter: "ada", lastWriteAt: iso(0), current: true }),
    });
    renderApp("/notes/Work/plan.md");
    expect(await screen.findByText("Road one.")).toBeInTheDocument();

    road = "Road two.";
    writeElsewhere(server, "e2");
    backToThePage();
    await userEvent.click(within(await bar()).getByRole("button", { name: "Refresh" }));

    expect(await screen.findByText("More.")).toBeInTheDocument();
    expect(await screen.findByText("Road two.")).toBeInTheDocument();
  });

  it("keeps the reader where they were on Refresh", async () => {
    const server = newServer();
    api(server);
    renderApp("/notes/Work/plan.md");
    const scroller = (await screen.findByRole("article")).parentElement!;
    scroller.scrollTop = 120;
    writeElsewhere(server, "v2");
    backToThePage();
    let release!: () => void;
    server.gate = new Promise((r) => (release = r));

    await userEvent.click(within(await bar()).getByRole("button", { name: "Refresh" }));
    // The new text moves the page meanwhile, as a browser may when the content changes.
    scroller.scrollTop = 0;
    release();

    expect(await screen.findByText("Second, changed by liz.")).toBeInTheDocument();
    expect(scroller.scrollTop).toBe(120);
  });

  it("is shown when the text goes back to a version shown before (a restore)", async () => {
    const server = newServer();
    api(server);
    renderApp("/notes/Work/plan.md");
    await screen.findByText("Second.");
    writeElsewhere(server, "v2");
    backToThePage();
    await userEvent.click(within(await bar()).getByRole("button", { name: "Refresh" }));
    await screen.findByText("Second, changed by liz.");

    writeElsewhere(server, "v1", "liz (restore)");
    backToThePage();

    expect(await bar()).toHaveTextContent("liz changed this note");
    expect(screen.getByText("Second, changed by liz.")).toBeInTheDocument();
  });

  it("says_you_changed_it_in_Obsidian_for_a_device_write", async () => {
    const server = newServer();
    api(server);
    renderApp("/notes/Work/plan.md");
    await screen.findByText("Second.");

    writeElsewhere(server, "v2", "Work – Obsidian Laptop", "device");
    backToThePage();

    expect(await bar()).toHaveTextContent(/^You changed this note in Obsidian \(Laptop\) (just now|.* ago|yesterday)/);
    expect(within(await bar()).getByRole("button", { name: "Refresh" })).toBeInTheDocument();
  });

  it("keeps an agent's wording for an agent's write", async () => {
    const server = newServer();
    api(server);
    renderApp("/notes/Work/plan.md");
    await screen.findByText("Second.");

    writeElsewhere(server, "v2", "liz (edit)", "agent");
    backToThePage();

    expect(await bar()).toHaveTextContent(/^liz changed this note/);
  });

  it("names the user when they changed it in another tab or on another device", async () => {
    const server = newServer();
    api(server);
    renderApp("/notes/Work/plan.md");
    await screen.findByText("Second.");

    writeElsewhere(server, "v2", "ada", "self");
    backToThePage();

    expect(await bar()).toHaveTextContent("You changed this note elsewhere");
  });

  it("takes the user from the server's kind: an agent with the user's name is someone else", async () => {
    const server = newServer();
    api(server);
    renderApp("/notes/Work/plan.md");
    await screen.findByText("Second.");

    writeElsewhere(server, "v2", "ada", "agent");
    backToThePage();

    expect(await bar()).toHaveTextContent(/^ada changed this note/);
  });

  it("does not take a write for the user's by the name alone, when the server gives no kind", async () => {
    const server = newServer();
    api(server);
    renderApp("/notes/Work/plan.md");
    await screen.findByText("Second.");

    writeElsewhere(server, "v2", "ada");
    backToThePage();

    expect(await bar()).toHaveTextContent(/^ada changed this note/);
  });

  it("is taken at once with “Refresh Read mode automatically” on, with a short note who changed it", async () => {
    setAutoRefresh(true);
    const server = newServer();
    api(server);
    renderApp("/notes/Work/plan.md");
    await screen.findByText("Second.");

    writeElsewhere(server, "v2");
    backToThePage();

    expect(await screen.findByText("Second, changed by liz.")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Updated" })).toHaveTextContent("Updated by liz");
    expect(document.querySelector("[data-changed]")).toHaveTextContent("Second, changed by liz.");
  });

  it("says the user changed it elsewhere when their own write is taken at once, and not for an agent with their name", async () => {
    setAutoRefresh(true);
    texts.v3 = "# Plan\n\nThird.\n";
    const server = newServer();
    api(server);
    renderApp("/notes/Work/plan.md");
    await screen.findByText("Second.");

    writeElsewhere(server, "v2", "ada", "self");
    backToThePage();
    expect(await screen.findByText("Second, changed by liz.")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Updated" })).toHaveTextContent("Updated: you changed this note elsewhere");

    writeElsewhere(server, "v3", "ada", "agent");
    backToThePage();
    expect(await screen.findByText("Third.")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Updated" })).toHaveTextContent("Updated by ada");
  });

  it("names another person's writer as the server shows her them, when taken at once", async () => {
    setAutoRefresh(true);
    const server = newServer();
    api(server);
    renderApp("/notes/Work/plan.md");
    await screen.findByText("Second.");

    // The owner's display name, quoted by the server: " (" in it is part of the name, not a tool.
    writeElsewhere(server, "v2", '"Alice (Home)"', "user");
    backToThePage();

    expect(await screen.findByText("Second, changed by liz.")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Updated" })).toHaveTextContent(/^Updated by "Alice \(Home\)" (just now|.* ago|yesterday)$/);
  });

  it("says the user changed it in Obsidian when a device's write is taken at once", async () => {
    setAutoRefresh(true);
    const server = newServer();
    api(server);
    renderApp("/notes/Work/plan.md");
    await screen.findByText("Second.");

    writeElsewhere(server, "v2", "Work – Obsidian Laptop", "device");
    backToThePage();

    expect(await screen.findByText("Second, changed by liz.")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Updated" })).toHaveTextContent("Updated: you changed this note in Obsidian (Laptop)");
    expect(document.querySelector("[data-changed]")?.getAttribute("data-writer")).toBe("you, in Obsidian (Laptop)");
  });

  it("tries each new version once when reading it fails, rather than asking again and again", async () => {
    setAutoRefresh(true);
    texts.v3 = "# Plan\n\nThird.\n";
    const server = newServer();
    server.failNotes = true;
    api(server);
    renderApp("/notes/Work/plan.md");
    await screen.findByText("Second.");

    writeElsewhere(server, "v2");
    backToThePage();
    await waitFor(() => expect(server.noteReads).toBe(2));
    await settle();
    backToThePage();
    await settle();

    expect(server.noteReads).toBe(2);
    expect(screen.getByText("Second.")).toBeInTheDocument();

    writeElsewhere(server, "v3");
    backToThePage();
    await waitFor(() => expect(server.noteReads).toBe(3));
    await settle();
    expect(server.noteReads).toBe(3);
  });

  it("says when a refresh failed, and keeps the bar to try again", async () => {
    const server = newServer();
    server.failNotes = true;
    api(server);
    renderApp("/notes/Work/plan.md");
    await screen.findByText("Second.");
    writeElsewhere(server, "v2");
    backToThePage();

    await userEvent.click(within(await bar()).getByRole("button", { name: "Refresh" }));

    expect(await within(await bar()).findByText("Couldn't load the new version. Try again.")).toBeInTheDocument();
    expect(screen.getByText("Second.")).toBeInTheDocument();

    server.failNotes = false;
    await userEvent.click(within(await bar()).getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText("Second, changed by liz.")).toBeInTheDocument();
  });

  it("offers the bar after an automatic refresh failed", async () => {
    setAutoRefresh(true);
    const server = newServer();
    server.failNotes = true;
    api(server);
    renderApp("/notes/Work/plan.md");
    await screen.findByText("Second.");
    writeElsewhere(server, "v2");
    backToThePage();

    const shown = await bar();
    expect(await within(shown).findByText("Couldn't load the new version. Try again.")).toBeInTheDocument();
    expect(within(shown).getByRole("button", { name: "Refresh" })).toBeInTheDocument();
  });

  it("says when the note was moved or removed elsewhere", async () => {
    const server = newServer();
    api(server);
    renderApp("/notes/Work/plan.md");
    await screen.findByText("Second.");

    server.gone = "There is no note at /Work/plan.md (if it was removed, it is in the trash).";
    backToThePage();

    expect(await bar()).toHaveTextContent("This note was moved or removed elsewhere.");
    expect(screen.getByText("Second.")).toBeInTheDocument();
  });

  it("names where a note moved elsewhere went, with a link to it", async () => {
    const server = newServer();
    api(server);
    renderApp("/notes/Work/plan.md");
    await screen.findByText("Second.");

    server.gone = "There is no note at /Work/plan.md; it was moved to /Work/old ideas/plan.md on 2026-10-25 09:03 UTC (if it was removed, it is in the trash).";
    backToThePage();

    const shown = await bar();
    expect(shown).toHaveTextContent("This note was moved elsewhere, to Work/old ideas/plan.md.");
    await userEvent.click(within(shown).getByRole("link", { name: "Work/old ideas/plan.md" }));
    await waitFor(() => expect(useEditor.getState().currentPath).toBe("/Work/old ideas/plan.md"));
  });

  it("reads where a note went from the server's hint alone, whatever follows it", () => {
    const hint = "; it was moved to /Work/b.md on 2026-10-25 09:03 UTC";
    expect(movedTo(`There is no note at /Work/a.md${hint}`)).toBe("/Work/b.md");
    expect(movedTo(`There is no note at /Work/a.md${hint}.`)).toBe("/Work/b.md");
    expect(movedTo(`There is no note at /Work/a.md${hint} (if it was removed, it is in the trash).`)).toBe("/Work/b.md");
    expect(movedTo("There is no note at /Work/a.md; it was moved to /Work/b.md on 2026-10-25 09:03 UTCX")).toBeNull();
  });

  it("doesn't link to where a note went when it isn't there any more", async () => {
    const server = newServer();
    api(server);
    renderApp("/notes/Work/plan.md");
    await screen.findByText("Second.");

    server.gone =
      "There is no note at /Work/plan.md; it was moved to /Work/b.md on 2026-10-25 09:03 UTC, and is not there any more ('trash' may list it) (if it was removed, it is in the trash).";
    backToThePage();

    expect(await bar()).toHaveTextContent("This note was moved or removed elsewhere.");
    expect(within(await bar()).queryByRole("link")).not.toBeInTheDocument();
  });

  it("is not asked for while the page is hidden", async () => {
    const fetch = api(newServer());
    renderApp("/notes/Work/plan.md");
    await screen.findByText("Second.");
    const polls = () => fetch.mock.calls.filter(([r]) => new URL((r as Request).url).pathname === "/api/version/Work/plan.md").length;
    await waitFor(() => expect(polls()).toBe(1));

    act(() => focusManager.setFocused(false));
    await settle();

    expect(polls()).toBe(1);
  });
});

describe("a change made elsewhere to the open note, in Write mode", () => {
  async function openInWrite(server: Server, puts: unknown[] = []) {
    api(server, puts);
    renderApp("/notes/Work/plan.md");
    await userEvent.click(await screen.findByRole("button", { name: "Write" }));
    return sourceOf(await screen.findByRole("textbox", { name: "Markdown source" }));
  }

  it("names the writer of a newer version from the server", async () => {
    const server = newServer();
    await openInWrite(server);

    // A member's agent, as the owner is shown it: the member has left, which the server's " (left)" says.
    writeElsewhere(server, "v2", "Bob (left) · Claude", "agent");
    backToThePage();

    expect(await bar()).toHaveTextContent(/^Bob \(left\) · Claude saved a newer version/);
  });

  it("is shown, never refreshed by itself even with the setting on, and opens the conflict choice", async () => {
    setAutoRefresh(true);
    const server = newServer();
    const puts: unknown[] = [];
    const editor = await openInWrite(server, puts);

    writeElsewhere(server, "v2");
    backToThePage();

    const shown = await bar();
    expect(shown).toHaveTextContent("liz saved a newer version");
    expect(editor.value).toBe(texts.v1);

    await userEvent.click(within(shown).getByRole("button", { name: "View the new version" }));

    const diff = await screen.findByRole("dialog", { name: "Changed elsewhere" });
    expect(within(diff).getByText("Second, changed by liz.")).toBeInTheDocument();
    expect(editor.value).toBe(texts.v1);
    expect(puts).toHaveLength(0);
  });

  it("lets the user keep writing, and their next save meets the conflict choice instead of overwriting", async () => {
    const server = newServer();
    const puts: unknown[] = [];
    const editor = await openInWrite(server, puts);
    writeElsewhere(server, "v2");
    backToThePage();

    await userEvent.click(within(await bar()).getByRole("button", { name: "Keep writing" }));

    expect(screen.queryByRole("region", { name: "Changed elsewhere" })).not.toBeInTheDocument();
    expect(editor.value).toBe(texts.v1);

    await typeInto(userEvent, " mine", {}, editor);
    fireEvent.blur(editor.el);

    expect(await screen.findByRole("alert", { name: "Changed elsewhere" })).toHaveTextContent("reload / keep mine / view diff");
    expect(puts).toEqual([{ content: `${texts.v1} mine`, version: "v1" }]);
    expect(server.version).toBe("v2");
    expect(editor.value).toBe(`${texts.v1} mine`);
  });

  it("stops saving once the note is gone, keeps the text, and offers to copy it or save it as a new note", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const server = newServer();
    const puts: unknown[] = [];
    const editor = await openInWrite(server, puts);
    server.gone = "There is no note at /Work/plan.md (if it was removed, it is in the trash).";
    writeElsewhere(server, "v2");
    backToThePage();

    const shown = await bar();
    expect(shown).toHaveTextContent("This note was moved or removed elsewhere. Your text is kept here, but no longer saved");
    expect(screen.getAllByRole("region", { name: "Changed elsewhere" })).toHaveLength(1);

    await typeInto(userEvent, " kept", {}, editor);
    fireEvent.blur(editor.el);
    await new Promise((r) => setTimeout(r, 900));
    expect(puts).toHaveLength(0);
    expect(editor.value).toBe(`${texts.v1} kept`);

    await userEvent.click(within(shown).getByRole("button", { name: "Copy text" }));
    expect(writeText).toHaveBeenCalledWith(`${texts.v1} kept`);

    await userEvent.click(within(shown).getByRole("button", { name: "Save as new note" }));
    await waitFor(() => expect(puts).toEqual([{ path: "/Work/plan (kept).md", content: `${texts.v1} kept` }]));
    await waitFor(() => expect(useEditor.getState().currentPath).toBe("/Work/plan (kept).md"));
  });

  it("saves again once the note is back (restored from the trash elsewhere)", async () => {
    const server = newServer();
    const puts: unknown[] = [];
    const editor = await openInWrite(server, puts);
    server.gone = "There is no note at /Work/plan.md (if it was removed, it is in the trash).";
    backToThePage();
    await bar();
    await typeInto(userEvent, " a", {}, editor);
    fireEvent.blur(editor.el);
    await settle();
    expect(puts).toHaveLength(0);

    server.gone = null;
    backToThePage();
    await waitFor(() => expect(screen.queryByRole("region", { name: "Changed elsewhere" })).not.toBeInTheDocument());
    // What was kept is saved at once, on the version the note had.
    await waitFor(() => expect(puts).toEqual([{ content: `${texts.v1} a`, version: "v1" }]));

    await typeInto(userEvent, "b", {}, editor);
    fireEvent.blur(editor.el);

    await waitFor(() => expect(puts.at(-1)).toEqual({ content: `${texts.v1} ab`, version: "v9" }));
  });

  it("does not count the user's own saves", async () => {
    const server = newServer();
    const puts: unknown[] = [];
    const editor = await openInWrite(server, puts);

    await typeInto(userEvent, " more", {}, editor);
    fireEvent.blur(editor.el);
    await waitFor(() => expect(puts).toHaveLength(1));
    backToThePage();
    await settle();

    expect(screen.queryByRole("region", { name: "Changed elsewhere" })).not.toBeInTheDocument();
  });
});

describe("the setting", () => {
  it("is off by default and kept on this device", () => {
    expect(storedAutoRefresh()).toBe(false);
    setAutoRefresh(true);
    expect(storedAutoRefresh()).toBe(true);
    expect(localStorage.getItem("kumbu.autoRefresh")).toBe("on");
    setAutoRefresh(false);
    expect(localStorage.getItem("kumbu.autoRefresh")).toBeNull();
  });
});
