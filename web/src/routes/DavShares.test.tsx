// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../state/session";
import { fakeApi, json, noContent, renderApp, user } from "../test/app";

const vaults = [
  { name: "Work", notes: 3 },
  { name: "Personal", notes: 1 },
];
const workPc = {
  id: "k7qm",
  username: "ada.k7qm",
  label: "Work PC",
  vaults: { Work: "write", Personal: "read" },
  createdAt: "2026-10-01T09:00:00Z",
  lastUsedAt: null as string | null,
  revokedAt: null as string | null,
  expiresAt: null as string | null,
  lostVaults: [] as string[],
};
const home = { ...workPc, id: "h3x9", username: "ada.h3x9", label: "Home", vaults: { Personal: "maintain" }, lastUsedAt: "2026-10-05T18:30:00Z" };

function api(overrides: Record<string, (r: Request) => Response | Promise<Response>> = {}, enabled = true, shares: unknown[] = [workPc, home]) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, vaults),
    "GET /api/dav-shares": () => json(200, { enabled, shares }),
    ...overrides,
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
});

const row = (name: string) => screen.getByRole("listitem", { name });

/** The row's ⋯, opened, once the row is there. */
async function menuOf(name: string) {
  await screen.findByRole("listitem", { name });
  await userEvent.click(within(row(name)).getByRole("button", { name: `Actions for ${name}` }));
  return screen.getByRole("menu");
}

describe("DavShares", () => {
  it("lists shares", async () => {
    api();
    renderApp("/settings/access/dav");
    const panel = await screen.findByRole("tabpanel", { name: /^WebDAV/ });
    await within(panel).findByText("Work PC");
    const item = row("Work PC");
    expect(item).toHaveTextContent("ada.k7qm");
    expect(item).toHaveTextContent("Work: Write · Personal: Read");
    expect(item).toHaveTextContent("Created 1 Oct 2026 · never used · doesn't expire");
    expect(row("Home")).toHaveTextContent("Personal: Maintain");
    expect(screen.queryByText(/switched off/)).not.toBeInTheDocument();
    const menu = await menuOf("Work PC");
    expect([...menu.querySelectorAll('[role^="menuitem"]')].map((i) => i.textContent)).toEqual(["How to connect", "Revoke…"]);

    // The newest first; least recently used first, the never used one leads; sorting must not drop one.
    await userEvent.keyboard("{Escape}");
    const names = () => within(panel).getAllByRole("listitem").map((li) => li.getAttribute("aria-label"));
    expect(names()).toEqual(["Work PC", "Home"]);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Sort WebDAV shares" }), "Least recently used");
    expect(names()).toEqual(["Work PC", "Home"]);
  });

  it("opens the steps to connect a share from its ⋯", async () => {
    api();
    renderApp("/settings/access/dav");
    await userEvent.click(within(await menuOf("Work PC")).getByRole("menuitem", { name: "How to connect" }));
    expect(await screen.findByRole("heading", { name: "Connect “Work PC”" })).toBeInTheDocument();
  });

  it("says when WebDAV is off", async () => {
    api({}, false);
    renderApp("/settings/access/dav");
    expect(await screen.findByText("WebDAV is switched off on this server; shares work once it is on.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New share" })).toBeEnabled();
  });

  it("says when there is no share yet", async () => {
    api({}, true, []);
    renderApp("/settings/access/dav");
    expect(await screen.findByText("The WebDAV shares you make appear here.")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Sort WebDAV shares" })).not.toBeInTheDocument();
  });

  it("marks a share that lost a vault", async () => {
    api({}, true, [{ ...workPc, lostVaults: ["v-gone"] }, home]);
    renderApp("/settings/access/dav");
    const item = (await screen.findByText("Work PC")).closest("li")!;
    expect(within(item).getByRole("note")).toHaveTextContent("This share lost a vault when it was re-encrypted");
    expect(screen.getByText("Home").closest("li")).not.toHaveTextContent(/lost/);
  });

  it("tucks revoked and expired shares away, without their buttons", async () => {
    const live = { ...workPc, id: "l1", label: "Laptop" };
    api({}, true, [
      { ...workPc, revokedAt: "2026-10-02T09:00:00Z" },
      { ...home, expiresAt: "2026-01-31T09:00:00Z" },
      live,
    ]);
    renderApp("/settings/access/dav");
    const more = await screen.findByRole("button", { name: "2 revoked or expired ›" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Work PC")).not.toBeInTheDocument();
    expect(row("Laptop")).toBeInTheDocument();

    await userEvent.click(more);
    const revoked = row("Work PC");
    expect(revoked).toHaveTextContent("revoked 2 Oct 2026");
    expect(within(revoked).queryByRole("button")).not.toBeInTheDocument();
    const expired = row("Home");
    expect(expired).toHaveTextContent("expired 31 Jan 2026");
    expect(within(expired).queryByRole("button")).not.toBeInTheDocument();
    // The history is at the end, after the live shares.
    expect(screen.getAllByRole("listitem").map((li) => li.getAttribute("aria-label")).filter((n) => ["Laptop", "Work PC", "Home"].includes(n!))).toEqual(["Laptop", "Work PC", "Home"]);
  });

  it("revoke dialog says drives stop working", async () => {
    let revoked = 0;
    api({ "DELETE /api/dav-shares/k7qm": () => (revoked++, noContent()) });
    renderApp("/settings/access/dav");
    await userEvent.click(within(await menuOf("Work PC")).getByRole("menuitem", { name: "Revoke…" }));
    const confirm = screen.getByRole("alertdialog", { name: "Revoke Work PC?" });
    expect(confirm).toHaveTextContent("Drives mounted with this share stop working");
    await userEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(revoked).toBe(0);

    await userEvent.click(within(await menuOf("Work PC")).getByRole("menuitem", { name: "Revoke…" }));
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(revoked).toBe(1));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });
});
