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
    // jsdom lays nothing out, so the classes stand in for the layout. Each item is a size container, which adds no
    // width of its own: under the window's flex column with auto margins, a list without a width shrank to nothing.
    expect(list.parentElement).toHaveClass("w-full");
    expect(within(list).getByRole("link", { name: "Zahnarzt" })).toHaveClass("min-w-0", "break-words");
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
      expect(within(dialog).getByRole("search", { name: "Tag filter" })).toBeInTheDocument();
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

    it("choosing a tag replaces the address inside the window", async () => {
      api(whatsOn([certificate]));
      const router = renderApp(["/notes/Work/A.md"]);
      await screen.findByText("Text.");
      await navigateAway(router, "/me/whats-on");
      const dialog = await page();
      await userEvent.type(within(dialog).getByRole("textbox", { name: "Tag" }), "kumbu{Enter}");
      await waitFor(() => expect(router.state.location.search).toBe("?tag=kumbu"));
      expect(router.state.historyAction).toBe("REPLACE");
    });
  });
});
