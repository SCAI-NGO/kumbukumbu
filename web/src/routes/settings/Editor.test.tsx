// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../../state/editor";
import { useSession } from "../../state/session";
import { fakeApi, json, renderApp, user } from "../../test/app";

function api() {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 3 }]),
    "GET /api/account/preferences": () => json(200, { askPasswordForDownloads: true }),
    "GET /api/vault-events": () => json(200, []),
    "GET /api/account/storage": () => json(200, { used: 4096, limit: null }),
  });
}

beforeEach(() => localStorage.clear());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
});

describe("Settings: Editor", () => {
  it("refreshes Read mode by itself only once chosen, kept on this device", async () => {
    api();
    renderApp("/settings/editor");
    const box = await within(await screen.findByRole("region", { name: "Changes made elsewhere" })).findByRole("checkbox", { name: "Refresh Read mode automatically" });
    expect(box).not.toBeChecked();

    await userEvent.click(box);
    expect(box).toBeChecked();
    expect({ ...localStorage }).toEqual({ "kumbu.autoRefresh": "on" });

    await userEvent.click(box);
    expect(localStorage.length).toBe(0);
  });

  it("writes in the new editor only once chosen, kept on this device", async () => {
    api();
    renderApp("/settings/editor");
    const box = await within(await screen.findByRole("region", { name: "Write mode" })).findByRole("checkbox", { name: "Use the new editor (trial)" });
    expect(box).not.toBeChecked();

    await userEvent.click(box);
    expect(box).toBeChecked();
    expect({ ...localStorage }).toEqual({ "kumbu.sourceEditor": "codemirror" });

    await userEvent.click(box);
    expect(localStorage.length).toBe(0);
  });
});
