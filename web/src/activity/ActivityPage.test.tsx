// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";
import { niceMax } from "./ActivityChart";
import type { ActivityView } from "./api";

const days = (counts: [number, number, number][]) =>
  counts.map(([you, others, agents], i) => ({ day: `2026-12-0${i + 1}`, you, others, agents }));

const view: ActivityView = {
  days: 3,
  vaults: [
    { name: "Home", days: days([[1, 0, 0], [0, 0, 0], [2, 0, 4]]) },
    { name: "Work", days: days([[0, 3, 0], [0, 0, 0], [1, 1, 1]]) },
  ],
};

function api() {
  const asked: URLSearchParams[] = [];
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Home", notes: 1 }, { name: "Work", notes: 1 }]),
    "GET /api/calendar/whats-on": () => json(200, { items: [], count: 0, overdue: false, vaults: [], couldntRead: 0, couldntReadVaults: [], today: "2026-12-03" }),
    "GET /api/callouts": () => json(200, { callouts: [], near: [], types: {}, more: 0 }),
    "GET /api/publications": () => json(200, []),
    "GET /api/write-activity": (r) => {
      asked.push(new URL(r.url).searchParams);
      return json(200, view);
    },
  });
  return asked;
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {} }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const legend = async () => (await screen.findByRole("list", { name: "Legend" })).textContent;

describe("Me › Activity", () => {
  it("adds up every vault, in the browser's zone, with a chip to narrow it to one", async () => {
    const asked = api();
    renderApp("/me/activity");
    expect(await legend()).toBe("You4Other people4Agents5");
    expect(asked[0].get("zone")).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(asked[0].has("vault")).toBe(false);

    await userEvent.click(within(screen.getByRole("group", { name: "Vaults" })).getByRole("button", { name: "Work" }));
    expect(await legend()).toBe("You1Other people4Agents1");
    await userEvent.click(within(screen.getByRole("group", { name: "Vaults" })).getByRole("button", { name: "All vaults" }));
    expect(await legend()).toBe("You4Other people4Agents5");
  });

  it("names today's counts, and another day's as the arrow keys reach it", async () => {
    api();
    renderApp("/me/activity");
    await legend();
    expect(screen.getByText("Thu 3 Dec: You 3 · Other people 1 · Agents 5")).toBeInTheDocument();
    const chart = screen.getByRole("group", { name: /Writes per day/ });
    fireEvent.keyDown(chart, { key: "Home" });
    expect(screen.getByText("Tue 1 Dec: You 1 · Other people 3 · Agents 0")).toBeInTheDocument();
    // Every day says its counts to a screen reader.
    expect(within(chart).getAllByRole("listitem").map((li) => li.getAttribute("aria-label"))).toEqual([
      "Tue 1 Dec: You 1 · Other people 3 · Agents 0",
      "Wed 2 Dec: You 0 · Other people 0 · Agents 0",
      "Thu 3 Dec: You 3 · Other people 1 · Agents 5",
    ]);
  });
});

describe("the chart's axis", () => {
  it("tops out at 1, 2 or 5 times a power of ten", () => {
    expect([0, 3, 6, 11, 21, 99, 101, 501].map(niceMax)).toEqual([5, 5, 10, 20, 50, 100, 200, 1000]);
  });
});
