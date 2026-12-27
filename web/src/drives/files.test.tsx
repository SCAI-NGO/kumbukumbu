// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDiscreet } from "../discreet/state";
import { useOfflineMode } from "../offline/mode";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, user } from "../test/app";
import { replaceAll, source } from "../test/source";
import { tryReload } from "../update/apply";
import { useUpdate } from "../update/store";
import { DriveVersionsRow } from "../routes/settings/Data";
import DriveDialogs from "./DriveDialogs";
import DriveUpload from "./DriveUpload";
import { serverPage, showDriveDialog, useDriveDialog } from "./files";

const FILE = "/Home/Notes/Plan.md";
const version = (eTag: string) => ({ eTag, sha256: "aGFzaA==", bom: false, crLf: false });
const text = "/api/drives/Home/text/Notes/Plan.md";
const file = "/api/drives/Home/files/Notes/Plan.md";
const state = "/api/drives/Home/state/Notes/Plan.md";
const settings = {
  address: "https://cloud.example.org/remote.php/dav/files/ada/",
  username: "ada",
  passwordEnd: "x7Qe",
  picks: ["/Notes"],
  indexed: 1,
  indexBytes: 1,
  status: "ok",
  signedInWithNextcloud: false,
  missing: [],
  indexing: null,
  writing: { available: true, allowed: true, checkedAt: null, failed: null, left: [] },
  agentsRead: false,
};
const tree = { damaged: 0, root: { name: "Home", path: "/Home", notes: [], folders: [{ name: "Notes", path: "/Home/Notes", folders: [], notes: [{ name: "Plan.md", path: FILE, size: 7 }] }] } };

beforeEach(() => useSession.setState({ user } as never));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useDriveDialog.getState().close();
  useDiscreet.getState().reset();
  useDiscreet.setState({ gone: new Set(), vaults: new Set() });
  useSession.getState().reset();
  useEditor.getState().reset();
});

function setup(handlers: Parameters<typeof fakeApi>[0], element = <DriveDialogs />) {
  const fetch = fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null, maxFileBytes: 1000 }),
    "GET /api/drives/Home/settings": () => json(200, settings),
    "GET /api/vaults/Home/tree": () => json(200, tree),
    "GET /api/account/drive-versions": () => json(200, { days: 30, versions: [] }),
    "GET /api/account/drive-writes": () => json(200, []),
    ...handlers,
  });
  const router = createMemoryRouter([{ path: "*", element }], { initialEntries: ["/"] });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  const calls = (key: string) => fetch.mock.calls.map(([r]) => r as Request).filter((r) => `${r.method} ${new URL(r.url).pathname}` === key);
  return { calls, router };
}

// The editor loads by itself, slowly the first time.
const write = async (to: string) => replaceAll(source(await screen.findByRole("textbox", {}, { timeout: 4000 })), to);

describe("a drive's text in its editor (writing to drives design §9)", () => {
  it("saves over the version she opened, then over the one that save made", async () => {
    let saves = 0;
    const { calls } = setup({ [`GET ${text}`]: () => json(200, { text: "# Plan\n", version: version("e1") }), [`PUT ${text}`]: () => json(200, { version: version(`e${++saves + 1}`), kept: "k" }) });
    showDriveDialog({ kind: "edit", path: FILE, draft: null });
    await write("one");
    await userEvent.click(screen.getByRole("button", { name: "Save to Home" }));
    await screen.findByText("Saved. The version before is kept.");
    await write("two");
    await userEvent.click(screen.getByRole("button", { name: "Save to Home" }));
    await waitFor(() => expect(calls(`PUT ${text}`)).toHaveLength(2));
    const bodies = await Promise.all(calls(`PUT ${text}`).map((r) => r.json() as Promise<{ text: string; version: { eTag: string } }>));
    expect(bodies.map((b) => [b.text, b.version.eTag])).toEqual([
      ["one", "e1"],
      ["two", "e2"],
    ]);
  });

  it("keeps her text when someone else saved meanwhile, and overwrites nothing", async () => {
    let now = "# Plan\n";
    const { calls } = setup({
      [`GET ${text}`]: () => json(200, { text: now, version: version("e1") }),
      [`PUT ${text}`]: () => json(409, { error: "Someone else changed this file meanwhile.", code: "changed" }),
    });
    showDriveDialog({ kind: "edit", path: FILE, draft: null });
    await write("mine");
    now = "theirs";
    await userEvent.click(screen.getByRole("button", { name: "Save to Home" }));
    expect(await screen.findByText(/Someone else changed this file meanwhile, so nothing was saved/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save to Home" })).toBeDisabled();
    expect(source(screen.getByRole("textbox")).value).toBe("mine");
    await userEvent.click(screen.getByRole("button", { name: "Compare" }));
    expect(await screen.findByText("theirs")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy my text" })).toBeInTheDocument();
    expect(calls(`PUT ${text}`)).toHaveLength(1);
  });

  it("says a locked file is locked, and can be saved again", async () => {
    setup({ [`GET ${text}`]: () => json(200, { text: "a", version: version("e1") }), [`PUT ${text}`]: () => json(409, { error: "Someone has this file open.", code: "locked" }) });
    showDriveDialog({ kind: "edit", path: FILE, draft: null });
    await write("b");
    await userEvent.click(screen.getByRole("button", { name: "Save to Home" }));
    expect(await screen.findByText("Someone has this file open.")).toBeInTheDocument();
    expect(screen.queryByText(/so nothing was saved/)).toBeNull();
    expect(screen.getByRole("button", { name: "Save to Home" })).toBeEnabled();
  });

  it("marks unsaved text beside the title, for as long as it is unsaved", async () => {
    setup({ [`GET ${text}`]: () => json(200, { text: "a", version: version("e1") }), [`PUT ${text}`]: () => json(200, { version: version("e2"), kept: "k" }) });
    showDriveDialog({ kind: "edit", path: FILE, draft: null });
    await screen.findByRole("textbox");
    expect(screen.queryByText(/Unsaved changes/)).toBeNull();
    await write("b");
    expect(screen.getByText(/Unsaved changes/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save to Home" }));
    await screen.findByText(/^Saved\./);
    expect(screen.queryByText(/Unsaved changes/)).toBeNull();
  });

  it("asks before unsaved text is left, by Close or by going elsewhere, and keeps it over a session that ended", async () => {
    const { router } = setup({ [`GET ${text}`]: () => json(200, { text: "a", version: version("e1") }) });
    showDriveDialog({ kind: "edit", path: FILE, draft: null });
    await write("b");
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    void router.navigate("/elsewhere");
    await screen.findByRole("alertdialog", { name: "Unsaved changes" });
    expect(router.state.location.pathname).toBe("/");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(router.state.location.pathname).toBe("/");

    cleanup();
    setup({});
    expect(source(await screen.findByRole("textbox")).value).toBe("b");
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    await userEvent.click(await screen.findByRole("button", { name: "Discard" }));
    expect(useDriveDialog.getState().open).toBeNull();
  });

  it("discards on going elsewhere, with nothing saved", async () => {
    const { router, calls } = setup({ [`GET ${text}`]: () => json(200, { text: "a", version: version("e1") }) });
    showDriveDialog({ kind: "edit", path: FILE, draft: null });
    await write("b");
    void router.navigate("/elsewhere");
    await userEvent.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/elsewhere"));
    expect(useDriveDialog.getState().open).toBeNull();
    expect(calls(`PUT ${text}`)).toHaveLength(0);
  });

  it.each(["Close", "going elsewhere"])("saves on leaving by %s, and leaves only once it is saved", async (way) => {
    let answer!: (r: Response) => void;
    const { router, calls } = setup({ [`GET ${text}`]: () => json(200, { text: "a", version: version("e1") }), [`PUT ${text}`]: () => new Promise<Response>((resolve) => (answer = resolve)) });
    showDriveDialog({ kind: "edit", path: FILE, draft: null });
    await write("b");
    if (way === "Close") await userEvent.click(screen.getByRole("button", { name: "Close" }));
    else void router.navigate("/elsewhere");
    await userEvent.click(await screen.findByRole("button", { name: "Save" }));
    const asked = within(screen.getByRole("alertdialog"));
    expect(asked.getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(asked.getByRole("button", { name: "Discard" })).toBeDisabled();
    expect(useDriveDialog.getState().open).not.toBeNull();
    expect(router.state.location.pathname).toBe("/");
    await act(async () => answer(json(200, { version: version("e2"), kept: "k" })));
    await waitFor(() => expect(useDriveDialog.getState().open).toBeNull());
    expect(router.state.location.pathname).toBe(way === "Close" ? "/" : "/elsewhere");
    expect(calls(`PUT ${text}`)).toHaveLength(1);
  });

  it("stays with her text and says why when saving on leaving fails, and offers no Save where none is possible", async () => {
    const { router } = setup({
      [`GET ${text}`]: () => json(200, { text: "a", version: version("e1") }),
      [`PUT ${text}`]: () => json(409, { error: "Someone else changed this file meanwhile.", code: "changed" }),
    });
    showDriveDialog({ kind: "edit", path: FILE, draft: null });
    await write("b");
    void router.navigate("/elsewhere");
    await userEvent.click(await screen.findByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Someone else changed this file meanwhile, so nothing was saved/)).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(source(screen.getByRole("textbox")).value).toBe("b");
    expect(router.state.location.pathname).toBe("/");
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    const asked = within(await screen.findByRole("alertdialog", { name: "Unsaved changes" }));
    expect(asked.queryByRole("button", { name: "Save" })).toBeNull();
    await userEvent.click(asked.getByRole("button", { name: "Discard" }));
    expect(useDriveDialog.getState().open).toBeNull();
  });

  it("offers no second try where nobody knows whether the first was made", async () => {
    setup({ [`GET ${text}`]: () => json(200, { text: "a", version: version("e1") }), [`PUT ${text}`]: () => json(502, { error: "Nothing tells whether the server made this change.", code: "unknown" }) });
    showDriveDialog({ kind: "edit", path: FILE, draft: null });
    await write("b");
    await userEvent.click(screen.getByRole("button", { name: "Save to Home" }));
    expect(await screen.findByText("Nothing tells whether the server made this change.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Compare" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save to Home" })).toBeDisabled();
  });

  it("takes no answer to an earlier save for the text opened since", async () => {
    let answer!: (r: Response) => void;
    setup({ [`GET ${text}`]: () => json(200, { text: "a", version: version("e1") }), [`PUT ${text}`]: () => new Promise<Response>((resolve) => (answer = resolve)) });
    showDriveDialog({ kind: "edit", path: FILE, draft: null });
    await write("b");
    await userEvent.click(screen.getByRole("button", { name: "Save to Home" }));
    act(() => useDriveDialog.getState().close());
    act(() => showDriveDialog({ kind: "edit", path: FILE, draft: { base: "a", text: "c", version: version("e1") } }));
    await act(async () => answer(json(200, { version: version("e2"), kept: "k" })));
    expect(useDriveDialog.getState().open).toMatchObject({ draft: { base: "a", text: "c", version: { eTag: "e1" } } });
  });

  describe("while the session ends or a discreet drive is hidden", () => {
    const edit = { kind: "edit" as const, path: FILE, draft: { base: "a", text: "b", version: version("e1") } };
    const signIn = (id = user.id) => useSession.setState({ user: { ...user, id }, signedOut: false } as never);
    const reveal = () => {
      useDiscreet.getState().setFromSession({ available: true, revealed: true, until: null } as never);
      useDiscreet.getState().setFromVaults([{ name: "Home", discreet: true }]);
    };

    it("keeps the text of an ordinary drive, holds updates, and warns before the page goes", async () => {
      signIn();
      useDiscreet.getState().setFromVaults([{ name: "Home" }]);
      showDriveDialog(edit);
      useUpdate.setState({ available: { semver: "9.9.9", sha: "abc" } } as never);
      const reload = vi.fn();
      useSession.getState().end();
      expect(await tryReload("auto", reload)).toBe(false);
      expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
      // Offline, a person has no id yet.
      signIn("");
      expect(useDriveDialog.getState().open).toBeNull();
      useDiscreet.getState().setFromVaults([{ name: "Home" }]);
      expect(useDriveDialog.getState().open).toEqual(edit);
      useDriveDialog.getState().close();
      expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
      useUpdate.setState({ available: null });
    });

    it("shows nothing of a discreet drive in the next session until she shows it", () => {
      signIn();
      reveal();
      showDriveDialog(edit);
      useSession.getState().end();
      signIn();
      expect(useDriveDialog.getState().open).toBeNull();
      // The list names it still, or already, while it is hidden.
      useDiscreet.getState().setFromVaults([{ name: "Home", discreet: true }]);
      expect(useDriveDialog.getState().open).toBeNull();
      reveal();
      expect(useDriveDialog.getState().open).toEqual(edit);
    });

    it("shows nothing of a drive made discreet elsewhere while the session was over", () => {
      signIn();
      useDiscreet.getState().setFromVaults([{ name: "Home" }, { name: "Work" }]);
      showDriveDialog(edit);
      useSession.getState().end();
      signIn();
      useDiscreet.getState().setFromVaults([{ name: "Work" }]);
      expect(useDriveDialog.getState().open).toBeNull();
      reveal();
      expect(useDriveDialog.getState().open).toEqual(edit);
    });

    it("puts it aside when a list read later no longer names the drive, not while there is none or only the offline copy's", () => {
      signIn();
      useDiscreet.getState().setFromVaults([{ name: "Home" }, { name: "Work" }]);
      showDriveDialog(edit);
      useDiscreet.getState().setFromVaults([]);
      expect(useDriveDialog.getState().open).toEqual(edit);
      useOfflineMode.setState({ offline: true });
      useDiscreet.getState().setFromVaults([{ name: "Work" }]);
      expect(useDriveDialog.getState().open).toEqual(edit);
      useOfflineMode.setState({ offline: false });
      // Online again, the session may be read before the list.
      useDiscreet.getState().setFromSession(undefined);
      expect(useDriveDialog.getState().open).toEqual(edit);
      useDiscreet.getState().setFromVaults([]);
      useDiscreet.getState().setFromVaults([{ name: "Work" }]);
      expect(useDriveDialog.getState().open).toBeNull();
      reveal();
      expect(useDriveDialog.getState().open).toEqual(edit);
    });

    it("brings the text back once the drive is an ordinary one again", () => {
      signIn();
      useDiscreet.getState().setFromVaults([{ name: "Home" }]);
      showDriveDialog(edit);
      hide();
      useDiscreet.getState().setFromVaults([{ name: "Work" }]);
      expect(useDriveDialog.getState().open).toBeNull();
      useDiscreet.getState().setFromVaults([{ name: "Home" }, { name: "Work" }]);
      expect(useDriveDialog.getState().open).toEqual(edit);
    });

    const hide = () => {
      useDiscreet.setState({ gone: new Set(["Home"]) });
      useDiscreet.getState().reset();
    };

    it("loses none of several texts, and brings each back once nothing is in its place", () => {
      const other = { ...edit, path: "/Home/Notes/Other.md" };
      signIn();
      reveal();
      showDriveDialog(edit);
      hide();
      showDriveDialog({ kind: "versions" });
      reveal();
      showDriveDialog(other);
      hide();
      reveal();
      expect(useDriveDialog.getState().open).toEqual(edit);
      useDriveDialog.getState().close();
      expect(useDriveDialog.getState().open).toEqual(other);
      useDriveDialog.getState().close();
      expect(useDriveDialog.getState().open).toBeNull();
    });

    it("takes the answer to a save made just before the drive was hidden", () => {
      signIn();
      reveal();
      showDriveDialog(edit);
      const { opening, keep } = useDriveDialog.getState();
      hide();
      keep(opening, (now) => ({ base: "b", text: now!.text, version: version("e2") }));
      reveal();
      expect(useDriveDialog.getState()).toMatchObject({ opening, open: { draft: { base: "b", text: "b", version: { eTag: "e2" } } } });
    });

    it("puts the text aside when the drive is hidden, and forgets it for anyone else", () => {
      signIn();
      reveal();
      showDriveDialog(edit);
      hide();
      expect(useDriveDialog.getState().open).toBeNull();
      useSession.getState().end();
      useSession.setState({ user: { ...user, id: "x", username: "someone-else" } } as never);
      reveal();
      expect(useDriveDialog.getState().open).toBeNull();
    });
  });

  it("goes with the person: another one signed in doesn't find the text", () => {
    showDriveDialog({ kind: "edit", path: FILE, draft: { base: "a", text: "b", version: version("e1") } });
    useSession.setState({ user: null } as never);
    useSession.setState({ user: { ...user, id: "x", username: "someone-else" } } as never);
    useDiscreet.getState().setFromVaults([{ name: "Home" }]);
    expect(useDriveDialog.getState().open).toBeNull();
  });
});

describe("deleting a drive's file", () => {
  it("deletes the version it showed, and says until when a copy is kept", async () => {
    const { calls } = setup({
      [`GET ${state}`]: () => json(200, { path: FILE, size: 7, modified: "2026-12-01T10:00:00Z", etag: "e1", keptUntil: "2027-01-21T10:00:00Z" }),
      [`DELETE ${file}`]: () => json(200, { version: null, kept: "k" }),
    });
    showDriveDialog({ kind: "delete", path: FILE });
    const dialog = await screen.findByRole("alertdialog", { name: "Delete Plan.md from Home?" });
    expect(await within(dialog).findByText(/A copy is kept for you until January 21, 2027|until 21 January 2027/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await within(dialog).findByText(/Plan.md was deleted\. A copy is kept until/)).toBeInTheDocument();
    expect(new URL(calls(`DELETE ${file}`)[0].url).searchParams.get("etag")).toBe("e1");
  });

  it("deletes nothing that can't be kept, and shows the way to the server", async () => {
    setup({ [`GET ${state}`]: () => json(200, { path: FILE, size: 7, modified: null, etag: null, keptUntil: "2027-01-21T10:00:00Z" }) });
    showDriveDialog({ kind: "delete", path: FILE });
    expect(await screen.findByText(/can't keep a copy and doesn't delete it/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    expect(await screen.findByRole("link", { name: "Open the server" })).toHaveAttribute("href", "https://cloud.example.org/");
  });

  it("tries nothing twice where the outcome isn't known", async () => {
    setup({
      [`GET ${state}`]: () => json(200, { path: FILE, size: 7, modified: null, etag: "e1", keptUntil: "2027-01-21T10:00:00Z" }),
      [`DELETE ${file}`]: () => json(502, { error: "Nothing tells whether the server made this change.", code: "unknown" }),
    });
    showDriveDialog({ kind: "delete", path: FILE });
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Nothing tells whether the server made this change.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });
});

describe("kept versions", () => {
  const kept = (id: string, vault: string | null, path: string, deletable = true) => ({ id, vault, driveName: vault ?? "Old cloud", path, size: 7, at: "2026-12-20T10:00:00Z", expiresAt: "2027-01-19T10:00:00Z", modified: null, deletable });

  it("shows one file's, and deletes one only once asked", async () => {
    const { calls } = setup({
      "GET /api/account/drive-versions": () => json(200, { days: 30, versions: [kept("a", "Home", "/Notes/Plan.md"), kept("b", "Home", "/Notes/Other.md")] }),
      "DELETE /api/account/drive-versions/a": () => new Response(null, { status: 204 }),
    });
    showDriveDialog({ kind: "versions", path: FILE });
    const dialog = await screen.findByRole("dialog", { name: "Earlier versions: Plan.md" });
    expect(await within(dialog).findByText("Home/Notes/Plan.md")).toBeInTheDocument();
    expect(within(dialog).queryByText("Home/Notes/Other.md")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Delete all kept versions" })).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: /^Delete Plan\.md/ }));
    expect(calls("DELETE /api/account/drive-versions/a")).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete now" }));
    await waitFor(() => expect(calls("DELETE /api/account/drive-versions/a")).toHaveLength(1));
  });

  it("restores over the file that is there now, as she saw it, and says what is kept and what stays lost", async () => {
    let body: unknown;
    setup({
      "GET /api/account/drive-versions": () => json(200, { days: 30, versions: [kept("a", "Home", "/Notes/Plan.md")] }),
      [`GET ${state}`]: () => json(200, { name: "Plan.md", size: 7, modified: null, etag: "e1", keptUntil: "2027-01-21T10:00:00Z" }),
      "POST /api/account/drive-versions/a/restore": async (r) => {
        body = await r.json();
        return json(200, { kept: "b", version: null });
      },
    });
    showDriveDialog({ kind: "versions", path: FILE });
    await userEvent.click(await screen.findByRole("button", { name: /^Restore Plan\.md/ }));
    expect(await screen.findByText(/^Plan\.md on Home is replaced by this version\. The file as it is now is kept first, until .*2027/)).toBeInTheDocument();
    expect(screen.getByText(/Shares, comments and the server's own versions/)).toBeInTheDocument();
    expect(body).toBeUndefined();
    await userEvent.click(screen.getByRole("button", { name: "Restore" }));
    expect(await screen.findByText("Plan.md is back on Home.")).toBeInTheDocument();
    expect(body).toEqual({ etag: "e1" });
  });

  it("restores a deleted file as a new one, and offers no way over a file it can't change", async () => {
    let body: unknown;
    setup({
      "GET /api/account/drive-versions": () => json(200, { days: 30, versions: [kept("a", "Home", "/Notes/Plan.md"), kept("b", "Home", "/Notes/beach.jpg")] }),
      [`GET ${state}`]: () => json(404, { error: "This file is no longer on the server.", code: "gone" }),
      [`GET ${state.replace("Plan.md", "beach.jpg")}`]: () => json(200, { name: "beach.jpg", size: 7, modified: null, etag: "e1", keptUntil: "2027-01-21T10:00:00Z" }),
      "POST /api/account/drive-versions/a/restore": async (r) => {
        body = await r.json();
        return json(409, { error: "A file of this name is there already, and Kumbu² never uploads onto one.", code: "exists" });
      },
    });
    showDriveDialog({ kind: "versions" });
    await userEvent.click(await screen.findByRole("button", { name: /^Restore beach\.jpg/ }));
    expect(await screen.findByText(/Kumbu² replaces only Markdown and Python files/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Restore" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /^Restore Plan\.md/ }));
    expect(await screen.findByText("Plan.md is no longer on Home, so it comes back as a new file.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Restore" }));
    expect(await screen.findByText("A file of this name is there already, and Kumbu² never uploads onto one.")).toBeInTheDocument();
    expect(body).toEqual({ etag: null });
  });

  it("gives a drive's versions as a ZIP only with the password", async () => {
    const { calls } = setup({
      "GET /api/account/drive-versions": () => json(200, { days: 30, versions: [kept("a", "Home", "/Notes/Plan.md")] }),
      "POST /api/export/ticket": () => json(200, { ticket: "t1", expiresAt: "2026-12-22T10:00:00Z" }),
    });
    const hrefs: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      hrefs.push(this.getAttribute("href")!);
    });
    showDriveDialog({ kind: "versions", vault: "Home" });
    await userEvent.click(await screen.findByRole("button", { name: "Download all as a ZIP…" }));
    expect(calls("POST /api/export/ticket")).toHaveLength(0);
    const dialog = await screen.findByRole("alertdialog", { name: "Download kept versions" });
    await userEvent.type(within(dialog).getByLabelText(/password/i, { selector: "input" }), "correct horse battery");
    await userEvent.click(within(dialog).getByRole("button", { name: "Export" }));
    await waitFor(() => expect(hrefs).toHaveLength(1));
    expect(hrefs[0]).toMatch(/^\/api\/account\/drive-versions\/export\?tz=.*&vault=Home&ticket=t1$/);
    click.mockRestore();
  });

  it("shows every drive's, a removed one's too, with the days and the record", async () => {
    const { calls } = setup({
      "GET /api/account/drive-versions": () => json(200, { days: 30, versions: [kept("a", null, "/Notes/Plan.md", false)] }),
      "GET /api/account/drive-writes": () => json(200, [{ id: "w1", at: "2026-12-20T10:00:00Z", vault: "Home", driveName: "Home", path: "/Notes/Plan.md", action: "delete", outcome: "unknown", agent: "Claude", approvedBy: "ada", version: "a", keptUntil: null, size: 7 }]),
      "PUT /api/account/drive-versions/days": () => json(200, { days: 60, versions: [] }),
    });
    showDriveDialog({ kind: "versions" });
    const dialog = await screen.findByRole("dialog", { name: "Kept versions of drives" });
    expect(await within(dialog).findByText("Old cloud (removed) /Notes/Plan.md")).toBeInTheDocument();
    // Still needed for a write under way.
    expect(within(dialog).queryByRole("button", { name: /^Delete Plan\.md/ })).toBeNull();
    const days = within(dialog).getByRole("spinbutton");
    await userEvent.clear(days);
    await userEvent.type(days, "91");
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.clear(days);
    await userEvent.type(days, "60");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("PUT /api/account/drive-versions/days")).toHaveLength(1));
    await userEvent.click(within(dialog).getByRole("button", { name: "Record" }));
    expect(await within(dialog).findByText(/Claude, approved by ada · outcome unknown · copy no longer kept/)).toBeInTheDocument();
  });
});

describe("the row of kept versions in the account's settings", () => {
  const entry = { id: "w1", at: "2026-12-20T10:00:00Z", vault: null, driveName: "Old cloud", path: "/a.md", action: "create", outcome: "done", agent: null, approvedBy: null, version: null, keptUntil: null, size: 7 };

  it.each([
    ["shows once only the record has something", [entry], true],
    ["is left out when there is nothing at all", [], false],
  ])("%s", async (_, entries, shown) => {
    const { calls } = setup({ "GET /api/vaults": () => json(200, []), "GET /api/account/drive-writes": () => json(200, entries) }, <DriveVersionsRow />);
    await waitFor(() => expect(calls("GET /api/account/drive-writes")).toHaveLength(1));
    if (shown) expect(await screen.findByText("Kept versions of drives")).toBeInTheDocument();
    else expect(screen.queryByText("Kept versions of drives")).toBeNull();
  });
});

describe("uploading to a drive", () => {
  it("sends new files one by one, and says of each refused one why", async () => {
    const sent: string[] = [];
    class FakeRequest {
      upload = {} as { onprogress?: (e: object) => void };
      onload?: () => void;
      status = 0;
      responseText = "";
      private url = "";
      open(_: string, url: URL) {
        this.url = url.pathname;
      }
      setRequestHeader() {}
      getAllResponseHeaders = () => "content-type: application/json";
      send() {
        sent.push(this.url);
        this.status = this.url.endsWith("late.txt") ? 409 : 200;
        this.responseText = this.status === 409 ? '{"error":"Nothing was replaced: the name is taken.","code":"exists"}' : '{"version":null,"kept":null}';
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("XMLHttpRequest", FakeRequest);
    const picked = [
      { path: "new.docx", file: new File(["x"], "new.docx") },
      { path: "Sub/in.txt", file: new File(["x"], "in.txt") },
      { path: "late.txt", file: new File(["x"], "late.txt") },
    ];
    setup({}, <DriveUpload folder="/Home/Notes" dropped={picked} />);
    expect(await screen.findByText("Uploaded")).toBeInTheDocument();
    expect(await screen.findByText("Nothing was replaced: the name is taken.")).toBeInTheDocument();
    expect(screen.getByText(/^In a folder:/)).toBeInTheDocument();
    await screen.findByRole("button", { name: "Close" });
    expect(sent).toEqual(["/api/drives/Home/files/Notes/new.docx", "/api/drives/Home/files/Notes/late.txt"]);
  });
});

it("finds the server's own page, over HTTPS only", () => {
  expect(serverPage("https://cloud.example.org/nc/remote.php/dav/files/ada/")).toBe("https://cloud.example.org/nc/");
  expect(serverPage("https://dav.example.org/files/")).toBe("https://dav.example.org/");
  expect(serverPage("javascript:alert(1)")).toBeNull();
});
