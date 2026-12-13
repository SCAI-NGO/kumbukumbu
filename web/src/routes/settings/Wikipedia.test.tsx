// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../../state/session";
import { fakeApi, json, renderApp, user } from "../../test/app";

const known = ["de", "en", "fr", "sw"];

function api(account: object, puts: unknown[] = [], put?: object) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null, passwordWindowOpen: true }),
    "GET /api/vaults": () => json(200, []),
    "GET /api/account/wikipedia": () => json(200, account),
    "PUT /api/account/wikipedia": async (r) => {
      const body = (await r.json()) as { languages: string[] };
      puts.push(body);
      return json(200, put ?? { languages: body.languages, known, allowed: true });
    },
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

describe("Settings › Wikipedia", () => {
  it("is a tab where she may have Wikipedia vaults, and saves her languages", async () => {
    const puts: unknown[] = [];
    api({ languages: ["en"], known, allowed: true }, puts);
    renderApp("/settings/wikipedia");
    const nav = within(await screen.findByRole("dialog", { name: "Settings" })).getByRole("navigation", { name: "Settings" });
    expect(await within(nav).findByRole("link", { name: "Wikipedia" })).toHaveAttribute("href", "/settings/wikipedia");
    await userEvent.click(await screen.findByRole("button", { name: "Change languages" }));
    const dialog = screen.getByRole("dialog", { name: "Wikipedia languages" });
    await userEvent.click(within(dialog).getByRole("checkbox", { name: "German" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(puts).toEqual([{ languages: ["en", "de"] }]));
  });

  it("shows the server's note when her articles weren't shown again", async () => {
    api({ languages: ["en"], known, allowed: true }, [], { languages: ["en", "de"], known, allowed: true, note: "The vault is read-only: her articles stay as they are." });
    renderApp("/settings/wikipedia");
    await userEvent.click(await screen.findByRole("button", { name: "Change languages" }));
    const dialog = screen.getByRole("dialog", { name: "Wikipedia languages" });
    await userEvent.click(within(dialog).getByRole("checkbox", { name: "German" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("The vault is read-only: her articles stay as they are.")).toBeInTheDocument();
  });

  it("has no tab where Wikipedia vaults aren't allowed", async () => {
    api({ languages: null, known, allowed: false });
    renderApp("/settings/appearance");
    const nav = within(await screen.findByRole("dialog", { name: "Settings" })).getByRole("navigation", { name: "Settings" });
    await within(nav).findByRole("link", { name: "Appearance" });
    // The answer is in once the cache has it; the tab stays away.
    await new Promise((r) => setTimeout(r, 50));
    expect(within(nav).queryByRole("link", { name: "Wikipedia" })).not.toBeInTheDocument();
  });
});

