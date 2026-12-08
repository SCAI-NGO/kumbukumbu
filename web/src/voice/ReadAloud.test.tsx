// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";
import { source as textSource } from "../test/source";

// Web Audio isn't in jsdom: a player whose blocks are asked for and never come.
const asked = vi.hoisted(() => [] as { text: string; language: string | undefined }[]);
const closed = vi.hoisted(() => ({ count: 0 }));
vi.mock("./player", () => ({
  Player: class {
    now = 0;
    analyser = undefined;
    enqueue(text: string, _voice: string, language: string | undefined) {
      asked.push({ text, language });
      return new Promise(() => {});
    }
    pause() {}
    resume() {}
    close() {
      closed.count++;
    }
  },
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
  asked.length = 0;
  closed.count = 0;
});

const PLAN = "/Work/plan.md";
const source = ["---", "lang: de", "---", "# Plan [draft]", "", "First step.", "", "Second."].join("\n");
const info = { host: "api.elevenlabs.io", ttsModel: "eleven_v4_turbo", sttModel: "scribe_v3_live", defaultVoice: "v1", byok: false, ready: true, last4: null, zeroRetention: false, region: "default", usage: null };

function open(voice: () => Response, content = source) {
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 1 }]),
    "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [{ name: "plan.md", path: PLAN, size: 1 }] } }),
    [`GET /api/notes${PLAN}`]: () => json(200, { path: PLAN, content, version: "v1", lastWriter: "ada", lastWriteAt: "2026-12-07T09:00:00Z" }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/voice": voice,
    "GET /api/voice/voices": () => json(200, { voices: [{ id: "v1", name: "Ada", language: "en", category: "premade", gender: "female", description: "" }], hidden: 0 }),
  });
  renderApp(`/notes${PLAN}`);
}

describe("Read aloud", () => {
  it("is offered in Read mode where voice is ready", async () => {
    open(() => json(200, info));
    expect(await screen.findByRole("button", { name: "Read aloud" })).toBeInTheDocument();
  });

  it("is not offered where the server doesn't offer voice, or there is no key to use", async () => {
    open(() => json(404, { error: "This server doesn't offer voice." }));
    await screen.findByRole("heading", { name: "Plan [draft]" });
    expect(screen.queryByRole("button", { name: "Read aloud" })).toBeNull();
    cleanup();
    vi.unstubAllGlobals();
    open(() => json(200, { ...info, ready: false }));
    await screen.findByRole("heading", { name: "Plan [draft]" });
    expect(screen.queryByRole("button", { name: "Read aloud" })).toBeNull();
  });

  it("reads from the block clicked last, in the note's language, tinting the block heard; a second press stops", async () => {
    const person = userEvent.setup();
    open(() => json(200, info));
    const read = await screen.findByRole("button", { name: "Read aloud" });
    await person.click(screen.getByText("Second."));
    await person.click(read);
    expect(await screen.findByRole("region", { name: "Reading aloud" })).toBeInTheDocument();
    await waitFor(() => expect(asked).toEqual([{ text: "Second.", language: "de" }]));
    await waitFor(() => expect(screen.getByText("Second.")).toHaveClass("bg-accent/10"));
    await person.click(within(screen.getByRole("region", { name: "Reading aloud" })).getByRole("button", { name: "Stop reading" }));
    expect(screen.queryByRole("region", { name: "Reading aloud" })).toBeNull();
    expect(screen.getByText("Second.")).not.toHaveClass("bg-accent/10");
    expect(closed.count).toBeGreaterThan(0);
  });

  it("reads from the top where nothing was clicked, brackets as parentheses; the button pressed again stops", async () => {
    const person = userEvent.setup();
    open(() => json(200, info));
    await person.click(await screen.findByRole("button", { name: "Read aloud" }));
    await waitFor(() => expect(asked[0]).toEqual({ text: "Plan (draft).", language: "de" }));
    const bar = screen.getByRole("group", { name: "This note" });
    await person.click(within(bar).getByRole("button", { name: "Stop reading" }));
    expect(screen.queryByRole("region", { name: "Reading aloud" })).toBeNull();
    expect(within(bar).getByRole("button", { name: "Read aloud" })).toBeInTheDocument();
  });

  it("stops when Write mode is entered", async () => {
    const person = userEvent.setup();
    open(() => json(200, info));
    await person.click(await screen.findByRole("button", { name: "Read aloud" }));
    await screen.findByRole("region", { name: "Reading aloud" });
    await useEditor.getState().setMode("write");
    await waitFor(() => expect(screen.queryByRole("region", { name: "Reading aloud" })).toBeNull());
    expect(closed.count).toBeGreaterThan(0);
  });

  // Chris, 2026-12-08: a new note opens in Write mode, where the button was missing until Done.
  it("is offered in Write mode too: a press goes to Read mode and reads from the caret's block", async () => {
    const person = userEvent.setup();
    open(() => json(200, info));
    await screen.findByRole("button", { name: "Read aloud" });
    await useEditor.getState().setMode("write");
    const s = textSource(await screen.findByRole("textbox", { name: "Markdown source" }));
    s.setSelectionRange(source.indexOf("Second.") + 2, source.indexOf("Second.") + 2);
    await person.click(screen.getByRole("button", { name: "Read aloud" }));
    expect(await screen.findByRole("region", { name: "Reading aloud" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Markdown source" })).toBeNull();
    await waitFor(() => expect(asked).toEqual([{ text: "Second.", language: "de" }]));
  });

  it("reads the rows of the table being read on a click on it", async () => {
    const person = userEvent.setup();
    open(() => json(200, info), "| Name | Done |\n| - | - |\n| Ada | yes |\n");
    await person.click(await screen.findByRole("button", { name: "Read aloud" }));
    await waitFor(() => expect(asked.map((a) => a.text)).toEqual(["A table with 1 row and 2 columns: Name, Done."]));
    await person.click(screen.getByRole("cell", { name: "Ada" }));
    await waitFor(() => expect(asked.at(-1)?.text).toBe("Row 1: Name Ada, Done yes."));
    expect(closed.count).toBe(1);
  });
});
