// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

const events = [
  { kind: "role-changed", at: daysAgo(3), text: "“Alice” changed your role to write.", role: "write", vault: "Garten" },
  { kind: "membership-removed", at: daysAgo(40), text: "“Alice” removed you from a vault shared with you.", role: null, vault: null },
  // Now, not minutes ago: just after midnight those fall under Yesterday.
  { kind: "invitation-accepted", at: hoursAgo(0), text: "Bob accepted the invitation.", role: null, vault: "Work" },
  { kind: "membership-left", at: daysAgo(10), text: "Carol left Work.", role: null, vault: "Work" },
];

function api(feed: unknown[] = events) {
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, ["Garten", "Work"].map((name) => ({ name, notes: 3, embeddings: "internal", canWrite: true, level: "owner" }))),
    "GET /api/vault-events": () => json(200, feed),
    "GET /api/vaults/Work/trash": () => json(200, { retentionDays: 30, notes: [] }),
    "GET /api/account/preferences": () => json(200, { askPasswordForDownloads: true }),
  });
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {} }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const rows = (list: HTMLElement) => within(list).getAllByRole("listitem").map((li) => li.getAttribute("aria-label"));

describe("Me › Access history (UX package spec §11.6)", () => {
  it("lists every access event, newest first, under time headers, each with its vault and time", async () => {
    api();
    renderApp("/me/access-history");
    const list = await screen.findByRole("region", { name: "Access history" });
    await within(list).findByRole("listitem", { name: "Bob accepted the invitation." });
    expect(rows(list)).toEqual([
      "Bob accepted the invitation.",
      "“Alice” changed your role to write.",
      "Carol left Work.",
      "“Alice” removed you from a vault shared with you.",
    ]);
    expect(within(list).getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual(expect.arrayContaining(["Today", "Last week", "Last month", "Older"]));
    expect(within(list).getByRole("listitem", { name: "“Alice” changed your role to write." })).toHaveTextContent(`Garten · ${new Date(events[0]!.at).toLocaleDateString("en-GB", { dateStyle: "medium" })}`);
    // A vault she no longer has: the server names none.
    expect(within(list).getByRole("listitem", { name: "“Alice” removed you from a vault shared with you." })).toHaveTextContent("No longer shared with you");
  });

  it("narrows to one vault with its chip; no chip for a vault she no longer has", async () => {
    api();
    renderApp("/me/access-history");
    const chips = await screen.findByRole("group", { name: "Vaults" });
    expect(within(chips).getAllByRole("button").map((b) => b.textContent)).toEqual(["All vaults", "Garten", "Work"]);
    expect(within(chips).getByRole("button", { name: "All vaults" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(within(chips).getByRole("button", { name: "Work" }));
    expect(rows(screen.getByRole("region", { name: "Access history" }))).toEqual(["Bob accepted the invitation.", "Carol left Work."]);
    await userEvent.click(within(chips).getByRole("button", { name: "Work" }));
    expect(rows(screen.getByRole("region", { name: "Access history" }))).toHaveLength(4);
  });

  it("offers no vault chips while one vault has events", async () => {
    api(events.filter((e) => e.vault === "Work"));
    renderApp("/me/access-history");
    await screen.findByRole("listitem", { name: "Carol left Work." });
    expect(screen.queryByRole("group", { name: "Vaults" })).not.toBeInTheDocument();
  });

  it("says what would appear when there is nothing yet", async () => {
    api([]);
    renderApp("/me/access-history");
    expect(await screen.findByText("Who joins, leaves or changes role in a shared vault appears here.")).toBeInTheDocument();
  });

  it("is the Me window's fourth tab", async () => {
    api();
    renderApp("/me/access-history");
    const nav = within(await screen.findByRole("dialog", { name: "Me" })).getByRole("navigation", { name: "Me" });
    expect(within(nav).getByRole("link", { name: "Access history" })).toHaveAttribute("aria-current", "page");
  });
});

describe("the History hub's Access tab", () => {
  it("is the Me window's list for the hub's vault alone, without its name on every row", async () => {
    api();
    renderApp("/history/Work/access");
    const window = await screen.findByRole("dialog", { name: /History · Work/ });
    const nav = within(window).getByRole("navigation", { name: "History · Work" });
    expect(within(nav).getByRole("link", { name: "Access" })).toHaveAttribute("aria-current", "page");
    const list = await within(window).findByRole("region", { name: "Access" });
    await within(list).findByRole("listitem", { name: "Carol left Work." });
    expect(rows(list)).toEqual(["Bob accepted the invitation.", "Carol left Work."]);
    expect(within(list).getByRole("listitem", { name: "Carol left Work." })).not.toHaveTextContent("Work ·");
    expect(within(window).queryByRole("group", { name: "Vaults" })).not.toBeInTheDocument();
  });

  it("names the vault when there is nothing yet", async () => {
    api([]);
    renderApp("/history/Work/access");
    expect(await screen.findByText("Who joins, leaves or changes role in Work appears here.")).toBeInTheDocument();
  });
});
