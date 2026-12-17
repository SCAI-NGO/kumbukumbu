// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../../state/session";
import { fakeApi, json, noContent, renderApp, user } from "../../test/app";

const KEY = "AbCdEfGhIjKlMnOpQrStUvWx";
const none = { offered: true, connected: false };
const connected = {
  offered: true,
  connected: true,
  username: "ada",
  libraries: [
    { ref: "users/1", name: "My Library" },
    { ref: "groups/7", name: "Lab" },
  ],
  notes: true,
  write: false,
};

function api(account: object, overrides: Record<string, (r: Request) => Response | Promise<Response>> = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null, passwordWindowOpen: true }),
    "GET /api/vaults": () => json(200, []),
    "GET /api/account/zotero": () => json(200, account),
    ...overrides,
  });
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {} }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.getState().reset();
});

const section = () => screen.findByRole("region", { name: "Zotero" });

describe("Settings, Data sources: Zotero", () => {
  it("is a tab of Data sources where the server offers Zotero", async () => {
    api(none);
    renderApp("/settings/data-sources");
    // Data sources shows its tabs once the server's answers are in: a loaded run takes longer than the default second.
    const tab = await screen.findByRole("tab", { name: "Zotero" }, { timeout: 5000 });
    expect(tab).toHaveAttribute("href", "/settings/data-sources/zotero");
  });

  it("has no tab and no Data sources entry where the server switched Zotero off", async () => {
    api({ offered: false, connected: false });
    renderApp("/settings/data-sources/zotero");
    expect(await screen.findByText("This server offers no data sources.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Data sources" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Zotero" })).not.toBeInTheDocument();
  });

  it("switched off with a key stored: keeps the tab with only Disconnect, and says Zotero is off", async () => {
    let account: object = { offered: false, connected: true };
    let deleted = 0;
    api(account, {
      "GET /api/account/zotero": () => json(200, account),
      "DELETE /api/account/zotero": () => {
        deleted++;
        account = { offered: false, connected: false };
        return noContent();
      },
    });
    renderApp("/settings/data-sources/zotero");
    const region = await section();
    expect(within(region).getByText("Zotero is switched off on this server: its items stay readable but can't be added or updated. Your key is still stored; disconnect to forget it.")).toBeInTheDocument();
    expect(within(region).queryByLabelText("Zotero key")).not.toBeInTheDocument();
    expect(within(region).queryByRole("link", { name: /zotero.org › Settings › Security/ })).not.toBeInTheDocument();
    await userEvent.click(within(region).getByRole("button", { name: "Disconnect" }));
    await vi.waitFor(() => expect(deleted).toBe(1));
    // Nothing left to set: the tab goes.
    expect(await screen.findByText("This server offers no data sources.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Data sources" })).not.toBeInTheDocument();
  });

  it("not connected: says what key to make, links zotero.org's key page, and connects with the key", async () => {
    let account: object = none;
    const puts: unknown[] = [];
    api(none, {
      "GET /api/account/zotero": () => json(200, account),
      "PUT /api/account/zotero": async (r) => {
        puts.push(await r.json());
        account = connected;
        return json(200, connected);
      },
    });
    renderApp("/settings/data-sources/zotero");
    const region = await section();
    expect(within(region).getByText(/Kumbu² only reads: create a key at zotero.org › Settings › Security with library and notes access, without write access\./)).toBeInTheDocument();
    expect(within(region).getByRole("link", { name: /zotero.org › Settings › Security/ })).toHaveAttribute("href", "https://www.zotero.org/settings/security#applications");
    await userEvent.type(within(region).getByLabelText("Zotero key"), ` ${KEY} `);
    await userEvent.click(within(region).getByRole("button", { name: "Connect" }));
    await vi.waitFor(() => expect(puts).toEqual([{ key: KEY }]));
    expect(await within(region).findByText("Connected as ada")).toBeInTheDocument();
  });

  it("connected: shows the account, its libraries and its access, never the key, and disconnects", async () => {
    let account: object = connected;
    let deleted = 0;
    api(connected, {
      "GET /api/account/zotero": () => json(200, account),
      "DELETE /api/account/zotero": () => {
        deleted++;
        account = none;
        return noContent();
      },
    });
    renderApp("/settings/data-sources/zotero");
    const region = await section();
    expect(await within(region).findByText("Connected as ada")).toBeInTheDocument();
    expect(within(region).getByText("Libraries: My Library, Lab")).toBeInTheDocument();
    expect(within(region).getByText("Access: library and notes")).toBeInTheDocument();
    expect(within(region).queryByText(/may also write/)).not.toBeInTheDocument();
    expect(within(region).queryByText(/Without notes access/)).not.toBeInTheDocument();
    expect(within(region).queryByLabelText("Zotero key")).not.toBeInTheDocument();
    await userEvent.click(within(region).getByRole("button", { name: "Disconnect" }));
    await vi.waitFor(() => expect(deleted).toBe(1));
    expect(await within(region).findByLabelText("Zotero key")).toBeInTheDocument();
  });

  it("a key that may write is accepted, with a note that a read-only key is enough", async () => {
    api({ ...connected, write: true });
    renderApp("/settings/data-sources/zotero");
    expect(await within(await section()).findByText("This key may also write. Kumbu² never writes; a read-only key is enough.")).toBeInTheDocument();
  });

  it("a key without notes access says that notes and annotations won't come", async () => {
    api({ ...connected, notes: false });
    renderApp("/settings/data-sources/zotero");
    const region = await section();
    expect(await within(region).findByText("Without notes access, Zotero notes and annotations won't come.")).toBeInTheDocument();
    expect(within(region).getByText("Access: library only")).toBeInTheDocument();
  });

  it("a rejected key shows the server's sentence and stays unconnected", async () => {
    api(none, {
      "PUT /api/account/zotero": () => json(400, { error: "That isn't a Zotero key, or Zotero refused it.", code: "not-a-key" }),
    });
    renderApp("/settings/data-sources/zotero");
    const region = await section();
    await userEvent.type(await within(region).findByLabelText("Zotero key"), KEY);
    await userEvent.click(within(region).getByRole("button", { name: "Connect" }));
    expect(await within(region).findByText("That isn't a Zotero key, or Zotero refused it.")).toBeInTheDocument();
    expect(within(region).getByRole("button", { name: "Connect" })).toBeInTheDocument();
  });
});
