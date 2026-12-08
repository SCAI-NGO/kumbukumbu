// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDiscreet } from "../discreet/state";
import { useOfflineMode } from "../offline/mode";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";
import { FakeSocket } from "../test/socket";
import type { TaskItem, TasksView } from "./api";

beforeEach(() => {
  FakeSocket.all = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {} }));
  useOfflineMode.setState({ offline: false });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
  useDiscreet.getState().reset();
  useOfflineMode.setState({ offline: false });
  localStorage.clear();
  sessionStorage.clear();
});

const task = (path: string, line: number, title: string, extra: Partial<TaskItem> = {}): TaskItem => ({
  path,
  vault: path.split("/")[1],
  note: path.split("/").at(-1)!.replace(/\.md$/, ""),
  line,
  status: " ",
  text: title,
  title,
  due: null,
  scheduled: null,
  start: null,
  priority: "none",
  recurrence: null,
  tags: [],
  group: "noDate",
  canWrite: true,
  ...extra,
});

const late = task("/Work/Plan.md", 4, "Send the report", { due: "2026-12-01", group: "overdue", text: "Send the report 📅 2026-12-01" });
const ship = task("/Work/Projects/Release.md", 2, "Ship 1.0", { due: "2026-12-08", group: "today", priority: "high", tags: ["release"] });
const milk = task("/Home/List.md", 1, "Milk", { scheduled: "2026-12-10", group: "week", status: "/" });
const far = task("/Home/List.md", 3, "Paint the fence", { due: "2027-04-01", group: "later", recurrence: "every year" });
const someday = task("/Home/Ideas.md", 1, "Learn the cello");
const shared = task("/Shared/Plan.md", 1, "Read only", { group: "today", due: "2026-12-08", canWrite: false });
const all = [late, ship, milk, shared, far, someday];

const vault = (name: string) => ({ name, notes: 4, embeddings: "internal", canWrite: true, level: "owner" });

function api(tasks: TaskItem[] = all) {
  const ticks: unknown[] = [];
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null, discreet: { revealed: false, until: null } }),
    "GET /api/vaults": () => json(200, ["Home", "Shared", "Work"].map(vault)),
    "GET /api/calendar/whats-on": () => json(200, { items: [], count: 0, overdue: false, vaults: [], couldntRead: 0, couldntReadVaults: [], today: "2026-12-08" }),
    "GET /api/callouts": () => json(200, { callouts: [], near: [], types: {}, more: 0 }),
    "GET /api/tasks": () => json(200, { tasks, today: "2026-12-08" } satisfies TasksView),
    "POST /api/vaults/*": async (r) => {
      ticks.push({ url: new URL(r.url).pathname, body: await r.json() });
      return json(200, { path: "/Work/Plan.md", version: "v2" });
    },
    "GET /api/embeddings": () => json(200, []),
    "GET /api/vaults/*": (r) => {
      const [, , , name, what] = new URL(r.url).pathname.split("/").map(decodeURIComponent);
      if (what === "publications") return json(200, { publications: [], unpublishable: [] });
      return json(200, { damaged: 0, root: { name, path: `/${name}`, folders: [], notes: [] } });
    },
  });
  return { ticks };
}

const list = () => screen.getByRole("region", { name: "Tasks" });
const rows = () => within(list()).getAllByRole("listitem");
const titles = () => rows().map((r) => r.getAttribute("aria-label"));
const headings = () => within(list()).getAllByRole("heading", { level: 3 }).map((h) => h.textContent);

describe("Tasks", () => {
  it("groups the open tasks of every vault by date, the undated ones folded at the end", async () => {
    api();
    renderApp("/me/tasks");
    await screen.findByRole("dialog", { name: "Me" });
    await waitFor(() => expect(titles()).toEqual(["Send the report", "Ship 1.0", "Read only", "Milk", "Paint the fence"]));
    expect(headings()).toEqual(["Overdue", "Today", "Next 7 days", "Later"]);
    expect(within(list()).getByRole("heading", { name: "Overdue" }).querySelector(".text-danger")).not.toBeNull();
    expect(within(list()).getByRole("listitem", { name: "Ship 1.0" })).toHaveTextContent("Release · Work / Projects · due 8 Dec · high priority");
    expect(within(list()).getByRole("listitem", { name: "Paint the fence" })).toHaveTextContent("repeats every year");
    // A member who may only read sees no box.
    expect(within(within(list()).getByRole("listitem", { name: "Read only" })).queryByRole("checkbox")).not.toBeInTheDocument();

    await userEvent.click(within(list()).getByRole("button", { name: /No date · 1/ }));
    expect(titles()).toContain("Learn the cello");
  });

  it("narrows to a vault by its chip, and ?vault= opens with one chosen", async () => {
    api();
    renderApp("/me/tasks?vault=Home");
    await screen.findByRole("dialog", { name: "Me" });
    await waitFor(() => expect(titles()).toEqual(["Milk", "Paint the fence"]));
    const vaults = screen.getByRole("group", { name: "Vaults" });
    expect(within(vaults).getByRole("button", { name: "Home" })).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(within(vaults).getByRole("button", { name: "All vaults" }));
    await waitFor(() => expect(titles()).toHaveLength(5));
    await userEvent.click(within(vaults).getByRole("button", { name: "Work" }));
    expect(titles()).toEqual(["Send the report", "Ship 1.0"]);
  });

  it("ticks a task: x on its line as listed, gone from the list, and Undo writes its status back", async () => {
    const { ticks } = api();
    renderApp("/me/tasks");
    await screen.findByRole("dialog", { name: "Me" });
    await waitFor(() => expect(titles()).toContain("Milk"));

    await userEvent.click(within(within(list()).getByRole("listitem", { name: "Milk" })).getByRole("checkbox", { name: "To do: Milk" }));
    expect(titles()).not.toContain("Milk");
    await waitFor(() => expect(ticks).toHaveLength(1));
    expect(ticks[0]).toEqual({ url: "/api/vaults/Home/tasks/tick", body: { path: "/Home/List.md", line: 1, text: "Milk", status: "x" } });

    const toast = (await screen.findByText("Done: Milk")).closest<HTMLElement>("[role=status]")!;
    await userEvent.click(within(toast).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(ticks).toHaveLength(2));
    expect(ticks[1]).toEqual({ url: "/api/vaults/Home/tasks/tick", body: { path: "/Home/List.md", line: 1, text: "Milk", status: "/" } });
  });

  it("says what shows here when there is nothing", async () => {
    api([]);
    renderApp("/me/tasks");
    await screen.findByRole("dialog", { name: "Me" });
    expect(await within(await screen.findByRole("region", { name: "Tasks" })).findByText(/No open tasks/)).toBeInTheDocument();
  });

  it("What's on shows the tasks due within a week, with a way to all of them", async () => {
    api();
    renderApp("/me/whats-on");
    await screen.findByRole("dialog", { name: "Me" });
    const tasks = await screen.findByRole("region", { name: "Tasks" });
    await waitFor(() => expect(within(tasks).getAllByRole("listitem").map((r) => r.getAttribute("aria-label"))).toEqual(["Send the report", "Ship 1.0", "Read only", "Milk"]));
    expect(within(tasks).getByRole("link", { name: "All tasks" })).toHaveAttribute("href", "/me/tasks");
  });
});
