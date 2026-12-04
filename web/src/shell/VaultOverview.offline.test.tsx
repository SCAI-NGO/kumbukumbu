// SPDX-License-Identifier: AGPL-3.0-or-later
// The vault list after an offline start: the list was never read, so the phone's overview and the switcher list the
// vaults the copy on this device holds, with nothing the server alone knows.
import "fake-indexeddb/auto";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useLevel } from "../api/notes";
import { useDiscreet } from "../discreet/state";
import { useOfflineCopy } from "../offline/copy";
import { useOfflineMode } from "../offline/mode";
import { OfflineSource, setOfflineSource } from "../offline/source";
import { offlineCopy } from "../offline/testCopy";
import { setOfflineWrites } from "../offline/writing";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";
import VaultSwitcher from "./VaultSwitcher";

// The copy is unlocked in this tab already; looking it up again in the browser's own storage, where the tests' copy
// isn't, would lock it.
vi.mock("../offline/mode", async (original) => ({ ...(await original<typeof import("../offline/mode")>()), openCopy: () => Promise.resolve() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setOfflineSource(null);
  setOfflineWrites(null);
  useOfflineCopy.getState().clear();
  useOfflineMode.setState({ offline: false });
  useSession.getState().reset();
  useEditor.getState().reset();
  useDiscreet.getState().reset();
});

const refused = () => Promise.reject(new TypeError("Failed to fetch"));
const serverList = [
  { id: "v-home", name: "Home", notes: 1, embeddings: "internal", level: "owner", canWrite: true, shared: false },
  { id: "v-work", name: "Work", notes: 6, embeddings: "internal", level: "owner", canWrite: true, shared: false },
];

/**
 * A copy holding Work (writable), Team (read-only) and a vault it never learnt the name of, unlocked in this tab; the
 * app `offline` (signed in offline: the session knows the username only) with the copy as its source, or online, and
 * the vault list answered by `vaults`.
 */
async function withCopy(offline: boolean, vaults: () => Response | Promise<Response>) {
  const copy = await offlineCopy();
  await copy.vaults.Work!.setMeta({ name: "Work" });
  await copy.vaults.Team!.setMeta({ name: "Team" });
  await copy.mirror.adopt("v-other");
  await copy.vaults.Work!.files().writeIf("plan.md", null, "# Plan\n");
  useOfflineCopy.getState().set(copy.mirror.header, copy.mirror);
  if (offline) setOfflineSource(new OfflineSource(copy.mirror));
  useOfflineMode.setState({ offline });
  if (offline) useSession.getState().signedIn({ user: { ...user, id: "", display: user.username }, previousSignInAt: null });
  const fetch = fakeApi({
    "GET /api/session": () => (offline ? refused() : json(200, { user, previousSignInAt: null })),
    "GET /api/vaults": vaults,
    "GET /api/vaults/Home/tree": () => json(200, { damaged: 0, root: { name: "Home", path: "/Home", folders: [], notes: [] } }),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return { copy, fetch, queryClient };
}

const asked = (fetch: ReturnType<typeof fakeApi>) => fetch.mock.calls.map(([r]) => `${(r as Request).method} ${new URL((r as Request).url).pathname}`);
// The Vaults list (UX package spec §11.4): a table, a row per vault, its Notes in a cell.
const overview = async () => (await screen.findByRole("region", { name: "Your vaults" })).querySelector("table")!;
const listed = (table: HTMLElement) => within(table).getAllByRole("row").slice(1).map((r) => `${r.getAttribute("aria-label")} ${within(r).getAllByRole("cell")[1]?.textContent}`);
const entries = (list: HTMLElement) => within(list).getAllByRole("button").map((b) => b.textContent);

describe("after an offline start, the list never read", () => {
  it("the phone's overview lists the vaults kept here, with no count, owner or member line, and a tap opens the tree", async () => {
    const { fetch, queryClient } = await withCopy(true, refused);
    renderApp("/", queryClient);
    // Not under "Your vaults": the copy doesn't know whose they are.
    const list = await screen.findByRole("list", { name: "On this device" });
    expect(screen.getByRole("heading", { level: 1, name: "On this device" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Your vaults" })).toBeNull();
    // The one never named is left out; Team says it is read only, Work nothing the copy doesn't know.
    expect(entries(list)).toEqual(["Team" + "Read only", "Work"]);
    expect(screen.queryByText(/notes?$/)).toBeNull();
    expect(screen.queryByRole("heading", { name: "Shared with me" })).toBeNull();
    expect(screen.queryByText("No vault yet")).toBeNull();

    await userEvent.click(within(list).getByRole("button", { name: /^Work/ }));
    expect(useEditor.getState().activeVault).toBe("Work");
    const drawer = await screen.findByRole("dialog", { name: "File tree" });
    expect(within(drawer).getByRole("heading", { name: "Work" })).toBeInTheDocument();
    expect(await within(drawer).findByRole("button", { name: "plan" })).toBeInTheDocument();

    // Read from the copy: no tree asked of the server, and the list's cache, which the discreet vaults follow, untouched.
    expect(asked(fetch).filter((k) => k.endsWith("/tree"))).toEqual([]);
    expect(queryClient.getQueryData(["vaults"])).toBeUndefined();
  });

  it("the first vault kept here is the active one, and the file tree names it", async () => {
    const { queryClient } = await withCopy(true, refused);
    renderApp("/", queryClient);
    await waitFor(() => expect(useEditor.getState().activeVault).toBe("Team"));
    await userEvent.click(screen.getByRole("button", { name: "Files" }));
    const drawer = await screen.findByRole("dialog", { name: "File tree" });
    expect(within(drawer).getByRole("heading", { name: "Team" })).toBeInTheDocument();
    expect(within(drawer).queryByText("No vault yet")).toBeNull();
  });

  it("on a wide screen, the docked file tree names the first vault kept here", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener: () => {}, removeEventListener: () => {} }));
    const { queryClient } = await withCopy(true, refused);
    renderApp("/", queryClient);
    const sidebar = await screen.findByRole("complementary", { name: "File tree" });
    expect(await within(sidebar).findByRole("heading", { name: "Team" })).toBeInTheDocument();
    expect(within(sidebar).queryByText("No vault yet")).toBeNull();
  });

  it("a read-only vault kept here stays read", async () => {
    const { queryClient } = await withCopy(true, refused);
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => ({ team: useLevel("Team"), work: useLevel("Work") }), { wrapper });
    await waitFor(() => expect(queryClient.getQueryState(["vaults"])?.status).toBe("error"));
    expect(result.current).toEqual({ team: "read", work: "write" });
  });

  it("the switcher lists them as one list, without the owner's actions", async () => {
    const { queryClient } = await withCopy(true, refused);
    useEditor.setState({ activeVault: "Work" });
    const router = createMemoryRouter([{ path: "*", element: <VaultSwitcher onNewVault={() => {}} onRename={() => {}} onMoreVaults={() => {}} /> }], { initialEntries: ["/notes/Work/plan.md"] });
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Switch vault: Work" }));
    await waitFor(() => expect(queryClient.getQueryState(["vaults"])?.status).toBe("error"));
    const popout = screen.getByRole("dialog", { name: "Vaults" });
    expect(entries(within(popout).getByRole("list", { name: "On this device" }))).toEqual(["Team", "Work"]);
    expect(within(popout).queryByRole("list", { name: "Your vaults" })).toBeNull();
    expect(within(popout).queryByText("Shared with me")).toBeNull();
    expect(within(popout).queryByRole("button", { name: /Your name for this vault/ })).toBeNull();
    expect(queryClient.getQueryData(["vaults"])).toBeUndefined();
  });
});

describe("the server's list, when there is one", () => {
  it("online, the overview shows it as before, with the copy unlocked", async () => {
    const { queryClient } = await withCopy(false, () => json(200, serverList));
    renderApp("/", queryClient);
    expect(listed(await overview())).toEqual(["Home 1", "Work 6"]);
  });

  it("online, a list that can't be read says so, and the copy's vaults stand in for nothing", async () => {
    const { queryClient } = await withCopy(false, () => json(500, { error: "Down." }));
    renderApp("/", queryClient);
    expect(await screen.findByText("The server can't be reached right now. Try again in a moment.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Your vaults" })).toBeNull();
  });

  it("offline after it was read, the switcher dims a vault this device doesn't keep, and says so", async () => {
    const { queryClient } = await withCopy(false, () => json(200, serverList));
    useEditor.setState({ activeVault: "Work" });
    const router = createMemoryRouter([{ path: "*", element: <VaultSwitcher onNewVault={() => {}} onRename={() => {}} onMoreVaults={() => {}} /> }], { initialEntries: ["/notes/Work/plan.md"] });
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Switch vault: Work" }));
    const list = await within(screen.getByRole("dialog", { name: "Vaults" })).findByRole("list", { name: "Your vaults" });
    await within(list).findByRole("button", { name: /^Home/ });
    act(() => {
      setOfflineSource(new OfflineSource(useOfflineCopy.getState().mirror!));
      useOfflineMode.setState({ offline: true });
    });
    const home = within(list).getByRole("button", { name: /^Home/ });
    expect(home).toBeDisabled();
    expect(home).toHaveTextContent("HomeNot kept on this device");
    const work = within(list).getByRole("button", { name: /^Work/ });
    expect(work).toBeEnabled();
    expect(work).not.toHaveTextContent("Not kept on this device");

    expect(within(list).getAllByText("Not kept on this device")).toHaveLength(1);

    // Back online, every vault is chosen as before.
    act(() => {
      setOfflineSource(null);
      useOfflineMode.setState({ offline: false });
    });
    expect(within(list).getByRole("button", { name: /^Home/ })).toBeEnabled();
    expect(within(list).queryByText("Not kept on this device")).toBeNull();
  });

  it("offline, a shown discreet vault carries no mark: never kept, the mark would give it away", async () => {
    useDiscreet.setState({ revealed: true });
    const { queryClient } = await withCopy(false, () => json(200, [...serverList, { id: "v-diary", name: "Diary", notes: 2, embeddings: "internal", level: "owner", canWrite: true, shared: false, discreet: true }]));
    useEditor.setState({ activeVault: "Work" });
    const router = createMemoryRouter([{ path: "*", element: <VaultSwitcher onNewVault={() => {}} onRename={() => {}} onMoreVaults={() => {}} /> }], { initialEntries: ["/notes/Work/plan.md"] });
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Switch vault: Work" }));
    const popout = screen.getByRole("dialog", { name: "Vaults" });
    await within(popout).findByRole("button", { name: /^Diary/ });
    act(() => {
      setOfflineSource(new OfflineSource(useOfflineCopy.getState().mirror!));
      useOfflineMode.setState({ offline: true });
    });
    const diary = within(popout).getByRole("button", { name: /^Diary/ });
    expect(diary).toHaveTextContent(/^Diary$/);
    expect(diary).toBeEnabled();
    expect(within(popout).getByRole("button", { name: /^Home/ })).toHaveTextContent("Not kept on this device");
  });

  it("offline after it was read, the overview keeps showing it", async () => {
    const { queryClient } = await withCopy(false, () => json(200, serverList));
    renderApp("/", queryClient);
    expect(listed(await overview())).toEqual(["Home 1", "Work 6"]);
    act(() => {
      setOfflineSource(new OfflineSource(useOfflineCopy.getState().mirror!));
      useOfflineMode.setState({ offline: true });
    });
    // Asked again as the app is on every switch: still the list read online, not the copy's.
    await act(() => queryClient.invalidateQueries({ queryKey: ["vaults"] }));
    expect(listed(await overview())).toEqual(["Home 1", "Work 6"]);
  });
});
