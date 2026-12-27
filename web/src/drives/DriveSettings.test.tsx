// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { fakeApi, json } from "../test/app";
import DriveSettings from "./DriveSettings";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useEditor.getState().reset();
});

const MB = 1024 ** 2;
const view = (more: object = {}) => ({
  address: "https://cloud.example.org/remote.php/dav/files/chris/",
  username: "chris",
  passwordEnd: "4f2a",
  picks: ["/Documents/Notes"],
  indexed: 612,
  indexBytes: 18 * MB,
  status: "ok",
  signedInWithNextcloud: false,
  missing: [],
  indexing: null,
  writing: { available: true, allowed: false, checkedAt: null, failed: null, left: [] },
  agentsRead: false,
  ...more,
});
const folder = (path: string, hasChildren = true) => ({ name: path.slice(path.lastIndexOf("/") + 1), path, folder: true, size: null, folderSize: MB, hasChildren, picked: false });

type Handlers = Parameters<typeof fakeApi>[0];

function setup(drive: object = view(), handlers: Handlers = {}, allowed = true, removing = false) {
  const fetch = fakeApi({
    "GET /api/account/drives": () => json(200, { allowed }),
    "GET /api/drives/Cloud/settings": () => json(200, drive),
    "GET /api/vaults": () => json(200, [{ id: "v9", name: "Cloud", notes: 0, kind: "webdav", canWrite: false, level: "owner" }]),
    "GET /api/drives/browse": (r) =>
      json(200, new URL(r.url).searchParams.get("folder") === "/Documents" ? [folder("/Documents/Notes", false), folder("/Documents/Papers", false)] : [folder("/Documents")]),
    "GET /api/drives/count": () => json(200, { files: 1, indexable: 1, capped: false }),
    ...handlers,
  });
  const onClose = vi.fn();
  const router = createMemoryRouter([{ path: "*", element: <DriveSettings vault="Cloud" onClose={onClose} removing={removing} /> }], { initialEntries: ["/notes/Cloud/Documents/Notes/a.md"] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  const calls = (key: string) => fetch.mock.calls.map(([r]) => r as Request).filter((r) => `${r.method} ${new URL(r.url).pathname}` === key);
  return { onClose, calls, client };
}

const settings = () => screen.findByRole("dialog", { name: "Cloud" });

describe("DriveSettings", () => {
  it("shows the server, the password by its last four, the folders, the index and how changes are checked", async () => {
    setup();
    const d = await settings();
    expect(await within(d).findByText("https://cloud.example.org/remote.php/dav/files/chris/")).toBeInTheDocument();
    expect(within(d).getByText("chris, app password ending 4f2a, sealed under your key")).toBeInTheDocument();
    expect(within(d).getByText("/Documents/Notes")).toBeInTheDocument();
    expect(within(d).getByText("612 files, 18 MB of embeddings and link targets, sealed under your key. No text.")).toBeInTheDocument();
    expect(within(d).getByText(/Checked every 15 minutes/)).toBeInTheDocument();
    expect(within(d).getByRole("button", { name: "Replace password" })).toBeInTheDocument();
    expect(within(d).queryByRole("button", { name: "Sign in again" })).not.toBeInTheDocument();
  });

  it("keeps the folders as they are where her admin has taken drives away", async () => {
    setup(view(), {}, false);
    const d = await settings();
    await within(d).findByRole("button", { name: "Replace password" });
    await new Promise((r) => setTimeout(r, 20));
    expect(within(d).queryByRole("button", { name: "Change folders" })).not.toBeInTheDocument();
  });

  it("names a picked folder the server no longer has", async () => {
    setup(view({ missing: ["/Documents/Notes"] }));
    expect(await within(await settings()).findByText("The folder /Documents/Notes isn't on the server any more.")).toBeInTheDocument();
  });

  it("Settings_change_folders_reopens_the_picker_with_current_picks", async () => {
    const { calls } = setup(view(), { "PUT /api/drives/Cloud/picks": () => json(200, view({ picks: ["/Documents/Notes", "/Documents/Papers"] })) });
    await userEvent.click(await within(await settings()).findByRole("button", { name: "Change folders" }));
    expect(await screen.findByRole("checkbox", { name: "Notes" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("checkbox", { name: "Documents" })).toHaveAttribute("aria-checked", "mixed");
    expect(new URL(calls("GET /api/drives/browse")[0].url).searchParams.get("vault")).toBe("Cloud");
    await userEvent.click(screen.getByRole("checkbox", { name: "Papers" }));
    await userEvent.click(screen.getByRole("button", { name: "Save folders" }));
    await vi.waitFor(() => expect(calls("PUT /api/drives/Cloud/picks")).toHaveLength(1));
    expect(await calls("PUT /api/drives/Cloud/picks")[0].json()).toEqual({ picks: ["/Documents/Notes", "/Documents/Papers"] });
    // Back in the settings, with the folders as saved.
    expect(await within(await settings()).findByText("/Documents/Notes, /Documents/Papers")).toBeInTheDocument();
  });

  it("replaces the password, probed by the server first", async () => {
    const { calls } = setup(view(), { "PUT /api/drives/Cloud/password": () => json(200, view({ passwordEnd: "9z9z" })) });
    await userEvent.click(await within(await settings()).findByRole("button", { name: "Replace password" }));
    await userEvent.type(screen.getByLabelText("New app password"), "yyyyy-yyyyy-yyyyy-9z9z");
    await userEvent.click(screen.getByRole("button", { name: "Save password" }));
    expect(await screen.findByText("chris, app password ending 9z9z, sealed under your key")).toBeInTheDocument();
    expect(await calls("PUT /api/drives/Cloud/password")[0].json()).toEqual({ password: "yyyyy-yyyyy-yyyyy-9z9z" });
  });

  it("Remove_says_nothing_on_the_server_changes", async () => {
    const { calls } = setup(view(), { "POST /api/vaults/Cloud/delete": () => json(200, { revoked: false }) });
    const d = await settings();
    expect(await within(d).findByText("Removing the drive deletes its index and the sealed password here. Nothing on the server changes.")).toBeInTheDocument();
    await userEvent.click(within(d).getByRole("button", { name: "Remove drive" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Remove Cloud?" });
    expect(within(confirm).getByText(/Nothing on the server changes\./)).toBeInTheDocument();
    expect(within(confirm).getByText(/The app password you typed stays valid on the server until you revoke it there/)).toBeInTheDocument();
    await userEvent.type(within(confirm).getByLabelText("Your password"), "secret");
    await userEvent.click(within(confirm).getByRole("button", { name: "Remove Cloud" }));
    expect(await screen.findByText("Cloud was removed. Nothing on the server changed.")).toBeInTheDocument();
    expect(await calls("POST /api/vaults/Cloud/delete")[0].json()).toEqual({ password: "secret", confirm: "Cloud" });
  });

  it("Settings_of_a_signed_in_drive_offer_sign_in_again", async () => {
    const open = vi.fn(() => null);
    vi.stubGlobal("open", open);
    const { calls } = setup(view({ signedInWithNextcloud: true }), {
      "POST /api/drives/Cloud/nextcloud": () => json(200, { flow: "f2", loginUrl: "https://cloud.example.org/login/v2/flow/xyz" }),
      "POST /api/drives/nextcloud/f2/poll": () => json(200, { state: "signed-in", server: "https://cloud.example.org/remote.php/dav/files/chris/", name: "Cloud", username: "chris" }),
    });
    const d = await settings();
    expect(await within(d).findByText("Signed in with Nextcloud as chris")).toBeInTheDocument();
    expect(within(d).queryByRole("button", { name: "Replace password" })).not.toBeInTheDocument();
    await userEvent.click(within(d).getByRole("button", { name: "Sign in again" }));
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith("https://cloud.example.org/login/v2/flow/xyz", "_blank", "noopener,noreferrer"));
    expect(within(d).getByText("Finish signing in in the Nextcloud tab.")).toBeInTheDocument();
    expect(await within(d).findByText("Signed in again.", {}, { timeout: 4000 })).toBeInTheDocument();
    expect(calls("POST /api/drives/Cloud/nextcloud")).toHaveLength(1);
  });

  it("waits for the drive's settings before it says what becomes of the app password", async () => {
    let answer = () => {};
    setup(view(), { "GET /api/drives/Cloud/settings": () => new Promise((resolve) => (answer = () => resolve(json(200, view({ signedInWithNextcloud: true }))))) }, true, true);
    const confirm = await screen.findByRole("alertdialog", { name: "Remove Cloud?" });
    await userEvent.type(within(confirm).getByLabelText("Your password"), "secret");
    expect(within(confirm).queryByText(/you typed/)).not.toBeInTheDocument();
    expect(within(confirm).queryByText(/signed in with Nextcloud/)).not.toBeInTheDocument();
    expect(within(confirm).getByRole("button", { name: "Remove Cloud" })).toBeDisabled();
    answer();
    expect(await within(confirm).findByText(/Kumbu² revokes the app password it made when you signed in with Nextcloud\./)).toBeInTheDocument();
    expect(within(confirm).getByRole("button", { name: "Remove Cloud" })).toBeEnabled();
  });

  it.each([
    [true, "Cloud was removed, and its app password was revoked on the server."],
    [
      false,
      "Cloud was removed. Its server couldn't be reached to revoke the app password Kumbu² made: revoke it by hand in Nextcloud under Settings › Security › Devices & sessions.",
    ],
  ])("Removing_a_signed_in_drive_says_it_is_revoked_or_where_to_revoke_by_hand (revoked: %s)", async (revoked, said) => {
    setup(view({ signedInWithNextcloud: true }), { "POST /api/vaults/Cloud/delete": () => json(200, { revoked }) });
    await userEvent.click(await within(await settings()).findByRole("button", { name: "Remove drive" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Remove Cloud?" });
    expect(within(confirm).getByText(/Kumbu² revokes the app password it made when you signed in with Nextcloud\./)).toBeInTheDocument();
    await userEvent.type(within(confirm).getByLabelText("Your password"), "secret");
    await userEvent.click(within(confirm).getByRole("button", { name: "Remove Cloud" }));
    expect(await screen.findByText(said)).toBeInTheDocument();
  });

  it("allows changes only once the server passed, and says why when it didn't", async () => {
    const writing = { available: true, allowed: false, checkedAt: null, failed: null, left: [] };
    const failed = "The server doesn't say reliably which version of a file it holds, so this drive stays read-only.";
    const { calls } = setup(view({ writing }), { "PUT /api/drives/Cloud/writing": () => json(200, view({ writing: { ...writing, failed, left: ["/Documents/Notes/.kumbu-check-1"] } })) });
    const toggle = await within(await settings()).findByRole("switch", { name: "Allow changes" });
    expect(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    expect(await screen.findByText(failed)).toBeInTheDocument();
    expect(await calls("PUT /api/drives/Cloud/writing")[0].json()).toEqual({ allow: true });
    expect(screen.getByRole("switch", { name: "Allow changes" })).not.toBeChecked();
    expect(screen.getByText("/Documents/Notes/.kumbu-check-1")).toBeInTheDocument();
  });

  it("offers no switching on where the admin hasn't allowed it, and switching off always", async () => {
    setup(view({ writing: { available: false, allowed: false, checkedAt: null, failed: null, left: [] } }));
    expect(await within(await settings()).findByRole("switch", { name: "Allow changes" })).toBeDisabled();
    cleanup();
    setup(view({ writing: { available: false, allowed: true, checkedAt: null, failed: null, left: [] } }));
    expect(await within(await settings()).findByRole("switch", { name: "Allow changes" })).toBeEnabled();
  });

  it("lets her agents read the drive only once she switches it on (ADR 0227), and says so where rights are given", async () => {
    let on = false;
    const { calls, client } = setup(view(), {
      "GET /api/drives/Cloud/settings": () => json(200, view({ agentsRead: on })),
      "PUT /api/drives/Cloud/agents": () => json(200, view({ agentsRead: (on = true) })),
    });
    const toggle = await within(await settings()).findByRole("switch", { name: "My agents may read this drive" });
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAccessibleDescription(/what they read goes to the AI you connected/);
    client.setQueryData(["vaults"], []);
    await userEvent.click(toggle);
    await waitFor(() => expect(screen.getByRole("switch", { name: "My agents may read this drive" })).toBeChecked());
    expect(await calls("PUT /api/drives/Cloud/agents")[0].json()).toEqual({ allow: true });
    expect(client.getQueryState(["vaults"])?.isInvalidated).toBe(true);
  });
});
