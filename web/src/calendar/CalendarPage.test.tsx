// SPDX-License-Identifier: AGPL-3.0-or-later
import { menuText } from "../test/menu";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";
import type { TaskItem } from "../tasks/api";
import { FakeSocket } from "../test/socket";
import type { CalendarView, DayView, EntryView } from "./api";
import { cameFromOf } from "./backLink";
import { addDays } from "./dates";

beforeEach(() => {
  FakeSocket.all = [];
  vi.stubGlobal("WebSocket", FakeSocket);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const EMPTY = 'Nothing this week yet. Tap a day to add something, or give any note a day from its ⋯ menu. Your AI can do it too: "put this on Friday".';

const entry = (title: string, extra: Partial<EntryView> = {}): EntryView => ({
  path: `/Work/${title}.md`,
  vault: "Work",
  title,
  kind: "dated",
  when: "2026-11-12",
  until: null,
  task: "none",
  closed: null,
  reason: null,
  upcoming: null,
  tz: null,
  byName: false,
  column: null,
  state: "ongoing",
  span: null,
  time: null,
  firstDay: "2026-11-12",
  lastDay: "2026-11-12",
  spans: false,
  boardAction: null,
  ...extra,
});

const days = ["2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-14", "2026-11-15"];

/** Week 46 of Work, with `on` the entries by day. */
function calendar(on: Record<string, EntryView[]> = {}, extra: Partial<CalendarView> = {}): CalendarView {
  const dayViews: DayView[] = days.map((day) => ({ day, entries: on[day] ?? [], alsoOngoing: [] }));
  return {
    vault: "Work",
    today: "2026-11-13",
    zone: "Europe/Vienna",
    weeks: [{ year: 2026, week: 46, monday: "2026-11-09", current: true, spanning: [], days: dayViews }],
    couldntRead: [],
    canWrite: true,
    ...extra,
  };
}

const certificate = entry("Certificate", { kind: "task", task: "open", when: "2026-11-11", state: "overdue", span: "1 day", firstDay: "2026-11-11", lastDay: "2026-11-11" });
const dentist = entry("Zahnarzt", { when: "2026-11-12T14:00", time: "14:00", state: "upcoming", span: "in 1 day" });

const written = (path: string) => ({ path, version: "v1", note: { entry: null, couldntRead: null, canWrite: true } });

function api(view: CalendarView, extra: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults/Work/calendar": () => json(200, view),
    // The note the page goes to, once it is open.
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 4, embeddings: "internal", canWrite: true, level: "owner" }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [] } }),
    "GET /api/notes/*": (r) => json(200, { path: decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length)), content: "# Thursday, 12 November 2026\n", version: "v1", lastWriter: "ada", lastWriteAt: "2026-11-13T09:00:00Z" }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/history/*": () => json(200, []),
    "GET /api/version/*": () => json(404, { error: "no" }),
    "GET /api/changes": () => json(200, []),
    "GET /api/member-notices": () => json(200, []),
    "POST /api/ws-ticket": () => json(200, { ticket: "t1", expiresAt: "2026-11-13T10:00:30Z" }),
    ...extra,
  });
}

/** The JSON bodies of the requests to `path`, in order. */
const bodies = async (fetch: ReturnType<typeof fakeApi>, method: string, path: string) =>
  Promise.all(
    fetch.mock.calls
      .map(([r]) => r as Request)
      .filter((r) => r.method === method && new URL(r.url).pathname === path)
      .map((r) => r.clone().json().catch(() => null)),
  );

const title = () => screen.findByRole("heading", { level: 1, name: "Week 46 · 9–15 November 2026" });

describe("the calendar's week", () => {
  it("shows the week title and seven day headings", async () => {
    api(calendar());
    renderApp("/calendar/Work");
    await title();
    const week = screen.getByRole("region", { name: "Week 46" });
    expect(within(week).getAllByRole("heading", { level: 2 })).toHaveLength(7);
    // In the shell's editor area: no way back of its own, the tree is beside it.
    expect(screen.queryByRole("link", { name: "Back to the notes" })).not.toBeInTheDocument();
    expect(screen.getByTestId("shell")).toContainElement(week);
    expect(screen.getByRole("link", { name: "Previous week" })).toHaveAttribute("href", "/calendar/Work?week=2026-W45");
    expect(screen.getByRole("link", { name: "Next week" })).toHaveAttribute("href", "/calendar/Work?week=2026-W47");
  });

  it("asks for the week of the address", async () => {
    const fetch = api(calendar());
    renderApp("/calendar/Work?week=2026-W46");
    await title();
    const asked = fetch.mock.calls.map(([r]) => new URL((r as Request).url)).find((u) => u.pathname === "/api/vaults/Work/calendar");
    expect(asked?.searchParams.get("week")).toBe("2026-W46");
  });

  it("stacks the days in one list a screen reader reads as a document", async () => {
    api(calendar({ "2026-11-11": [certificate], "2026-11-12": [dentist, entry("Standup"), entry("Release")] }));
    renderApp("/calendar/Work");
    await title();
    const headings = within(screen.getByRole("region", { name: "Week 46" })).getAllByRole("heading", { level: 2 });
    expect(headings.map((h) => h.textContent)).toEqual([
      "Monday, 9 November",
      "Tuesday, 10 November",
      "Wednesday, 11 November",
      "Thursday, 12 November",
      "Friday, 13 November",
      "Saturday, 14 November",
      "Sunday, 15 November",
    ]);
    expect(headings[2]).toHaveAccessibleName("Wednesday, 11 November, 1 entry, 1 overdue");
    expect(headings[3]).toHaveAccessibleName("Thursday, 12 November, 3 entries");
    expect(within(screen.getByRole("list", { name: "Thursday, 12 November" })).getAllByRole("listitem")).toHaveLength(3);
  });

  it("invites in an empty week with the spec's sentence", async () => {
    api(calendar());
    renderApp("/calendar/Work");
    await title();
    expect(screen.getAllByText(EMPTY)).toHaveLength(1);
  });

  it("says nothing of an empty week once something is on", async () => {
    api(calendar({ "2026-11-12": [dentist] }));
    renderApp("/calendar/Work");
    await title();
    expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();
  });

  it("shows the vault's dated tasks on their days, and ticks one", async () => {
    const task = (path: string, title: string, day: string, extra: Partial<TaskItem> = {}): TaskItem => ({
      path, vault: path.split("/")[1], note: "Plan", line: 3, status: " ", text: `${title} 📅 ${day}`, title, due: day, scheduled: null, start: null,
      priority: "none", recurrence: null, tags: [], group: "week", canWrite: true, ...extra,
    });
    const fetch = api(calendar(), {
      "GET /api/tasks": () =>
        json(200, { today: "2026-11-13", tasks: [task("/Work/Plan.md", "Call the bank", "2026-11-12"), task("/Home/List.md", "Elsewhere", "2026-11-12"), task("/Work/Plan.md", "Undated", "", { due: null })] }),
      "POST /api/vaults/Work/tasks/tick": () => json(200, { path: "/Work/Plan.md", version: "v2" }),
    });
    renderApp("/calendar/Work");
    await title();
    const tasks = await screen.findByRole("list", { name: "Tasks" });
    // Under Thursday's entries.
    expect(screen.getByRole("list", { name: "Thursday, 12 November" }).nextElementSibling).toBe(tasks);
    expect(within(tasks).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["To doCall the bank"]);
    // A week with a task on it is not empty.
    expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();

    await userEvent.click(within(tasks).getByRole("checkbox", { name: "To do: Call the bank" }));
    await waitFor(async () => expect(await bodies(fetch, "POST", "/api/vaults/Work/tasks/tick")).toEqual([{ path: "/Work/Plan.md", line: 3, text: "Call the bank 📅 2026-11-12", status: "x" }]));
    expect(screen.queryByRole("list", { name: "Tasks" })).not.toBeInTheDocument();
  });

  it("a to-do has a tick and Later, a note given a day only its title", async () => {
    const fetch = api(calendar({ "2026-11-11": [certificate], "2026-11-12": [dentist] }), {
      "POST /api/vaults/Work/calendar/close": () => json(200, written("/Work/Certificate.md")),
    });
    renderApp("/calendar/Work");
    await title();
    expect(screen.getByRole("link", { name: "Certificate" })).toHaveAttribute("href", "/notes/Work/Certificate.md");
    expect(screen.getByRole("link", { name: "Zahnarzt" })).toHaveAttribute("href", "/notes/Work/Zahnarzt.md");
    expect(screen.getByRole("button", { name: "Later: Certificate" })).toHaveClass("min-h-12", "min-w-12", "justify-center");
    expect(screen.queryByRole("checkbox", { name: /Zahnarzt/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Later: Zahnarzt" })).not.toBeInTheDocument();
    const zahnarzt = screen.getByRole("link", { name: "Zahnarzt" }).closest("li")!;
    expect(zahnarzt).toHaveTextContent("14:00");
    expect(zahnarzt).toHaveTextContent("upcoming · in 1 day");

    expect(screen.getByRole("checkbox", { name: "To do: Certificate" })).toHaveAttribute("aria-checked", "false");
    await userEvent.click(screen.getByRole("checkbox", { name: "To do: Certificate" }));
    await waitFor(async () => expect(await bodies(fetch, "POST", "/api/vaults/Work/calendar/close")).toEqual([{ path: "/Work/Certificate.md" }]));
    // The same short message as the note's header.
    expect(await screen.findByRole("status", { name: "Closed" })).toHaveTextContent("Closed · Undo · Add a reason");
  });

  it("a closed to-do's card shows ☑, and unticking it reopens the to-do", async () => {
    const report = entry("Report", { kind: "task", task: "closed", state: "done", closed: "2026-11-12", when: "2026-11-11", firstDay: "2026-11-11", lastDay: "2026-11-11" });
    const fetch = api(calendar({ "2026-11-11": [report] }), {
      "POST /api/vaults/Work/calendar/reopen": () => json(200, written("/Work/Report.md")),
    });
    renderApp("/calendar/Work");
    await title();
    const box = screen.getByRole("checkbox", { name: "Done: Report" });
    expect(box).toHaveAttribute("aria-checked", "true");
    await userEvent.click(box);
    await waitFor(async () => expect(await bodies(fetch, "POST", "/api/vaults/Work/calendar/reopen")).toEqual([{ path: "/Work/Report.md" }]));
  });

  it("Later in the week moves a to-do on", async () => {
    const fetch = api(calendar({ "2026-11-11": [certificate] }), {
      "POST /api/vaults/Work/calendar/later": () => json(200, written("/Work/Certificate.md")),
    });
    renderApp("/calendar/Work");
    await title();
    await userEvent.click(screen.getByRole("button", { name: "Later: Certificate" }));
    expect(screen.getAllByRole("menuitem").map(menuText)).toEqual(["+1 day", "+1 week", "Pick a date…"]);
    await userEvent.click(screen.getByRole("menuitem", { name: "+1 day" }));
    await waitFor(async () =>
      expect(await bodies(fetch, "POST", "/api/vaults/Work/calendar/later")).toEqual([{ path: "/Work/Certificate.md", part: "postpone", step: "day" }]),
    );
  });

  it("overdue is said calmly with an icon and the word", async () => {
    api(calendar({ "2026-11-11": [certificate] }));
    renderApp("/calendar/Work");
    await title();
    const item = screen.getByRole("link", { name: "Certificate" }).closest("li")!;
    const state = within(item).getByText("overdue · 1 day");
    expect(state.closest(".text-warning")).not.toBeNull();
    expect(state.closest(".text-warning")!.querySelector("svg")).not.toBeNull();
    expect(document.querySelector('[class*="bg-red"], [class*="bg-warning"]')).toBeNull();
  });

  it("the day's plus creates an entry with a time", async () => {
    const fetch = api(calendar(), {
      "POST /api/vaults/Work/calendar/entries": () => json(201, written("/Work/Calendar/Zahnarzt.md")),
    });
    const router = renderApp("/calendar/Work");
    await title();
    await userEvent.click(screen.getByRole("button", { name: "Add something on Thursday, 12 November" }));
    const dialog = await screen.findByRole("dialog", { name: "Add something on Thursday, 12 November" });
    expect(within(dialog).queryByText(/folder/i)).not.toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText("Title"), "Zahnarzt");
    await userEvent.type(within(dialog).getByLabelText("Time"), "14:00");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/Calendar/Zahnarzt.md"));
    expect(await bodies(fetch, "POST", "/api/vaults/Work/calendar/entries")).toEqual([{ day: "2026-11-12", title: "Zahnarzt", time: "14:00", task: false }]);
    expect(useEditor.getState().mode).toBe("write");
  });

  it("To do reveals Show early", async () => {
    const fetch = api(calendar(), {
      "POST /api/vaults/Work/calendar/entries": () => json(201, written("/Work/Calendar/Certificate.md")),
    });
    renderApp("/calendar/Work");
    await title();
    await userEvent.click(screen.getByRole("button", { name: "Add something on Friday, 13 November" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText(/Show early/)).not.toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText("Title"), "Certificate");
    await userEvent.click(within(dialog).getByRole("checkbox", { name: "To do" }));
    const early = within(dialog).getByRole("spinbutton", { name: "Show early: days before" });
    await userEvent.type(early, "7");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    await waitFor(async () =>
      expect(await bodies(fetch, "POST", "/api/vaults/Work/calendar/entries")).toEqual([{ day: "2026-11-13", title: "Certificate", task: true, upcoming: "7d" }]),
    );
  });

  it("the day's plus offers Until only once there is a time, and sends it only when filled", async () => {
    const fetch = api(calendar(), {
      "POST /api/vaults/Work/calendar/entries": () => json(201, written("/Work/Calendar/Market.md")),
    });
    renderApp("/calendar/Work");
    await title();
    await userEvent.click(screen.getByRole("button", { name: "Add something on Thursday, 12 November" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByLabelText("Until")).not.toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText("Title"), "Market");
    await userEvent.type(within(dialog).getByLabelText("Time"), "12:00");
    await userEvent.type(within(dialog).getByLabelText("Until"), "21:00");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    await waitFor(async () =>
      expect(await bodies(fetch, "POST", "/api/vaults/Work/calendar/entries")).toEqual([{ day: "2026-11-12", title: "Market", time: "12:00", until: "21:00", task: false }]),
    );
  });

  it("the day's plus refuses an Until that is not after the time", async () => {
    const fetch = api(calendar(), {});
    renderApp("/calendar/Work");
    await title();
    await userEvent.click(screen.getByRole("button", { name: "Add something on Thursday, 12 November" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText("Title"), "Market");
    await userEvent.type(within(dialog).getByLabelText("Time"), "12:00");
    await userEvent.type(within(dialog).getByLabelText("Until"), "12:00");
    expect(within(dialog).getByText("Until is before the time")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Add" })).toBeDisabled();
    await userEvent.clear(within(dialog).getByLabelText("Time"));
    expect(within(dialog).queryByLabelText("Until")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Add" })).toBeEnabled();
    expect(await bodies(fetch, "POST", "/api/vaults/Work/calendar/entries")).toEqual([]);
  });

  it("+ Today opens or creates the day note", async () => {
    const fetch = api(calendar(), {
      "POST /api/vaults/Work/calendar/today": () => json(200, written("/Work/Calendar/2026-11-13.md")),
    });
    const router = renderApp("/calendar/Work");
    await title();
    await userEvent.click(screen.getByRole("button", { name: "+ Today" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/Calendar/2026-11-13.md"));
    expect(await bodies(fetch, "POST", "/api/vaults/Work/calendar/today")).toHaveLength(1);
    expect(useEditor.getState().mode).toBe("write");
  });

  it("opens an entry's note with the way back to the same week and filter", async () => {
    api(calendar({ "2026-11-12": [dentist] }));
    const router = renderApp("/calendar/Work?week=2026-W46&tag=x");
    await title();
    await userEvent.click(screen.getByRole("link", { name: "Zahnarzt" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/Zahnarzt.md"));
    expect(cameFromOf(router.state.location.state, "/Work/Zahnarzt.md")).toEqual({ label: "Calendar", to: "/calendar/Work?week=2026-W46&tag=x" });
  });

  it("a note + Today made leads back to the calendar too", async () => {
    api(calendar(), { "POST /api/vaults/Work/calendar/today": () => json(200, written("/Work/Calendar/2026-11-13.md")) });
    const router = renderApp("/calendar/Work?week=2026-W46");
    await title();
    await userEvent.click(screen.getByRole("button", { name: "+ Today" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/Calendar/2026-11-13.md"));
    expect(cameFromOf(router.state.location.state, "/Work/Calendar/2026-11-13.md")).toEqual({ label: "Calendar", to: "/calendar/Work?week=2026-W46" });
  });

  it("a note opened from the dates it couldn't read leads back to them", async () => {
    api(calendar({}, { couldntRead: [{ path: "/Work/Trip.md", title: "Trip", plain: "`when: tomorrow` – I need a date like 2026-11-20", readable: {} }] }));
    const router = renderApp("/calendar/Work?week=2026-W46#couldnt-read");
    await title();
    await userEvent.click(await screen.findByRole("link", { name: "Trip" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/Trip.md"));
    expect(cameFromOf(router.state.location.state, "/Work/Trip.md")).toEqual({ label: "Calendar", to: "/calendar/Work?week=2026-W46#couldnt-read" });
  });

  it("+ This week opens or creates the week note", async () => {
    const fetch = api(calendar(), {
      "POST /api/vaults/Work/calendar/this-week": () => json(200, written("/Work/Calendar/2026-W46.md")),
    });
    const router = renderApp("/calendar/Work");
    await title();
    await userEvent.click(screen.getByRole("button", { name: "+ This week" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/Calendar/2026-W46.md"));
    expect(await bodies(fetch, "POST", "/api/vaults/Work/calendar/this-week")).toHaveLength(1);
  });

  it("+ Today and + This week make a new note from the vault's Daily and Weekly templates, filled in", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-13T09:00:00Z"));
    const templates = { name: "Templates", path: "/Work/Templates", folders: [], notes: ["Daily.md", "Weekly.md"].map((name) => ({ name, path: `/Work/Templates/${name}`, size: 10, kind: "note" })) };
    const texts: Record<string, string> = { "/Work/Templates/Daily.md": "# {{title}}\n\n{{date:dddd}}\n", "/Work/Templates/Weekly.md": "# {{title}}\n" };
    const fetch = api(calendar(), {
      "GET /api/account/calendar": () => json(200, { zone: "Europe/Vienna", serverZone: "UTC" }),
      "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [templates], notes: [] } }),
      "GET /api/notes/*": (r) => {
        const path = decodeURIComponent(new URL(r.url).pathname.slice("/api/notes".length));
        return json(200, { path, content: texts[path] ?? "# Note\n", version: "v1", lastWriter: "ada", lastWriteAt: "2026-11-13T09:00:00Z" });
      },
      "POST /api/vaults/Work/calendar/today": () => json(200, written("/Work/Calendar/2026-11-13.md")),
      "POST /api/vaults/Work/calendar/this-week": () => json(200, written("/Work/Calendar/2026-W46.md")),
    });
    const router = renderApp("/calendar/Work");
    await title();
    await userEvent.click(screen.getByRole("button", { name: "+ Today" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/Calendar/2026-11-13.md"));
    expect(await bodies(fetch, "POST", "/api/vaults/Work/calendar/today")).toEqual([{ content: "# 2026-11-13\n\nFriday\n" }]);

    await act(() => router.navigate("/calendar/Work"));
    await title();
    await userEvent.click(screen.getByRole("button", { name: "+ This week" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes/Work/Calendar/2026-W46.md"));
    expect(await bodies(fetch, "POST", "/api/vaults/Work/calendar/this-week")).toEqual([{ content: "# 2026-W46\n" }]);
    vi.useRealTimers();
  });

  it("+ Today and + This week are 48 px high", async () => {
    api(calendar());
    renderApp("/calendar/Work");
    await title();
    for (const name of ["+ Today", "+ This week"]) {
      const button = screen.getByRole("button", { name });
      expect(button).toHaveClass("min-h-12");
      expect(button).not.toHaveClass("min-h-11");
    }
  });

  it("below the week, ‹ Week 45 and Week 47 › lead to the weeks before and after, centred", async () => {
    api(calendar());
    renderApp("/calendar/Work");
    await title();
    const main = screen.getByRole("main");
    const before = within(main).getByRole("link", { name: "Week 45" });
    const after = within(main).getByRole("link", { name: "Week 47" });
    expect(before).toHaveAttribute("href", "/calendar/Work?week=2026-W45");
    expect(after).toHaveAttribute("href", "/calendar/Work?week=2026-W47");
    expect(before).toHaveTextContent("‹ Week 45");
    expect(after).toHaveTextContent("Week 47 ›");
    expect(screen.getByRole("navigation", { name: "Weeks before and after" })).toHaveClass("justify-center");
    const week = screen.getByRole("region", { name: "Week 46" });
    for (const link of [before, after]) {
      expect(week.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(link).toHaveClass("min-h-12");
    }
  });

  it("below the month, ‹ October and December ›", async () => {
    api(calendar());
    renderApp("/calendar/Work?month=2026-11");
    await screen.findByRole("heading", { level: 1, name: "November 2026" });
    const months = screen.getByRole("navigation", { name: "Months before and after" });
    expect(within(months).getByRole("link", { name: "October" })).toHaveAttribute("href", "/calendar/Work?month=2026-10");
    expect(within(months).getByRole("link", { name: "December" })).toHaveAttribute("href", "/calendar/Work?month=2026-12");
  });

  describe("the arrow keys", () => {
    const desktop = () => vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(min-width: 64rem)", addEventListener() {}, removeEventListener() {} }));

    it("→ and ← go to the next and previous week where the tree is docked", async () => {
      desktop();
      api(calendar());
      let router = renderApp("/calendar/Work?week=2026-W46");
      await title();
      fireEvent.keyDown(document.body, { key: "ArrowRight" });
      await waitFor(() => expect(router.state.location.search).toBe("?week=2026-W47"));
      cleanup();

      router = renderApp("/calendar/Work?week=2026-W46");
      await title();
      fireEvent.keyDown(document.body, { key: "ArrowLeft" });
      await waitFor(() => expect(router.state.location.search).toBe("?week=2026-W45"));
    });

    it("go to the months around in the month", async () => {
      desktop();
      api(calendar());
      const router = renderApp("/calendar/Work?month=2026-11");
      await screen.findByRole("heading", { level: 1, name: "November 2026" });
      fireEvent.keyDown(document.body, { key: "ArrowLeft" });
      await waitFor(() => expect(router.state.location.search).toBe("?month=2026-10"));
    });

    it("do nothing on the phone, in a text field, in a dialog or with a modifier", async () => {
      api(calendar());
      let router = renderApp("/calendar/Work?week=2026-W46");
      await title();
      fireEvent.keyDown(document.body, { key: "ArrowRight" });
      expect(router.state.location.search).toBe("?week=2026-W46");
      cleanup();

      desktop();
      router = renderApp("/calendar/Work?week=2026-W46");
      await title();
      fireEvent.keyDown(screen.getByRole("textbox", { name: "Tag" }), { key: "ArrowRight" });
      expect(router.state.location.search).toBe("?week=2026-W46");
      cleanup();

      router = renderApp("/calendar/Work?week=2026-W46");
      await title();
      await userEvent.click(screen.getByRole("button", { name: "Add something on Friday, 13 November" }));
      await screen.findByRole("dialog");
      fireEvent.keyDown(document.body, { key: "ArrowRight" });
      expect(router.state.location.search).toBe("?week=2026-W46");
      cleanup();

      router = renderApp("/calendar/Work?week=2026-W46");
      await title();
      fireEvent.keyDown(document.body, { key: "ArrowRight", altKey: true });
      expect(router.state.location.search).toBe("?week=2026-W46");
    });
  });

  it("Back to this week shows only away from this week, and goes there", async () => {
    const week47 = calendar();
    week47.weeks = [{ ...week47.weeks[0], week: 47, monday: "2026-11-16", current: false, days: week47.weeks[0].days.map((d) => ({ ...d, day: addDays(d.day, 7) })) }];
    api(week47);
    renderApp("/calendar/Work?week=2026-W47");
    await screen.findByRole("heading", { level: 1, name: /^Week 47/ });
    const toolbar = screen.getByRole("navigation", { name: "Calendar" });
    expect(within(toolbar).getByRole("link", { name: "Back to this week" })).toHaveAttribute("href", "/calendar/Work?week=2026-W46");
    cleanup();

    api(calendar());
    renderApp("/calendar/Work?week=2026-W46");
    await title();
    expect(screen.queryByRole("link", { name: "Back to this week" })).not.toBeInTheDocument();
  });

  it("Back to this month shows only away from this month, and goes there", async () => {
    api(calendar());
    renderApp("/calendar/Work?month=2026-12");
    await screen.findByRole("heading", { level: 1, name: "December 2026" });
    expect(screen.getByRole("link", { name: "Back to this month" })).toHaveAttribute("href", "/calendar/Work?month=2026-11");
    cleanup();

    api(calendar());
    renderApp("/calendar/Work?month=2026-11");
    await screen.findByRole("heading", { level: 1, name: "November 2026" });
    expect(screen.queryByRole("link", { name: "Back to this month" })).not.toBeInTheDocument();
  });

  it("the view switch keeps the person's choice", async () => {
    const fetch = api(calendar(), {
      "PUT /api/vaults/Work/calendar/view": () => json(200, { view: "month", grid: false }),
    });
    const router = renderApp("/calendar/Work");
    await title();
    const views = screen.getByRole("group", { name: "View" });
    expect(within(views).getByRole("button", { name: "Week" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(within(views).getByRole("button", { name: "Month" }));
    await waitFor(async () => expect(await bodies(fetch, "PUT", "/api/vaults/Work/calendar/view")).toEqual([{ view: "month", grid: false }]));
    expect(router.state.location.search).toBe("?month=2026-11");
  });

  it("a read-only member sees no tick, Later or plus", async () => {
    api(calendar({ "2026-11-11": [certificate] }, { canWrite: false }));
    renderApp("/calendar/Work");
    await title();
    expect(screen.getByRole("link", { name: "Certificate" })).toBeInTheDocument();
    expect(screen.queryAllByRole("checkbox")).toEqual([]);
    expect(screen.queryByRole("button", { name: "Later: Certificate" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Add something on/ })).not.toBeInTheDocument();
  });

  it("Also ongoing is collapsed and counted", async () => {
    const holiday = entry("Urlaub", { when: "2026-11-03", until: "2026-11-14", firstDay: "2026-11-03", lastDay: "2026-11-14", spans: true });
    const trip = entry("Trip", { when: "2026-11-11", until: "2026-11-13", firstDay: "2026-11-11", lastDay: "2026-11-13", spans: true });
    const view = calendar({ "2026-11-12": [dentist] });
    view.weeks[0].spanning = [holiday, trip];
    view.weeks[0].days[3].alsoOngoing = [holiday, trip];
    view.weeks[0].days[5].alsoOngoing = [holiday];
    api(view);
    renderApp("/calendar/Work");
    await title();
    const thursday = screen.getByRole("heading", { level: 2, name: /^Thursday, 12 November/ }).closest("section")!;
    // The day's own count leaves out what is also ongoing; that has its own.
    expect(within(thursday).getByRole("heading", { level: 2 })).toHaveAccessibleName("Thursday, 12 November, 1 entry");
    const summary = within(thursday).getByText("Also ongoing (2)");
    const details = summary.closest("details")!;
    expect(details).not.toHaveAttribute("open");
    await userEvent.click(summary);
    expect(details).toHaveAttribute("open");
    expect(within(details).getAllByRole("listitem").map((i) => within(i).getByRole("link").textContent)).toEqual(["Urlaub", "Trip"]);
    expect(within(details).getAllByRole("listitem")[0]).toHaveTextContent("Tue 3 – Sat 14");
    const saturday = screen.getByRole("heading", { level: 2, name: /^Saturday, 14 November/ }).closest("section")!;
    expect(within(saturday).getByText("Also ongoing (1)")).toBeInTheDocument();
    // Left out on a day with none.
    const monday = screen.getByRole("heading", { level: 2, name: /^Monday, 9 November/ }).closest("section")!;
    expect(within(monday).queryByText(/Also ongoing/)).not.toBeInTheDocument();
  });

  it("shows entries over more than a day above the days, with their span", async () => {
    const holiday = entry("Urlaub", { when: "2026-11-03", until: "2026-11-14", firstDay: "2026-11-03", lastDay: "2026-11-14", spans: true });
    const view = calendar();
    view.weeks[0].spanning = [holiday];
    api(view);
    renderApp("/calendar/Work");
    await title();
    const spanning = screen.getByRole("list", { name: "More than a day" });
    expect(within(spanning).getByRole("listitem")).toHaveTextContent("Urlaub");
    expect(within(spanning).getByRole("listitem")).toHaveTextContent("Tue 3 – Sat 14");
    // Something is on: the empty week's line is gone.
    expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();
  });

  it("names the calendar above the week's title, which wraps on a phone instead of being cut", async () => {
    api(calendar());
    renderApp("/calendar/Work");
    const h1 = await title();
    expect(h1.parentElement).toHaveTextContent(/^WorkWeek 46 · 9–15 November 2026$/);
    expect(h1).not.toHaveClass("truncate");
    expect(h1).toHaveClass("break-words");
  });

  it("gives a title the whole width of its column, with the tick and Later below it where there is no room", async () => {
    api(calendar({ "2026-11-15": [entry("Report", { kind: "task", task: "open", when: "2026-11-15", state: "upcoming", firstDay: "2026-11-15", lastDay: "2026-11-15" })] }));
    renderApp("/calendar/Work");
    await title();
    const link = screen.getByRole("link", { name: "Report" });
    // Wrapping by words, never a letter a line; a tap target of 48 px.
    expect(link).toHaveClass("break-words", "min-h-12", "block");
    expect(link.className).not.toContain("anywhere");
    // The title's block takes a line of its own unless the entry is wide enough (a container query).
    const block = link.closest(".basis-full")!;
    expect(block).not.toBeNull();
    expect(block).not.toContainElement(screen.getByRole("checkbox", { name: "To do: Report" }));
    expect(block).not.toContainElement(screen.getByRole("button", { name: "Later: Report" }));
    expect(link.closest("li")).toHaveClass("@container");
  });

  it("keeps the arrows at 48 px", async () => {
    api(calendar());
    renderApp("/calendar/Work");
    await title();
    for (const name of ["Previous week", "Next week"]) expect(screen.getByRole("link", { name })).toHaveClass("size-12");
  });

  it("says where Later moved a to-do, with Undo that moves it back", async () => {
    const moved = { ...certificate, when: "2026-11-14", firstDay: "2026-11-14", lastDay: "2026-11-14" };
    const fetch = api(calendar({ "2026-11-11": [certificate] }), {
      "POST /api/vaults/Work/calendar/later": () => json(200, { path: certificate.path, version: "v2", note: { entry: moved, couldntRead: null, canWrite: true } }),
      "POST /api/vaults/Work/calendar/move": () => json(200, written("/Work/Certificate.md")),
    });
    renderApp("/calendar/Work");
    await title();
    await userEvent.click(screen.getByRole("button", { name: "Later: Certificate" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "+1 day" }));
    const toast = await screen.findByRole("status", { name: "Moved" });
    expect(toast).toHaveTextContent("Moved to Sat 14 Nov · Undo");
    await userEvent.click(within(toast).getByRole("button", { name: "Undo" }));
    await waitFor(async () => expect(await bodies(fetch, "POST", "/api/vaults/Work/calendar/move")).toEqual([{ path: "/Work/Certificate.md", when: "2026-11-11" }]));
    await waitFor(() => expect(screen.queryByRole("status", { name: "Moved" })).not.toBeInTheDocument());
  });
});
