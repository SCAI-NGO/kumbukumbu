// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../../state/session";
import { fakeApi, json, renderApp, user } from "../../test/app";

const all = ["de", "en", "fr", "sw"];

function api(account: object, puts: unknown[] = []) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null, passwordWindowOpen: true }),
    "GET /api/vaults": () => json(200, []),
    "GET /api/account/wikipedia": () => json(200, account),
    "PUT /api/account/wikipedia": async (r) => {
      const body = (await r.json()) as { languages: string[] };
      puts.push(body);
      return json(200, { languages: body.languages, all, offered: true });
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

describe("Settings › Data sources › Wikipedia", () => {
  it("is a tab where the server offers Wikipedia, and saves her languages", async () => {
    const puts: unknown[] = [];
    api({ languages: ["en"], all, offered: true }, puts);
    renderApp("/settings/data-sources/wikipedia");
    const nav = within(await screen.findByRole("dialog", { name: "Settings" })).getByRole("navigation", { name: "Settings" });
    expect(await within(nav).findByRole("link", { name: "Data sources" })).toHaveAttribute("aria-current", "page");
    expect(await screen.findByRole("tab", { name: "Wikipedia" })).toHaveAttribute("href", "/settings/data-sources/wikipedia");
    await userEvent.click(await screen.findByRole("button", { name: "Change languages" }));
    const dialog = screen.getByRole("dialog", { name: "Wikipedia languages" });
    await userEvent.click(within(dialog).getByRole("checkbox", { name: "German" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(puts).toEqual([{ languages: ["en", "de"] }]));
  });

  it("has no tab where the server doesn't offer Wikipedia (external notes design §5.4)", async () => {
    api({ languages: null, all, offered: false });
    renderApp("/settings/general/appearance");
    const nav = within(await screen.findByRole("dialog", { name: "Settings" })).getByRole("navigation", { name: "Settings" });
    await within(nav).findByRole("link", { name: "General" });
    // The answer is in once the cache has it; the tab stays away.
    await new Promise((r) => setTimeout(r, 50));
    expect(within(nav).queryByRole("link", { name: "Data sources" })).not.toBeInTheDocument();
  });
});

