// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

vi.mock("../voice/player", () => ({
  Player: class {
    now = 0;
    analyser = undefined;
    enqueue() {
      return new Promise(() => {});
    }
    pause() {}
    resume() {}
    close() {}
  },
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  useSession.getState().reset();
  useEditor.getState().reset();
  delete (document as { fullscreenElement?: unknown }).fullscreenElement;
});

const PLAN = "/Work/plan.md";
const ROAD = "/Work/road.md";
const plan = ["---", "status: draft", "---", "# Plan", "", "See [[road]].", "", "## Steps", "", "First."].join("\n");
const info = { host: "api.elevenlabs.io", ttsModel: "eleven_v4_turbo", sttModel: "scribe_v3_live", defaultVoice: "v1", byok: false, ready: true, last4: null, zeroRetention: false, region: "default", usage: null, read: true, dictate: true, page: null };

function open(voice = false) {
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 2 }]),
    "GET /api/vaults/Work/tree": () =>
      json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [{ name: "plan.md", path: PLAN, size: 1 }, { name: "road.md", path: ROAD, size: 1 }] } }),
    [`GET /api/notes${PLAN}`]: () => json(200, { path: PLAN, content: plan, version: "v1", lastWriter: "ada", lastWriteAt: "2026-12-07T09:00:00Z" }),
    [`GET /api/notes${ROAD}`]: () => json(200, { path: ROAD, content: "# Road\n\nAhead.\n", version: "v1", lastWriter: "ada", lastWriteAt: "2026-12-07T09:00:00Z" }),
    [`GET /api/links${PLAN}`]: () => json(200, [{ line: 6, raw: "[[road]]", target: "road", kind: "note", path: ROAD, candidates: [] }]),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, [{ path: ROAD, line: 3, text: "See [[plan]]", ambiguous: false }]),
    "GET /api/changes": () => json(200, []),
    "GET /api/voice": () => (voice ? json(200, info) : json(404, { error: "This server doesn't offer voice." })),
    "GET /api/voice/voices": () => json(200, { voices: [{ id: "v1", name: "Ada", language: "en", category: "premade", gender: "female", description: "" }], hidden: 0 }),
  });
  return renderApp(`/notes${PLAN}`);
}

const requestFullscreen = vi.fn(() => Promise.resolve());
document.documentElement.requestFullscreen = requestFullscreen;

async function enter() {
  const person = userEvent.setup();
  await screen.findByRole("heading", { name: "Plan" });
  await person.click(within(screen.getByRole("group", { name: "This note" })).getByRole("button", { name: "Zen mode" }));
  return { person, zen: screen.getByRole("dialog", { name: "Zen mode" }) };
}

describe("Zen mode", () => {
  it("is offered in the note bar in Read mode, not in Write mode", async () => {
    open();
    expect(await screen.findByRole("button", { name: "Zen mode" })).toBeInTheDocument();
    await act(() => useEditor.getState().setMode("write"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Zen mode" })).toBeNull());
  });

  it("shows the note alone, full screen: no properties, no backlinks, the controls in a bar", async () => {
    open();
    await screen.findByRole("region", { name: "Linked from" });
    expect(screen.getByText("draft")).toBeInTheDocument();
    requestFullscreen.mockClear();
    const { zen } = await enter();
    expect(requestFullscreen).toHaveBeenCalledOnce();
    expect(within(zen).getByRole("heading", { name: "Plan" })).toBeInTheDocument();
    expect(within(zen).getByText("First.")).toBeInTheDocument();
    expect(screen.queryByText("draft")).toBeNull();
    expect(screen.queryByRole("region", { name: "Linked from" })).toBeNull();
    const bar = within(zen).getByRole("toolbar", { name: "Zen mode" });
    expect(within(bar).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Back", "Forward", "Outline", "Leave zen mode"]);
  });

  it("ends with Escape, with its button, and when full screen ends", async () => {
    open();
    let { person } = await enter();
    await person.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Zen mode" })).toBeNull();
    expect(screen.getByText("draft")).toBeInTheDocument();

    ({ person } = await enter());
    await person.click(screen.getByRole("button", { name: "Leave zen mode" }));
    expect(screen.queryByRole("dialog", { name: "Zen mode" })).toBeNull();

    await enter();
    Object.defineProperty(document, "fullscreenElement", { configurable: true, value: document.documentElement });
    act(() => void document.dispatchEvent(new Event("fullscreenchange")));
    Object.defineProperty(document, "fullscreenElement", { configurable: true, value: null });
    act(() => void document.dispatchEvent(new Event("fullscreenchange")));
    expect(screen.queryByRole("dialog", { name: "Zen mode" })).toBeNull();
  });

  it("stays on through a link, and Back and Forward go through the notes read", async () => {
    open();
    const { person, zen } = await enter();
    expect(within(zen).getByRole("button", { name: "Back" })).toBeDisabled();
    await person.click(within(zen).getByRole("link", { name: "road" }));
    expect(await within(screen.getByRole("dialog", { name: "Zen mode" })).findByRole("heading", { name: "Road" })).toBeInTheDocument();
    await person.click(screen.getByRole("button", { name: "Back" }));
    expect(await within(screen.getByRole("dialog", { name: "Zen mode" })).findByRole("heading", { name: "Plan" })).toBeInTheDocument();
    await person.click(screen.getByRole("button", { name: "Forward" }));
    expect(await within(screen.getByRole("dialog", { name: "Zen mode" })).findByRole("heading", { name: "Road" })).toBeInTheDocument();
  });

  it("opens the outline from its bar", async () => {
    open();
    const { person, zen } = await enter();
    await person.click(within(zen).getByRole("button", { name: "Outline" }));
    const outline = await screen.findByRole("dialog", { name: "Outline" });
    expect(within(outline).getByRole("button", { name: "Steps" })).toBeInTheDocument();
  });

  it("reads aloud from its bar, where voice is offered, the button a stop button meanwhile", async () => {
    open(true);
    await screen.findByRole("button", { name: "Read aloud" });
    const { person, zen } = await enter();
    const bar = within(zen).getByRole("toolbar", { name: "Zen mode" });
    await person.click(within(bar).getByRole("button", { name: "Read aloud" }));
    expect(await within(bar).findByRole("button", { name: "Stop reading" })).toBeInTheDocument();
  });

  it("fades its bar after a few still seconds and brings it back on a move", async () => {
    open();
    const { zen } = await enter();
    vi.useFakeTimers();
    const bar = within(zen).getByRole("toolbar", { name: "Zen mode" });
    fireEvent.pointerMove(zen);
    act(() => void vi.advanceTimersByTime(2900));
    expect(bar).not.toHaveAttribute("data-faded");
    act(() => void vi.advanceTimersByTime(100));
    expect(bar).toHaveAttribute("data-faded");
    fireEvent.pointerMove(zen);
    expect(bar).not.toHaveAttribute("data-faded");
  });
});
