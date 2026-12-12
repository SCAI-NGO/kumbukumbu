// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, navigateAway, renderApp, user } from "../test/app";
import { bodiesOf, entryView, openTask, writtenView } from "../test/calendar";
import { FakeSocket } from "../test/socket";
import type { EntryView, WhatsOnView } from "./api";
import { cameFromOf } from "./backLink";

beforeEach(() => {
  FakeSocket.all = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {} }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const certificate = openTask("Certificate", { when: "2026-10-23", state: "overdue", span: "3 weeks", firstDay: "2026-10-23", lastDay: "2026-10-23" });
const trip = entryView("Trip", { path: "/Home/Trip.md", vault: "Home", when: "2026-11-12", until: "2026-11-20", state: "ongoing", span: "until Fri", spans: true, lastDay: "2026-11-20" });
const dentist = entryView("Zahnarzt", { when: "2026-11-20T14:00", time: "14:00", state: "upcoming", span: "in 7 days", firstDay: "2026-11-20", lastDay: "2026-11-20" });

const whatsOn = (items: EntryView[], extra: Partial<WhatsOnView> = {}): WhatsOnView => ({
  items,
  count: items.length,
  overdue: items.some((i) => i.state === "overdue"),
  vaults: [],
  couldntRead: 0,
  couldntReadVaults: [],
  // A Thursday: Friday is tomorrow, the weekend later this week, the 20th later.
  today: "2026-11-12",
  ...extra,
});

const vault = (name: string, level = "owner") => ({ name, notes: 4, embeddings: "internal", canWrite: level !== "read", level });

/** What's on answers `view`, and `count` for the badge (by default the same, without the items). */
function api(view: WhatsOnView | (() => WhatsOnView), extra: Parameters<typeof fakeApi>[0] = {}, vaults = [vault("Work"), vault("Home")]) {
  const answer = () => (typeof view === "function" ? view() : view);
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, vaults),
    "GET /api/calendar/whats-on": (r) => (new URL(r.url).searchParams.get("count") === "true" ? json(200, { ...answer(), items: [] }) : json(200, answer())),
    // The notes behind the window.
    "GET /api/vaults/*": (r) => {
      const [, , , name, what] = new URL(r.url).pathname.split("/").map(decodeURIComponent);
      if (what === "publications") return json(200, { publications: [], unpublishable: [] });
      return json(200, { damaged: 0, root: { name, path: `/${name}`, folders: [], notes: [] } });
    },
    "GET /api/notes/*": (r) => json(200, { path: decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length)), content: "Text.", version: "v1", lastWriter: "Bob", lastWriteAt: new Date().toISOString() }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/embeddings": () => json(200, []),
    ...extra,
  });
}

const page = () => screen.findByRole("dialog", { name: "Me" });

describe("What's on", () => {
  it("lists what's on with vault and span", async () => {
    api(whatsOn([certificate, trip, dentist]));
    renderApp("/me/whats-on");
    await page();
    const items = await within(await page()).findAllByRole("listitem");
    expect(items.map((i) => within(i).getByRole("link").textContent)).toEqual(["Certificate", "Trip", "Zahnarzt"]);
    const [first, second, third] = items;
    expect(within(first).getByRole("link", { name: "Certificate" })).toHaveAttribute("href", "/notes/Work/Certificate.md");
    expect(first).toHaveTextContent("Work");
    expect(first).toHaveTextContent("To do");
    // Overdue is said calmly: the word and its span in the warning colour beside an icon, never a red box.
    const overdue = within(first).getByText("overdue · 3 weeks");
    expect(overdue.closest(".text-warning")).not.toBeNull();
    expect((await page()).querySelector('[class*="bg-red"], [class*="bg-warning"]')).toBeNull();
    expect(second).toHaveTextContent("Home");
    expect(second).toHaveTextContent("ongoing · until Fri");
    expect(third).toHaveTextContent("upcoming · in 7 days");
    // An open to-do has ✓ and Later; a note given a day only its title.
    expect(within(first).getByRole("checkbox", { name: "To do: Certificate" })).toBeInTheDocument();
    expect(within(first).getByRole("button", { name: "Later: Certificate" })).toBeInTheDocument();
    expect(within(third).queryByRole("button")).toBeNull();
    expect(document.body.textContent).not.toMatch(/problem/i);
  });

  it("gives the list the window's width, so a title wraps by words, not one character a line", async () => {
    api(whatsOn([dentist]));
    renderApp("/me/whats-on");
    const list = await within(await page()).findByRole("list");
    // jsdom lays nothing out, so the classes stand in for the layout. Its items once were size containers, which add no
    // width of their own: under the window's flex column with auto margins, a list without a width shrank to nothing.
    // On ListView (UX package §11.12) the list's own region sits in the column that must keep the window's width.
    expect(list.closest("section")!.parentElement).toHaveClass("w-full");
    expect(within(list).getByRole("link", { name: "Zahnarzt" })).toHaveClass("min-w-0", "break-words");
    expect(within(list).getByRole("link", { name: "Zahnarzt" })).not.toHaveClass("truncate");
  });

  it("groups the agenda by day: Overdue in red and only when there is any, Today, Tomorrow, Later this week, Later", async () => {
    const lunch = entryView("Lunch", { when: "2026-11-13T12:00", time: "12:00", state: "upcoming", span: "in 1 day", firstDay: "2026-11-13", lastDay: "2026-11-13" });
    const hike = entryView("Hike", { when: "2026-11-14", state: "upcoming", span: "in 2 days", firstDay: "2026-11-14", lastDay: "2026-11-14" });
    api(whatsOn([certificate, trip, lunch, hike, dentist]));
    renderApp("/me/whats-on");
    const dialog = await page();
    await within(dialog).findByRole("link", { name: "Zahnarzt" });
    expect(within(dialog).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Overdue", "Today", "Tomorrow", "Later this week", "Later"]);
    expect(within(dialog).getByRole("heading", { level: 3, name: "Overdue" }).querySelector(".text-danger")).not.toBeNull();
    const names = (group: string) => within(within(dialog).getByRole("group", { name: group })).getAllByRole("listitem").map((i) => i.getAttribute("aria-label"));
    expect(names("Today")).toEqual(["Trip"]);
    expect(names("Tomorrow")).toEqual(["Lunch"]);
    expect(names("Later this week")).toEqual(["Hike"]);
    expect(names("Later")).toEqual(["Zahnarzt"]);
  });

  it("has no Overdue header when nothing is overdue", async () => {
    api(whatsOn([trip]));
    renderApp("/me/whats-on");
    const dialog = await page();
    await within(dialog).findByRole("link", { name: "Trip" });
    expect(within(dialog).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Today"]);
  });

  it("says when tomorrow is a day off in the person's week", async () => {
    const lunch = entryView("Lunch", { when: "2026-11-13", state: "upcoming", span: "in 1 day", firstDay: "2026-11-13", lastDay: "2026-11-13" });
    api(whatsOn([lunch]), {
      "GET /api/account/calendar": () => json(200, { zone: "Europe/Vienna", serverZone: "UTC", days: ["workday", "workday", "workday", "workday", "off", "off", "off"] }),
    });
    renderApp("/me/whats-on");
    expect(await within(await page()).findByRole("heading", { level: 3, name: "Tomorrow · Day off" })).toBeInTheDocument();
  });

  it("heads the agenda with the day and a way to the calendar", async () => {
    api(whatsOn([trip]));
    renderApp("/me/whats-on");
    const dialog = await page();
    expect(await within(dialog).findByRole("heading", { level: 2, name: "What's on 1" })).toBeInTheDocument();
    expect(within(dialog).getByText("Thursday, 12 November")).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Open calendar" })).toHaveAttribute("href", "/calendar/Work");
  });

  it("shows a row's time, its vault's bar, the folder and tags, and a pill for a to-do", async () => {
    const report = openTask("Report", { path: "/Work/Projects/Report.md", when: "2026-11-12", state: "ongoing", firstDay: "2026-11-12", lastDay: "2026-11-12", tags: ["kumbu", "work/report"] });
    const hike = entryView("Hike", { when: "2026-11-14T09:30", time: "09:30", state: "upcoming", firstDay: "2026-11-14", lastDay: "2026-11-14" });
    api(whatsOn([report, trip, hike, dentist]));
    renderApp("/me/whats-on");
    const dialog = await page();
    const row = await within(dialog).findByRole("listitem", { name: "Report" });
    expect(within(row).getByText("all day")).toHaveClass("font-mono");
    expect(within(row).getByText("Work / Projects · #kumbu #work/report")).toBeInTheDocument();
    expect(within(row).getByText("task")).toBeInTheDocument();
    expect(within(within(dialog).getByRole("listitem", { name: "Trip" })).queryByText("task")).not.toBeInTheDocument();
    // The vault's bar is a colour of its own: Work's and Home's differ, and the vault is named in words beside it.
    const bar = (name: string) => within(dialog).getByRole("listitem", { name }).querySelector("[data-vault-bar]")!.className;
    expect(bar("Report")).not.toEqual(bar("Trip"));
    expect(within(within(dialog).getByRole("listitem", { name: "Hike" })).getByText("Sat 09:30")).toHaveClass("font-mono");
    expect(within(within(dialog).getByRole("listitem", { name: "Zahnarzt" })).getByText("Fri 20 14:00")).toHaveClass("font-mono");
  });

  it("offers the tags of what's on as chips in place of the tag field, and a search", async () => {
    const report = entryView("Report", { tags: ["kumbu"] });
    api(whatsOn([report, trip]));
    renderApp("/me/whats-on");
    const dialog = await page();
    await within(dialog).findByRole("link", { name: "Report" });
    expect(within(dialog).queryByRole("search", { name: "Tag filter" })).not.toBeInTheDocument();
    const rows = () => within(dialog).getAllByRole("listitem").map((i) => i.getAttribute("aria-label"));
    await userEvent.click(within(dialog).getByRole("button", { name: "#kumbu 1" }));
    expect(rows()).toEqual(["Report"]);
    await userEvent.click(within(dialog).getByRole("button", { name: "#kumbu 1" }));
    await userEvent.type(within(dialog).getByRole("searchbox", { name: "Search entries" }), "tri");
    expect(rows()).toEqual(["Trip"]);
  });

  it("an appointment before its time reads today and the time", async () => {
    const call = entryView("Call", { when: "2026-11-13T14:00", until: "2026-11-13T15:00", time: "14:00", state: "ongoing", span: "14:00", beforeTime: true, firstDay: "2026-11-13", lastDay: "2026-11-13" });
    const meeting = entryView("Meeting", { when: "2026-11-13T09:00", until: "2026-11-13T15:00", time: "09:00", state: "ongoing", span: "until 15:00", firstDay: "2026-11-13", lastDay: "2026-11-13" });
    api(whatsOn([call, meeting]));
    renderApp("/me/whats-on");
    await page();
    const [first, second] = await within(await page()).findAllByRole("listitem");
    expect(within(first).getByText("today · 14:00")).toBeInTheDocument();
    expect(first).not.toHaveTextContent("ongoing");
    // Within its window it is ongoing until its end.
    expect(within(second).getByText("ongoing · until 15:00")).toBeInTheDocument();
  });

  it("closes an open to-do at once and asks again", async () => {
    let closed = false;
    const fetch = api(() => whatsOn(closed ? [dentist] : [certificate, dentist]), {
      "POST /api/vaults/Work/calendar/close": () => {
        closed = true;
        return json(200, writtenView(certificate.path, { ...certificate, task: "closed", state: "done" }));
      },
    });
    renderApp("/me/whats-on");
    await page();
    await userEvent.click(await screen.findByRole("checkbox", { name: "To do: Certificate" }));
    expect(await bodiesOf(fetch, "POST", "/api/vaults/Work/calendar/close")).toEqual([{ path: certificate.path }]);
    expect(await screen.findByRole("status", { name: "Closed" })).toHaveTextContent("Closed · Undo · Add a reason");
    await waitFor(() => expect(screen.queryByRole("link", { name: "Certificate" })).not.toBeInTheDocument());
  });

  it("a read-only member has no tick or Later in a vault shared with her", async () => {
    api(whatsOn([openTask("Certificate", { path: "/Home/Certificate.md", vault: "Home" })]), {}, [vault("Work"), vault("Home", "read")]);
    renderApp("/me/whats-on");
    await page();
    await screen.findByRole("link", { name: "Certificate" });
    await waitFor(() => expect(screen.queryByRole("checkbox", { name: "To do: Certificate" })).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Later: Certificate" })).not.toBeInTheDocument();
  });

  it("says Nothing on. Enjoy it.", async () => {
    api(whatsOn([]));
    renderApp("/me/whats-on");
    await page();
    expect(await screen.findByText("Nothing on. Enjoy it.")).toBeInTheDocument();
    expect(within(await page()).queryByRole("list")).not.toBeInTheDocument();
  });

  it("names the dates it couldn't read at the bottom, with a link to them", async () => {
    api(whatsOn([dentist], { couldntRead: 2, couldntReadVaults: ["Home", "Work"] }));
    renderApp("/me/whats-on");
    await page();
    const link = await screen.findByRole("link", { name: "2 dates I couldn't read" });
    expect(link).toHaveAttribute("href", "/calendar/Home#couldnt-read");
    expect(link).toHaveClass("min-h-12");
    expect(document.body.textContent).not.toMatch(/problem/i);
  });

  it("one date it couldn't read is one", async () => {
    api(whatsOn([], { couldntRead: 1, couldntReadVaults: ["Work"] }));
    renderApp("/me/whats-on");
    await page();
    expect(await screen.findByRole("link", { name: "1 date I couldn't read" })).toHaveAttribute("href", "/calendar/Work#couldnt-read");
  });

  it("says nothing of dates it couldn't read when there are none", async () => {
    api(whatsOn([dentist]));
    renderApp("/me/whats-on");
    await page();
    await screen.findByRole("link", { name: "Zahnarzt" });
    expect(screen.queryByText(/couldn't read/)).not.toBeInTheDocument();
  });

  it("opens an entry's note with the way back to What's on", async () => {
    api(whatsOn([certificate, trip]));
    const router = renderApp("/me/whats-on");
    await page();
    await userEvent.click(await screen.findByRole("link", { name: "Trip" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Home/Trip.md"));
    expect(cameFromOf(router.state.location.state, "/Home/Trip.md")).toEqual({ label: "What's on", to: "/me/whats-on" });
  });

  it("says how Later gave more time, and Undo gives back the old end", async () => {
    const report = openTask("Report", { when: "2026-11-09", until: "2026-11-13", state: "ongoing", firstDay: "2026-11-09", lastDay: "2026-11-13", spans: true });
    const fetch = api(whatsOn([report]), {
      "POST /api/vaults/Work/calendar/later": () => json(200, writtenView(report.path, { ...report, until: "2026-11-20", lastDay: "2026-11-20" })),
      "POST /api/vaults/Work/calendar/set": () => json(200, writtenView(report.path, report, "v3")),
    });
    renderApp("/me/whats-on");
    await page();
    await userEvent.click(await screen.findByRole("button", { name: "Later: Report" }));
    await userEvent.click(within(screen.getByRole("group", { name: "More time" })).getByRole("menuitem", { name: "+1 week" }));
    const toast = await screen.findByRole("status", { name: "Moved" });
    expect(toast).toHaveTextContent("More time until Fri 20 Nov · Undo");
    await userEvent.click(within(toast).getByRole("button", { name: "Undo" }));
    await waitFor(async () => expect(await bodiesOf(fetch, "POST", "/api/vaults/Work/calendar/set")).toEqual([{ path: report.path, until: "2026-11-13" }]));
  });

  it("Undo after a card's Later gives it its old due through Later's own date", async () => {
    const card = entryView("Release", { path: "/Work/Board/Release.md", kind: "card", column: "In progress", when: "2026-11-12", state: "overdue" });
    const fetch = api(whatsOn([card]), {
      "POST /api/vaults/Work/calendar/later": () => json(200, writtenView(card.path, { ...card, when: "2026-11-19", firstDay: "2026-11-19", lastDay: "2026-11-19" })),
    });
    renderApp("/me/whats-on");
    await page();
    await userEvent.click(await screen.findByRole("button", { name: "Later: Release" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "+1 week" }));
    const toast = await screen.findByRole("status", { name: "Moved" });
    expect(toast).toHaveTextContent("Moved to Thu 19 Nov · Undo");
    await userEvent.click(within(toast).getByRole("button", { name: "Undo" }));
    await waitFor(async () =>
      expect(await bodiesOf(fetch, "POST", "/api/vaults/Work/calendar/later")).toEqual([
        { path: card.path, part: "postpone", step: "week" },
        { path: card.path, part: "postpone", date: "2026-11-12" },
      ]),
    );
  });

  describe("as a window", () => {
    it("opens in the Me window over the note, on its What's on tab; ✕ closes it", async () => {
      api(whatsOn([certificate]));
      const router = renderApp(["/notes/Work/A.md"]);
      await screen.findByText("Text.");
      await navigateAway(router, "/me/whats-on");
      const dialog = await page();
      expect(within(within(dialog).getByRole("navigation", { name: "Me" })).getByRole("link", { name: "What's on" })).toHaveAttribute("aria-current", "page");
      expect(screen.queryByRole("heading", { level: 1, name: "What's on" })).not.toBeInTheDocument();
      expect(within(dialog).getByRole("searchbox", { name: "Search entries" })).toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Me" })).not.toBeInTheDocument());
      expect(router.state.location.pathname).toBe("/notes/Work/A.md");
    });

    it("ticking Done keeps the window open", async () => {
      const fetch = api(whatsOn([certificate]), {
        "POST /api/vaults/Work/calendar/close": () => json(200, writtenView(certificate.path, { ...certificate, task: "closed", state: "done" })),
      });
      const router = renderApp(["/notes/Work/A.md"]);
      await screen.findByText("Text.");
      await navigateAway(router, "/me/whats-on");
      await page();
      await userEvent.click(await screen.findByRole("checkbox", { name: "To do: Certificate" }));
      await waitFor(async () => expect(await bodiesOf(fetch, "POST", "/api/vaults/Work/calendar/close")).toHaveLength(1));
      expect(await screen.findByRole("dialog", { name: "Me" })).toBeInTheDocument();
      expect(router.state.location.pathname).toBe("/me/whats-on");
    });

    it("the link to the calendar closes it and shows the calendar", async () => {
      api(whatsOn([], { couldntRead: 1, couldntReadVaults: ["Work"] }), {
        "GET /api/vaults/Work/calendar/view": () => json(200, {}),
        "GET /api/vaults/Work/calendar": () => json(200, { vault: "Work", today: "2026-11-13", zone: "Europe/Vienna", weeks: [], couldntRead: [], canWrite: true }),
      });
      const router = renderApp(["/notes/Work/A.md"]);
      await screen.findByText("Text.");
      await navigateAway(router, "/me/whats-on");
      await page();
      await userEvent.click(await screen.findByRole("link", { name: "1 date I couldn't read" }));
      await waitFor(() => expect(router.state.location.pathname).toBe("/calendar/Work"));
      expect(router.state.historyAction).toBe("REPLACE");
      expect(screen.queryByRole("dialog", { name: "Me" })).not.toBeInTheDocument();
    });

    it("a note opened from it replaces the window and keeps the way back, which reopens the window over the note", async () => {
      api(whatsOn([certificate, trip]));
      const router = renderApp(["/notes/Work/A.md"]);
      await screen.findByText("Text.");
      await navigateAway(router, "/me/whats-on");
      await page();
      await userEvent.click(await screen.findByRole("link", { name: "Trip" }));
      await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Home/Trip.md"));
      expect(router.state.historyAction).toBe("REPLACE");
      expect(cameFromOf(router.state.location.state, "/Home/Trip.md")).toEqual({ label: "What's on", to: "/me/whats-on" });
      expect(screen.queryByRole("dialog", { name: "Me" })).not.toBeInTheDocument();

      await userEvent.click(await screen.findByRole("link", { name: "Back to What's on" }));
      expect(await page()).toBeInTheDocument();
      expect(router.state.location.pathname).toBe("/me/whats-on");
      // Closing it shows the note it was opened over.
      await act(() => router.navigate(-1));
      expect(router.state.location.pathname).toBe("/notes/Home/Trip.md");
      expect(screen.queryByRole("dialog", { name: "Me" })).not.toBeInTheDocument();
    });
  });
});

describe("What's on › agent changes (ADR 0171)", () => {
  it("says at its top how many agent changes wait, linking to Agent changes", async () => {
    api(whatsOn([dentist]), { "GET /api/proposals/count": () => json(200, { count: 3 }) });
    renderApp("/me/whats-on");
    const link = await within(await page()).findByRole("link", { name: "3 agent changes wait for your approval" });
    expect(link).toHaveAttribute("href", "/me/proposals");
  });

  it("says nothing while none wait", async () => {
    api(whatsOn([dentist]), { "GET /api/proposals/count": () => json(200, { count: 0 }) });
    renderApp("/me/whats-on");
    await within(await page()).findByRole("link", { name: "Zahnarzt" });
    expect(screen.queryByText(/wait for your approval/)).not.toBeInTheDocument();
  });
});
