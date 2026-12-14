// SPDX-License-Identifier: AGPL-3.0-or-later
// External notes offline (external notes design §6): an article reads in its main language and stays unwritten; moving,
// renaming and removing it wait for a connection, so the server relinks at once. The copy knows which notes are
// articles from the server's tree, kept with the vault.
import "fake-indexeddb/auto";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { useTree } from "../api/notes";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";
import { useOfflineCopy } from "./copy";
import { useOfflineMode } from "./mode";
import { OfflineSource, setOfflineSource } from "./source";
import { offlineCopy } from "./testCopy";
import { setOfflineWrites } from "./writing";

// The copy is unlocked in this tab already; looking it up again in the browser's own storage, where the tests' copy
// isn't, would lock it.
vi.mock("./mode", async (original) => ({ ...(await original<typeof import("./mode")>()), openCopy: () => Promise.resolve() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setOfflineSource(null);
  setOfflineWrites(null);
  useOfflineCopy.getState().clear();
  useOfflineMode.setState({ offline: false });
  useSession.getState().reset();
  useEditor.getState().reset();
});

const HINT = "Needs a connection: the links to it are updated on the server.";
const refused = () => Promise.reject(new TypeError("Failed to fetch"));
const note = (name: string, source: boolean) => ({ name, path: `/Work/${name}`, size: 9, kind: "note", mediaType: "text/markdown", source });
const serverTree = { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [note("Plan.md", false), note("Schiller.md", true)] } };

/** Work kept on this device with an article (in German, its main language) and a plain note beside it. */
async function withCopy() {
  const copy = await offlineCopy();
  await copy.vaults.Work!.setMeta({ name: "Work" });
  await copy.vaults.Work!.files().writeIf("Schiller.md", null, "# Friedrich Schiller\n\nDeutscher Dichter.\n");
  await copy.vaults.Work!.files().writeIf("Plan.md", null, "# Plan\n");
  useOfflineCopy.getState().set(copy.mirror.header, copy.mirror);
  return copy;
}

/** Online, the server's tree is read: the copy keeps which of its notes are articles. */
async function readTreeOnline() {
  const fetch = fakeApi({ "GET /api/vaults/Work/tree": () => json(200, serverTree) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result, unmount } = renderHook(() => useTree("Work"), { wrapper });
  await waitFor(() => expect(result.current.data).toBeDefined());
  unmount();
  return fetch;
}

/** Then the app starts offline (signed in offline: the session knows the username only), reading from the copy. */
async function startOffline(path: string) {
  const copy = useOfflineCopy.getState().mirror!;
  // The tree's answer is kept as it comes in, without waiting: the copy holds it once its write is through.
  await waitFor(async () => expect((await new OfflineSource(copy).note("/Work/Schiller.md")).source).toBe(true));
  setOfflineSource(new OfflineSource(copy));
  useOfflineMode.setState({ offline: true });
  useSession.getState().signedIn({ user: { ...user, id: "", display: user.username }, previousSignInAt: null });
  const fetch = fakeApi({});
  vi.mocked(fetch).mockImplementation(refused);
  renderApp(path);
  return fetch;
}

const noteMenu = async () => {
  await userEvent.click(await screen.findByRole("button", { name: "Note actions" }));
  return screen.findByRole("menu");
};

it("keeps from the server's tree which notes are articles, and offline an article reads in its main language, unwritten", async () => {
  await withCopy();
  await readTreeOnline();
  const fetch = await startOffline("/notes/Work/Schiller.md");

  expect(await screen.findByRole("heading", { name: "Friedrich Schiller" })).toBeInTheDocument();
  expect(screen.getByText("Deutscher Dichter.")).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Wikipedia article" })).toBeInTheDocument();
  // The editor stays read-only: the text is its source's.
  await waitFor(() => expect(screen.getByRole("button", { name: "Write" })).toBeDisabled());
  expect(fetch.mock.calls.map(([r]) => new URL((r as Request).url).pathname).filter((p) => p.startsWith("/api/wikipedia"))).toEqual([]);
});

it("offline, Rename and Move to trash of an article wait for a connection, and say why", async () => {
  await withCopy();
  await readTreeOnline();
  await startOffline("/notes/Work/Schiller.md");
  await screen.findByRole("heading", { name: "Friedrich Schiller" });

  // The note's bar.
  const bar = screen.getByRole("group", { name: "This note" });
  for (const name of ["Rename or move", "Move to trash"]) {
    const button = within(bar).getByRole("button", { name });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("title", HINT);
  }
  // The note's ⋯.
  const menu = await noteMenu();
  for (const name of ["Rename or move…", "Move to trash"]) {
    const item = within(menu).getByRole("menuitem", { name: new RegExp(`^${name}`) });
    expect(item).toBeDisabled();
    expect(item).toHaveTextContent(HINT);
  }
});

it("offline, the tree marks the article and its row's ⋯ waits for a connection to move or trash it", async () => {
  await withCopy();
  await readTreeOnline();
  await startOffline("/notes/Work/Plan.md");
  await screen.findByRole("heading", { name: "Plan" });
  await userEvent.click(screen.getByRole("button", { name: "Files" }));
  const drawer = await screen.findByRole("dialog", { name: "File tree" });
  expect(await within(drawer).findByRole("img", { name: "Wikipedia article" })).toBeInTheDocument();
  await userEvent.click(within(drawer).getByRole("button", { name: "Actions for Schiller" }));
  const menu = await screen.findByRole("menu");
  for (const name of ["Rename or move…", "Move to trash"]) {
    const item = within(menu).getByRole("menuitem", { name: new RegExp(`^${name}`) });
    expect(item).toBeDisabled();
    expect(item).toHaveTextContent(HINT);
  }
});

it("offline, a plain note beside it is written and trashed as before", async () => {
  await withCopy();
  await readTreeOnline();
  await startOffline("/notes/Work/Plan.md");
  await screen.findByRole("heading", { name: "Plan" });
  expect(screen.queryByRole("region", { name: "Wikipedia article" })).toBeNull();
  await waitFor(() => expect(screen.getByRole("button", { name: "Write" })).toBeEnabled());
  const bar = screen.getByRole("group", { name: "This note" });
  expect(within(bar).getByRole("button", { name: "Move to trash" })).toBeEnabled();
  const menu = await noteMenu();
  const trash = within(menu).getByRole("menuitem", { name: "Move to trash" });
  expect(trash).toBeEnabled();
  expect(trash).not.toHaveTextContent(HINT);
});

it("offline, a Zotero item keeps its Z and its bar, and its PDF stays beneath it with nothing to move it by", async () => {
  const copy = await withCopy();
  await copy.vaults.Work!.files().writeIf("Attention.md", null, "---\nzotero: https://www.zotero.org/anna/items/ANNAITM1\n---\n\n# Attention\n\nTransformers.\n");
  await copy.vaults.Work!.files().writeIf(".zotero/Attention/Attention.pdf", null, "%PDF-1.4\n");
  const tree = {
    damaged: 0,
    root: {
      name: "Work",
      path: "/Work",
      folders: [],
      notes: [note("Plan.md", false), note("Schiller.md", true), { ...note("Attention.md", true), external: "zotero" }],
    },
  };
  const fetch = fakeApi({ "GET /api/vaults/Work/tree": () => json(200, tree) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result, unmount } = renderHook(() => useTree("Work"), { wrapper });
  await waitFor(() => expect(result.current.data).toBeDefined());
  unmount();
  expect(fetch).toHaveBeenCalled();
  await waitFor(async () => expect((await new OfflineSource(useOfflineCopy.getState().mirror!).note("/Work/Attention.md")).external).toBe("zotero"));

  const offline = await startOffline("/notes/Work/Attention.md");
  const bar = await screen.findByRole("region", { name: "Zotero item" });
  // Its address comes with the note: Open in Zotero stands without the state, which isn't asked for offline.
  expect(await within(bar).findByRole("link", { name: /^Open in Zotero/ })).toHaveAttribute("href", "https://www.zotero.org/anna/items/ANNAITM1");
  await userEvent.click(screen.getByRole("button", { name: "Files" }));
  const drawer = await screen.findByRole("dialog", { name: "File tree" });
  const item = await within(drawer).findByRole("button", { name: /^Attention\s*Zotero item$/ });
  expect(within(item).getByRole("img", { name: "Zotero item" })).toHaveTextContent("Z");
  expect(within(drawer).getByRole("img", { name: "Wikipedia article" })).toBeInTheDocument();
  expect(within(drawer).getByRole("button", { name: "PDF of Attention" })).toHaveAttribute("aria-expanded", "true");
  expect(within(drawer).getByRole("button", { name: /^Attention\.pdf/ })).toBeInTheDocument();
  expect(within(drawer).queryByRole("button", { name: "Actions for Attention.pdf" })).toBeNull();
  expect(offline.mock.calls.map(([r]) => new URL((r as Request).url).pathname).filter((p) => p.startsWith("/api/zotero"))).toEqual([]);
});
