// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDiscreet } from "../discreet/state";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { json, renderApp } from "../test/app";
import { bodiesOf, noteEntry, noteWithEntry } from "../test/calendar";
import type { HandoffView } from "./api";
import { closeHandoff, handoffState, openHandoff } from "./store";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  closeHandoff();
  useSession.getState().reset();
  useEditor.getState().reset();
  useDiscreet.getState().reset();
});

const PLAN = "/Work/Plan.md";

const view = (extra: Partial<HandoffView> = {}): HandoffView => ({ task: null, done: null, reply: null, requestedBy: null, doneBy: null, canWrite: true, ...extra });

/** Work's Plan open, its hand-off `handoff` as the server says; the writes answer with `after`. */
function withHandoff(handoff: HandoffView, content = "# Plan\n", after: HandoffView = view()) {
  const written = () => json(200, { path: PLAN, version: "v2", note: after });
  return noteWithEntry(PLAN, noteEntry(null), {
    "GET /api/vaults/Work/handoff": () => json(200, handoff),
    "POST /api/vaults/Work/handoff": written,
    "POST /api/vaults/Work/handoff/remove": written,
  }, "owner", content);
}

async function openFromMenu() {
  await userEvent.click(await screen.findByRole("button", { name: "Note actions" }));
  await userEvent.click(await screen.findByRole("menuitem", { name: "Hand to agent…" }));
}

describe("handoffState", () => {
  it("reads the hand-off from the frontmatter", () => {
    expect(handoffState(undefined)).toBe("none");
    expect(handoffState("# Plan\nhandoff: in the text\n")).toBe("none");
    expect(handoffState("---\ntitle: x\n---\n")).toBe("none");
    expect(handoffState("---\nhandoff: Tidy\n---\n")).toBe("open");
    expect(handoffState("---\nhandoff: Tidy\nhandoff_done: 2026-12-07\n---\n")).toBe("done");
    // A key without a value is no hand-off, as the server reads it.
    expect(handoffState("---\nhandoff:\n---\n")).toBe("none");
  });
});

describe("the hand-off dialog", () => {
  it("hands a note to the agent with its task", async () => {
    const fetch = withHandoff(view());
    renderApp(`/notes${PLAN}`);
    await openFromMenu();
    const dialog = await screen.findByRole("dialog", { name: "Hand to agent" });
    const task = within(dialog).getByRole("textbox", { name: "What should the agent do?" });
    expect(task).toHaveAccessibleDescription(/finds this note with its task/);
    const hand = within(dialog).getByRole("button", { name: "Hand to agent" });
    expect(hand).toBeDisabled();
    expect(within(dialog).queryByRole("button", { name: "Withdraw" })).not.toBeInTheDocument();
    await userEvent.type(task, "  Turn it into a checklist ");
    await userEvent.click(hand);

    await waitFor(async () => expect(await bodiesOf(fetch, "POST", "/api/vaults/Work/handoff")).toEqual([{ path: PLAN, task: "Turn it into a checklist" }]));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("shows who asked, and withdraws an open hand-off", async () => {
    const fetch = withHandoff(view({ task: "Tidy", requestedBy: { display: "ada", kind: "self", at: new Date(Date.now() - 2 * 3_600_000).toISOString(), own: true } }));
    renderApp(`/notes${PLAN}`);
    await openFromMenu();
    const dialog = await screen.findByRole("dialog", { name: "Handed to agent" });
    expect(within(dialog).getByRole("status")).toHaveTextContent("You handed it to the agent 2 hours ago. Waiting for the agent.");
    // The task as it is saves nothing new.
    expect(within(dialog).getByRole("button", { name: "Save task" })).toBeDisabled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Withdraw" }));

    await waitFor(async () => expect(await bodiesOf(fetch, "POST", "/api/vaults/Work/handoff/remove")).toEqual([{ path: PLAN }]));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("names another person's hand-off by the name the server gives", async () => {
    withHandoff(view({ task: "Tidy", requestedBy: { display: "Bob", kind: "user", at: new Date().toISOString(), own: false } }));
    renderApp(`/notes${PLAN}`);
    await openFromMenu();
    const dialog = await screen.findByRole("dialog", { name: "Handed to agent" });
    expect(within(dialog).getByRole("status")).toHaveTextContent(/^Bob handed it to the agent/);
    expect(within(dialog).getByRole("textbox", { name: "What should the agent do?" })).toHaveAccessibleDescription(/asks you before doing it/);
  });

  it("doesn't call a task the person's own that someone else set, though she wrote its line last", async () => {
    // ADR 0157: who asked is the newest writer of the line, while `own` says whether anyone else set or changed the task.
    withHandoff(view({ task: "Tidy", requestedBy: { display: "You", kind: "self", at: new Date().toISOString(), own: false } }));
    renderApp(`/notes${PLAN}`);
    await openFromMenu();
    const dialog = await screen.findByRole("dialog", { name: "Handed to agent" });
    const status = within(dialog).getByRole("status");
    expect(status).not.toHaveTextContent(/You handed/);
    expect(status).toHaveTextContent("Someone else in this vault set or changed this task.");
    const task = within(dialog).getByRole("textbox", { name: "What should the agent do?" });
    expect(task).not.toHaveAccessibleDescription(/your hand-offs/);
    expect(task).toHaveAccessibleDescription(/asks you before doing it/);
  });

  it("shows what the agent did and hands it off again", async () => {
    const fetch = withHandoff(
      view({
        task: "Tidy",
        done: "2026-12-07",
        reply: "Fixed the punctuation.",
        requestedBy: { display: "ada", kind: "self", at: "2026-12-07T09:00:00Z", own: true },
        doneBy: { display: "Claude", kind: "agent", at: "2026-12-07T10:00:00Z", own: true },
      }),
    );
    renderApp(`/notes${PLAN}`);
    await openFromMenu();
    const dialog = await screen.findByRole("dialog", { name: "Done by the agent" });
    const status = within(dialog).getByRole("status");
    expect(status).toHaveTextContent("Claude marked it done on 7 Dec 2026.");
    expect(status).toHaveTextContent("Fixed the punctuation.");
    expect(within(dialog).getByRole("button", { name: "Clear" })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Hand off again" }));

    await waitFor(async () => expect(await bodiesOf(fetch, "POST", "/api/vaults/Work/handoff")).toEqual([{ path: PLAN, task: "Tidy" }]));
  });

  it("only shows where the note can't be handed off", async () => {
    withHandoff(view({ task: "Tidy", canWrite: false }));
    renderApp(`/notes${PLAN}`);
    await screen.findByRole("heading", { name: "Plan" });
    act(() => openHandoff(PLAN));
    const dialog = await screen.findByRole("dialog", { name: "Handed to agent" });
    expect(within(dialog).queryByRole("textbox")).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Withdraw" })).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("takes a suggested task for a note without one, from anywhere", async () => {
    withHandoff(view());
    renderApp(`/notes${PLAN}`);
    await screen.findByRole("heading", { name: "Plan" });
    act(() => openHandoff(PLAN, "Clean up this dictated transcript"));
    const dialog = await screen.findByRole("dialog", { name: "Hand to agent" });
    expect(within(dialog).getByRole("textbox", { name: "What should the agent do?" })).toHaveValue("Clean up this dictated transcript");
  });

  it("marks the note bar's button while the note waits for the agent", async () => {
    withHandoff(view({ task: "Tidy" }), "---\nhandoff: Tidy\n---\n# Plan\n");
    renderApp(`/notes${PLAN}`);
    const button = await screen.findByRole("button", { name: "Handed to agent: waiting" });
    expect(button).toHaveClass("text-accent-text");
    await userEvent.click(button);
    expect(await screen.findByRole("dialog", { name: "Handed to agent" })).toBeInTheDocument();
  });
});
