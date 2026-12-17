// SPDX-License-Identifier: AGPL-3.0-or-later
// The pages that need a connection, reached by address or left open while offline (offline mode design §3a): one calm
// sentence in their pane, and the page back as it was once online.
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useOfflineMode } from "./mode";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";
import { FakeSocket } from "../test/socket";

beforeEach(() => {
  FakeSocket.all = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {} }));
  useOfflineMode.setState({ offline: false });
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null, discreet: { revealed: false, until: null } }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 4, embeddings: "internal", canWrite: true, level: "owner" }]),
    "GET /api/calendar/whats-on": () => json(200, { items: [], count: 0, overdue: false, vaults: [], couldntRead: 0, couldntReadVaults: [], today: "2026-11-13" }),
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
  useOfflineMode.setState({ offline: false });
  localStorage.clear();
  sessionStorage.clear();
});

/** Opened online, then the connection drops: the sentence stands in the page's place, and goes once back. */
async function dropsAndComesBack(path: string, sentence: string) {
  renderApp(path);
  await waitFor(() => expect(screen.queryByText("Opening your notes…")).toBeNull());
  expect(screen.queryByText(sentence)).toBeNull();
  act(() => useOfflineMode.setState({ offline: true }));
  expect(await screen.findByText(sentence)).toBeInTheDocument();
  act(() => useOfflineMode.setState({ offline: false }));
  await waitFor(() => expect(screen.queryByText(sentence)).toBeNull());
}

describe("offline, a page that needs a connection says so in its pane", () => {
  it("keeps what the page holds for when the connection is back", async () => {
    renderApp("/console");
    const line = await screen.findByRole("textbox", { name: "Command" });
    await userEvent.type(line, "ls /Work");
    act(() => useOfflineMode.setState({ offline: true }));
    await screen.findByText("The console needs a connection. It's back when you are.");
    expect(screen.queryByRole("textbox", { name: "Command" })).toBeNull();
    act(() => useOfflineMode.setState({ offline: false }));
    expect(await screen.findByRole("textbox", { name: "Command" })).toHaveValue("ls /Work");
  });

  it("the console, whose command line is back once online", async () => {
    await dropsAndComesBack("/console", "The console needs a connection. It's back when you are.");
    expect(screen.getByRole("textbox", { name: "Command" })).toBeInTheDocument();
  });

  it("who wrote what", async () => {
    await dropsAndComesBack("/blame/Work/plan.md", "Who wrote what needs a connection. It's back when you are.");
  });

  it("what's on", async () => {
    await dropsAndComesBack("/me/whats-on", "What's on needs a connection. It's back when you are.");
  });

  it("the board, in the shell, whose tree is the way on", async () => {
    await dropsAndComesBack("/board/Work", "The board needs a connection. It's back when you are.");
    act(() => useOfflineMode.setState({ offline: true }));
    expect(await screen.findByText("The board needs a connection. It's back when you are.")).toBeInTheDocument();
    expect(screen.getByTestId("shell")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /file tree/ })[0]).toBeEnabled();
  });

  it("the calendar, in the shell, whose tree is the way on", async () => {
    await dropsAndComesBack("/calendar/Work", "The calendar needs a connection. It's back when you are.");
    act(() => useOfflineMode.setState({ offline: true }));
    expect(await screen.findByText("The calendar needs a connection. It's back when you are.")).toBeInTheDocument();
    expect(screen.getByTestId("shell")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /file tree/ })[0]).toBeEnabled();
  });

  it("a Settings page, with the entries still there to reach This device", async () => {
    await dropsAndComesBack("/settings/general/appearance", "These settings need a connection. They're back when you are.");
    act(() => useOfflineMode.setState({ offline: true }));
    expect(await screen.findByRole("link", { name: "This device" })).toBeInTheDocument();
  });

  it("but not Settings, This device, each of its tabs at its address", async () => {
    const router = renderApp("/settings/this-device");
    await waitFor(() => expect(screen.queryByText("Opening your notes…")).toBeNull());
    act(() => useOfflineMode.setState({ offline: true }));
    // Offline, the bare address still goes to the first tab, and every tab opens.
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/this-device/overview"));
    expect(await screen.findByRole("tablist", { name: "This device" })).toHaveTextContent("OverviewOfflineAttachmentsDevicesDanger");
    for (const [tab, shows] of [
      ["Offline", "Keep my notes on this device"],
      ["Attachments", "Images and PDFs up to 1 MB come with the notes."],
      ["Devices", "Devices with a copy"],
      ["Danger", "Remove the copy from this device"],
      ["Overview", "Used"],
    ]) {
      await userEvent.click(screen.getByRole("tab", { name: tab }));
      await waitFor(() => expect(screen.getByRole("tabpanel")).toHaveTextContent(shows));
    }
    expect(screen.queryByText("These settings need a connection. They're back when you are.")).toBeNull();
  });
});
