// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const note = (path: string, kind = "note") => ({ name: path.split("/").at(-1), path, size: 10, kind, mediaType: kind === "note" ? "text/markdown" : "image/png" });
const member = (label: string, status = "active") => ({ id: label, label, role: "write", status, confirm: false, acceptedAt: null, redeemedAt: null, expiresAt: null, credentials: [] });

function api(members = [member("Ada"), member("Bob"), member("Cy"), member("Dee", "pending")]) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 3 }, { name: "DavTest", notes: 1 }]),
    "GET /api/account/preferences": () => json(200, { askPasswordForDownloads: true }),
    "GET /api/vault-events": () => json(200, []),
    "GET /api/keys": () => json(200, []),
    "GET /api/account/storage": () => json(200, { used: 4096, limit: null }),
    "GET /api/account/calendar": () => json(200, { zone: "Europe/Vienna", serverZone: "Europe/Vienna" }),
    "GET /api/vaults/DavTest/tree": () =>
      json(200, {
        damaged: 0,
        root: {
          name: "DavTest",
          path: "/DavTest",
          folders: [{ name: "Pump", path: "/DavTest/Pump", folders: [], notes: [note("/DavTest/Pump/a.md"), note("/DavTest/Pump/b.png", "image")] }],
          notes: [note("/DavTest/c.md")],
        },
      }),
    "GET /api/vaults/DavTest/trash": () => json(200, { retentionDays: 30, notes: [{}, {}, {}] }),
    "GET /api/vaults/DavTest/checkpoints": () => json(200, { limit: 20, checkpoints: [{ name: "before" }] }),
    "GET /api/vaults/DavTest/access": () => json(200, { apiKeys: [], deviceKeys: [], connections: [], shares: [], left: [], members }),
  });
}

async function openDialog() {
  renderApp("/settings/vaults");
  const vaults = await screen.findByRole("region", { name: "Vaults" });
  await userEvent.click(await within(vaults).findByRole("button", { name: "Delete DavTest" }));
  return screen.getByRole("alertdialog", { name: "Delete DavTest forever?" });
}

describe("Delete vault (UX package spec §5)", () => {
  it("names what goes with it and who loses access, Cancel focused", async () => {
    api();
    const dialog = await openDialog();
    expect(dialog.querySelector("h2 svg")).toHaveClass("text-danger");
    expect(within(dialog).getByText(/^The vault goes for good, with every note in it/)).toBeInTheDocument();
    const impact = within(dialog).getByRole("group", { name: "What goes with it" });
    await waitFor(() => expect(impact).toHaveTextContent("2 notes · 1 file · 3 in trash · 1 checkpoint"));
    // Only those with access now: an invitation not taken up loses nothing.
    await waitFor(() => expect(impact).toHaveTextContent("Ada, Bob and Cy lose access (3 members)."));
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
  });

  it("says nothing of members where it is shared with nobody", async () => {
    api([]);
    const dialog = await openDialog();
    const impact = within(dialog).getByRole("group", { name: "What goes with it" });
    await waitFor(() => expect(impact).toHaveTextContent("2 notes"));
    expect(impact).not.toHaveTextContent("access");
  });

  it("the name first, case-sensitive, a check when it matches and red once it can't; then the password", async () => {
    api([]);
    const dialog = await openDialog();
    const word = within(dialog).getByLabelText("Type DavTest to confirm");
    const password = within(dialog).getByLabelText("Your password");
    expect(word.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(dialog).getByText("DavTest", { selector: "code" })).toHaveClass("font-mono");
    const confirm = within(dialog).getByRole("button", { name: "Delete DavTest" });
    expect(confirm).toBeDisabled();
    expect(confirm).toHaveClass("bg-danger-solid", "disabled:bg-raised");
    expect(confirm).not.toHaveClass("bg-accent");

    await userEvent.type(word, "Dav");
    expect(word).not.toHaveAttribute("aria-invalid");
    await userEvent.type(word, "t");
    expect(word).toHaveAttribute("aria-invalid", "true");
    expect(word).toHaveClass("border-danger");
    await userEvent.clear(word);
    await userEvent.type(word, "DavTest");
    expect(within(dialog).getByLabelText("Matches")).toBeInTheDocument();
    expect(confirm).toBeDisabled();
    await userEvent.type(password, "my password, long");
    expect(confirm).toBeEnabled();
  });

  it("offers an export first, and comes back to the question", async () => {
    api([]);
    const dialog = await openDialog();
    expect(dialog).toHaveTextContent("Want a copy first? Export as ZIP…");
    await userEvent.click(within(dialog).getByRole("button", { name: "Export as ZIP…" }));
    const exporting = screen.getByRole("alertdialog", { name: "Export DavTest?" });
    await userEvent.click(within(exporting).getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("alertdialog", { name: "Delete DavTest forever?" })).toBeInTheDocument();
  });
});
