// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";
import { entryView, noteEntry } from "../test/calendar";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const FILE = "/Home Nextcloud/Writing/Plan.md";
const url = "/notes/Home Nextcloud/Writing/Plan.md";
const content = "---\ntags: [flag/todo]\n---\n# Plan\n\nThe pump needs a new controller.\n";
const unreachable =
  "Home Nextcloud can't be reached right now. Kumbu² keeps no copy of drive files, so this file opens again once the server answers. Search still finds it: the index stays here.";

const drive = {
  address: "https://cloud.example.org/remote.php/dav/files/ada/",
  username: "ada",
  passwordEnd: "x7Qe",
  picks: ["/Writing"],
  indexed: 12,
  indexBytes: 360_000,
  status: "ok",
  signedInWithNextcloud: false,
  missing: [],
  indexing: null,
};

const tree = {
  damaged: 0,
  root: {
    name: "Home Nextcloud",
    path: "/Home Nextcloud",
    notes: [],
    folders: [{ name: "Writing", path: "/Home Nextcloud/Writing", folders: [], notes: [{ name: "Plan.md", path: FILE, size: 60 }] }],
  },
};

/** Her drive, whose file reads as `read` answers. */
function server(read: () => Response) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null, publishEnabled: true }),
    "GET /api/vaults": () => json(200, [{ name: "Home Nextcloud", notes: 1, canWrite: true, level: "owner", kind: "webdav" }]),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/drives/Home%20Nextcloud/settings": () => json(200, drive),
    "GET /api/vaults/Home%20Nextcloud/tree": () => json(200, tree),
    [`GET /api/notes${encodeURI(FILE)}`]: read,
    [`GET /api/links${encodeURI(FILE)}`]: () => json(200, []),
    [`GET /api/backlinks${encodeURI(FILE)}`]: () => json(200, []),
    "GET /api/changes": () => json(200, []),
    // Were the flag line, the calendar line or publishing offered, they would show these.
    "GET /api/vaults/Home%20Nextcloud/flag": () => json(200, { flag: "red", inText: null, openTask: false, canWrite: true }),
    "GET /api/vaults/Home%20Nextcloud/calendar/entry": () =>
      json(200, noteEntry(entryView("Plan", { path: FILE, vault: "Home Nextcloud", when: "2026-12-24", firstDay: "2026-12-24", lastDay: "2026-12-24" }))),
    "GET /api/vaults/Home%20Nextcloud/publications": () => json(200, { publications: [], unpublishable: [] }),
  });
}

describe("a drive's file in the reader (WebDAV drives design §6.1)", () => {
  it("A_drive_note_has_no_write_mode_and_says_where_it_was_read", async () => {
    server(() => json(200, { path: FILE, content, version: "etag-1", lastWriter: "", lastWriteAt: "2026-12-13T10:00:00Z", current: true }));
    renderApp(url);

    expect(await screen.findByText("The pump needs a new controller.")).toBeInTheDocument();
    expect(await screen.findByText("Read live from cloud.example.org just now")).toBeInTheDocument();
    expect(screen.getByText("Preview · read-only")).toBeInTheDocument();
    expect(
      screen.getByText("Read-only in this preview: Kumbu² 1.1.0 reads drives but doesn't write to them. To write about this file, use a note in one of your vaults."),
    ).toBeInTheDocument();

    // No Write mode: the button says why, and a double click on the text starts nothing.
    const write = screen.getByRole("button", { name: "Write" });
    expect(write).toBeDisabled();
    expect(write).toHaveAttribute("title", "Read-only in this preview: Kumbu² 1.1.0 reads drives but doesn't write to them.");
    await userEvent.dblClick(screen.getByText("The pump needs a new controller."));
    expect(useEditor.getState().mode).toBe("read");

    // No flags, calendar, board or publication lines, and nothing to publish or mark in the note's menu.
    expect(screen.queryByRole("group", { name: "Flag" })).toBeNull();
    expect(screen.queryByRole("group", { name: "In the calendar" })).toBeNull();
    expect(screen.queryByRole("group", { name: "On the board" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Publication" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Note actions" }));
    const items = screen.getAllByRole("menuitem").map((i) => i.textContent);
    expect(items.length).toBeGreaterThan(0);
    expect(items.filter((i) => /publish/i.test(i ?? ""))).toEqual([]);
  });

  it("says a drive's file gone from the server is gone, with nothing to try again", async () => {
    server(() => json(404, { error: "This file or folder is no longer on the server.", code: "gone" }));
    renderApp(url);

    expect(await screen.findByText("This file or folder is no longer on the server.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("An_unreachable_drive_shows_the_sentence_and_try_again", async () => {
    let reachable = false;
    server(() =>
      reachable
        ? json(200, { path: FILE, content, version: "etag-1", lastWriter: "", lastWriteAt: "2026-12-13T10:00:00Z", current: true })
        : json(502, { error: unreachable, code: "unreachable" }),
    );
    renderApp(url);

    expect(await screen.findByText(unreachable)).toBeInTheDocument();
    reachable = true;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("The pump needs a new controller.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(unreachable)).toBeNull());
  });

  it("shows a drive's file of another kind as a download, never its text", async () => {
    const DATA = "/Home Nextcloud/Writing/data.json";
    const fetch = fakeApi({
      "GET /api/session": () => json(200, { user, previousSignInAt: null }),
      "GET /api/vaults": () => json(200, [{ name: "Home Nextcloud", notes: 1, canWrite: true, level: "owner", kind: "webdav" }]),
      "GET /api/vaults/Home%20Nextcloud/tree": () => json(200, tree),
      [`GET /api/version${encodeURI(DATA)}`]: () =>
        json(200, { path: DATA, version: "etag-2", lastWriter: "", lastWriteAt: "2026-12-13T10:00:00Z", kind: "file", mediaType: "application/json", size: 12 }),
      [`GET /api/files${encodeURI(DATA)}`]: () => new Response('{"secret":1}', { headers: { "Content-Type": "application/json" } }),
      "GET /api/backlinks/*": () => json(200, []),
      "GET /*": () => json(404, { error: "Not here" }),
    });
    renderApp(["/", { pathname: `/view${DATA}`, state: { paths: [DATA] } }]);

    expect(await screen.findByRole("heading", { name: "data.json" })).toBeInTheDocument();
    expect((await screen.findAllByRole("button", { name: "Download" })).length).toBeGreaterThan(0);
    expect(screen.queryByText(/secret/)).toBeNull();
    expect(fetch.mock.calls.some(([r]) => new URL((r as Request).url).pathname === `/api/files${encodeURI(DATA)}`)).toBe(false);
  });
});
