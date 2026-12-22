// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, noContent, renderApp, user } from "../test/app";
import type { Job } from "./api";

const job = (over: Partial<Job>): Job => ({ kind: "semantic-search", vault: "Work", state: "running", left: null, total: null, needsYou: false, ...over });

/** The app over a server that lists `jobs()`, asked anew each time. */
function api(jobs: () => Job[], more: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 3 }]),
    "GET /api/calendar/whats-on": () => json(200, { items: [], count: 0, overdue: false, vaults: [], couldntRead: 0, couldntReadVaults: [], today: "2026-12-22" }),
    "GET /api/callouts": () => json(200, { callouts: [], near: [], types: {}, more: 0 }),
    "GET /api/publications": () => json(200, []),
    "GET /api/vaults/Work/tree": () => json(200, { root: { name: "Work", path: "/Work", folders: [], notes: [] } }),
    "GET /api/jobs": () => json(200, { jobs: jobs() }),
    ...more,
  });
}

function wide(desktop: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: desktop && query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {} }));
}

beforeEach(() => wide(true));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const section = (name: string) => screen.findByRole("region", { name });

describe("Me › Background jobs", () => {
  it("sorts the jobs by what they ask of her, each with its figure, bar and reason", async () => {
    api(() => [
      job({ kind: "drive-index", vault: "Cloud", state: "failed", reason: "unauthorised", needsYou: true }),
      job({ left: 312, total: 1204 }),
      job({ kind: "drive-index", vault: "NAS", left: 892, total: 1204, reason: "rate" }),
      job({ kind: "pdf-text", state: "waiting", left: 2, reason: "sidecar-down" }),
      job({ kind: "re-encryption", vault: "Diary", state: "waiting" }),
      job({ vault: "Home", state: "paused", left: 3, total: 643, reason: "budget", until: "2027-01-01" }),
    ]);
    renderApp("/me/jobs");

    expect((await section("Needs you")).textContent).toContain("Indexing a driveCloudThe drive's server refused the password, so this drive is no longer checked.");
    const running = within(await section("Running"));
    expect(running.getByText("312 left")).toBeInTheDocument();
    expect(running.getByText("312 of 1,204")).toBeInTheDocument();
    expect(running.getByText("It goes on slowly, because this server limits the tokens per minute.")).toBeInTheDocument();
    const bar = running.getByRole("progressbar", { name: "Semantic search, Work" });
    expect([bar.getAttribute("aria-valuenow"), bar.getAttribute("aria-valuemax")]).toEqual(["892", "1204"]);
    const waiting = within(await section("Waiting"));
    expect(waiting.getByText("The PDF reader doesn't answer. It goes on by itself once it does.")).toBeInTheDocument();
    expect(waiting.getByText("It waits for its turn.")).toBeInTheDocument();
    expect(waiting.queryByRole("progressbar")).toBeNull();
    expect((await section("Paused")).textContent).toContain("It goes on by itself on 1 January");
  });

  it("says so when nothing runs", async () => {
    api(() => []);
    renderApp("/me/jobs");
    expect(await screen.findByText("Nothing is running")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /in the background/ })).toBeNull();
  });

  it("shows the files behind a job only when asked, what is worked on first", async () => {
    const fetch = api(() => [job({ left: 60, total: 90 })], {
      "GET /api/jobs/semantic-search/Work/files": () => json(200, { now: ["Projects/Roof.md"], next: ["Books/Dune.md"], more: 58 }),
    });
    renderApp("/me/jobs");
    const show = await screen.findByRole("button", { name: "Show the queue" });
    expect(fetch.mock.calls.some(([r]) => r.url.includes("/api/jobs/"))).toBe(false);

    await userEvent.click(show);

    const running = within(await section("Running"));
    expect((await running.findByText(/Roof\.md/)).textContent).toBe("Projects/Roof.md · now");
    expect(running.getByText("Books/Dune.md")).toBeInTheDocument();
    expect(running.getByText("and 58 more")).toBeInTheDocument();
    await userEvent.click(running.getByRole("button", { name: "Hide the files" }));
    expect(running.queryByText("Books/Dune.md")).toBeNull();
  });

  it("tries what failed again", async () => {
    let jobs = [job({ state: "failed", left: 1, needsYou: true })];
    const asked: string[] = [];
    api(() => jobs, {
      "GET /api/jobs/semantic-search/Work/files": (r) => {
        asked.push(new URL(r.url).search);
        return json(200, { now: [], next: ["bad.md"], more: 0 });
      },
      "POST /api/jobs/semantic-search/Work/retry": () => {
        jobs = [];
        return noContent();
      },
    });
    renderApp("/me/jobs");
    const needs = within(await section("Needs you"));
    expect(needs.getByText("Files that couldn't be indexed: 1. They are found by their words only.")).toBeInTheDocument();
    await userEvent.click(needs.getByRole("button", { name: "Show which" }));
    expect(await needs.findByText("bad.md")).toBeInTheDocument();
    expect(asked).toEqual(["?failed=true"]);

    await userEvent.click(needs.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Nothing is running")).toBeInTheDocument();
  });

  it("shows a PDF being turned into notes by its pages, and its draft to review", async () => {
    api(() => [
      job({ kind: "pdf-notes", id: "a", path: "Manuals/Pump.pdf", left: 18, total: 86 }),
      job({ kind: "pdf-notes", id: "b", path: "Lease.pdf", state: "done", needsYou: true, result: { kind: "draft", url: "/drafts/b" } }),
    ]);
    renderApp("/me/jobs");
    const running = within(await section("Running"));
    expect(running.getByText("Manuals/Pump.pdf · Work")).toBeInTheDocument();
    expect(running.getByText("Page 68 of 86")).toBeInTheDocument();
    expect(within(await section("Needs you")).getByRole("link", { name: "Review the draft" })).toHaveAttribute("href", "/drafts/b");
  });
});

describe("the sidebar's line", () => {
  it("is there while something runs or needs her, not for a paused job", async () => {
    let jobs: Job[] = [job({ left: 3, total: 9 }), job({ kind: "pdf-text", state: "waiting", left: 1 }), job({ vault: "Home", state: "paused", reason: "budget" })];
    api(() => jobs);
    renderApp("/");
    const line = await screen.findByRole("link", { name: /Working in the background/ });
    expect(line).toHaveAttribute("href", "/me/jobs");
    expect(line.textContent).toBe("Working in the background2");

    cleanup();
    jobs = [job({ state: "failed", left: 1, needsYou: true }), job({ left: 3, total: 9 })];
    renderApp("/");
    expect(await screen.findByRole("link", { name: "1 background job needs you" })).toBeInTheDocument();

    cleanup();
    jobs = [job({ vault: "Home", state: "paused", reason: "budget" })];
    const fetch = api(() => jobs);
    renderApp("/");
    await waitFor(() => expect(fetch.mock.calls.some(([r]) => new URL(r.url).pathname === "/api/jobs")).toBe(true));
    await screen.findByRole("link", { name: "Recent changes" });
    expect(screen.queryByRole("link", { name: /background/ })).toBeNull();
  });

  it("is a dot on the closed section's header on a phone", async () => {
    wide(false);
    api(() => [job({ left: 3, total: 9 })]);
    renderApp("/");
    await userEvent.click(await screen.findByRole("button", { name: "Open file tree" }));
    expect(await screen.findByRole("button", { name: /Me & settings.*Working in the background/ })).toHaveAttribute("aria-expanded", "false");
  });
});
