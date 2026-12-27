// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../../state/editor";
import { useSession } from "../../state/session";
import { fakeApi, json, noContent, renderApp, user } from "../../test/app";

const none = { offered: true, keySaved: false, last4: null, refusedAt: null };
const saved = { offered: true, keySaved: true, last4: "abcd", refusedAt: null };

function api(view: unknown, overrides: Record<string, (r: Request) => Response | Promise<Response>> = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () =>
      json(200, [
        { name: "Work", notes: 3, embeddings: "internal", level: "owner" },
        { name: "Diary", notes: 1, embeddings: "internal", level: "owner" },
        { name: "Secret", notes: 1, embeddings: "internal", level: "owner", discreet: true },
        { name: "Family", notes: 1, embeddings: "internal", level: "read", owner: "bob" },
        { name: "Ideas", notes: 1, embeddings: "tensorx-byok", level: "owner" },
      ]),
    "GET /api/account/preferences": () => json(200, { askPasswordForDownloads: true }),
    "GET /api/vault-events": () => json(200, []),
    "GET /api/account/storage": () => json(200, { used: 4096, limit: null }),
    "GET /api/account/embeddings-key": () => json(200, view),
    ...overrides,
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const section = () => screen.findByRole("region", { name: "Semantic search" });

describe("Settings, Services: Semantic search with your own key", () => {
  it("isn't there when the server doesn't offer it, nor is the Services entry", async () => {
    api({ ...none, offered: false });
    renderApp("/settings/services/semantic-search");
    expect(await screen.findByText("This server offers no services.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Semantic search" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Services" })).not.toBeInTheDocument();
  });

  it("isn't on the Vaults page any more", async () => {
    api(none);
    renderApp("/settings/vaults");
    await within(await screen.findByRole("dialog", { name: "Settings" })).findByRole("region", { name: "Your vaults" });
    expect(screen.queryByRole("region", { name: "Semantic search" })).not.toBeInTheDocument();
  });

  it("says where the text of TensorX's vaults goes, in an info callout", async () => {
    api(none);
    renderApp("/settings/services/semantic-search");
    const region = await section();
    expect(within(region).getByRole("note")).toHaveTextContent("For those vaults, note text and searches go to TensorX, under your own contract with them.");
  });

  it("saves a key from its dialog, then offers to move the person's own vaults, all ticked", async () => {
    let view: unknown = none;
    const moved: string[] = [];
    api(view, {
      "GET /api/account/embeddings-key": () => json(200, view),
      "PUT /api/account/embeddings-key": async (r) => {
        expect(await r.json()).toEqual({ key: "sk-test-key-abcd" });
        view = saved;
        return json(200, saved);
      },
      "PUT /api/vaults/*": async (r) => {
        expect(await r.json()).toEqual({ provider: "tensorx-byok" });
        moved.push(decodeURIComponent(new URL(r.url).pathname.split("/")[3]));
        return json(200, {});
      },
    });
    renderApp("/settings/services/semantic-search");
    const key = within(await section()).getByRole("group", { name: "TensorX key" });
    expect(key).toHaveTextContent("Not saved");
    await userEvent.click(within(key).getByRole("button", { name: "Add a key…" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a TensorX key" });
    expect(dialog).toHaveTextContent("the text of the vaults you choose it for and your searches in them go to TensorX");
    const field = within(dialog).getByLabelText("TensorX key");
    expect(field).toHaveFocus();
    // With the spaces a paste may bring along: the key goes without them.
    await userEvent.type(field, "  sk-test-key-abcd ");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save key" }));

    const prompt = await screen.findByRole("dialog", { name: "Move these 2 vaults to TensorX too?" });
    expect(screen.queryByRole("dialog", { name: "Add a TensorX key" })).not.toBeInTheDocument();
    // Own vaults only, not discreet ones, not those already on TensorX.
    const boxes = within(prompt).getAllByRole("checkbox");
    expect(boxes.map((b) => b.getAttribute("name"))).toEqual(["Work", "Diary"]);
    boxes.forEach((b) => expect(b).toBeChecked());
    await userEvent.click(within(prompt).getByRole("checkbox", { name: "Diary" }));
    await userEvent.click(within(prompt).getByRole("button", { name: "Move" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Move these/ })).not.toBeInTheDocument());
    expect(moved).toEqual(["Work"]);
    expect(await within(key).findByText("Saved · ends in …abcd")).toBeInTheDocument();
  });

  it("moves nothing on Not now", async () => {
    const fetch = api(none, {
      "PUT /api/account/embeddings-key": () => json(200, saved),
    });
    renderApp("/settings/services/semantic-search");
    await userEvent.click(within(await section()).getByRole("button", { name: "Add a key…" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a TensorX key" });
    await userEvent.type(within(dialog).getByLabelText("TensorX key"), "sk-test-key-abcd");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save key" }));
    await userEvent.click(within(await screen.findByRole("dialog", { name: /Move these/ })).getByRole("button", { name: "Not now" }));
    expect(fetch.mock.calls.some(([r]: [Request]) => r.method === "PUT" && r.url.includes("/api/vaults/"))).toBe(false);
  });

  it("shows the server's sentence for a refused key in the dialog", async () => {
    api(none, { "PUT /api/account/embeddings-key": () => json(400, { error: "TensorX refused this key." }) });
    renderApp("/settings/services/semantic-search");
    await userEvent.click(within(await section()).getByRole("button", { name: "Add a key…" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a TensorX key" });
    await userEvent.type(within(dialog).getByLabelText("TensorX key"), "sk-wrong-key-0000");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save key" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("TensorX refused this key.");
  });

  it("shows a saved key as a row by its last four, says when TensorX refused it, and replaces it", async () => {
    const bodies: unknown[] = [];
    let view: unknown = { ...saved, refusedAt: "2026-11-18T08:00:00Z" };
    api(view, {
      "GET /api/account/embeddings-key": () => json(200, view),
      "PUT /api/account/embeddings-key": async (r) => {
        bodies.push(await r.json());
        view = { ...saved, last4: "wxyz" };
        return json(200, view);
      },
    });
    renderApp("/settings/services/semantic-search");
    const key = within(await section()).getByRole("group", { name: "TensorX key" });
    expect(await within(key).findByText("Saved · ends in …abcd")).toBeInTheDocument();
    expect(key).toHaveTextContent("TensorX refused the key");
    await userEvent.click(within(key).getByRole("button", { name: "Replace…" }));
    const dialog = await screen.findByRole("dialog", { name: "Replace the TensorX key" });
    await userEvent.type(within(dialog).getByLabelText("TensorX key"), "sk-other-key-wxyz");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save key" }));
    await waitFor(() => expect(bodies).toEqual([{ key: "sk-other-key-wxyz" }]));
    // A replaced key asks nothing more: its vaults were chosen before.
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Replace the TensorX key" })).not.toBeInTheDocument());
    expect(screen.queryByRole("dialog", { name: /Move these/ })).not.toBeInTheDocument();
    expect(await within(key).findByText("Saved · ends in …wxyz")).toBeInTheDocument();
  });

  it("removes a key after a confirmation that says what happens to its vaults", async () => {
    let view: unknown = saved;
    let removed = false;
    api(view, {
      "GET /api/account/embeddings-key": () => json(200, view),
      "DELETE /api/account/embeddings-key": () => {
        removed = true;
        view = none;
        return noContent();
      },
    });
    renderApp("/settings/services/semantic-search");
    const key = within(await section()).getByRole("group", { name: "TensorX key" });
    const remove = within(key).getByRole("button", { name: "Remove…" });
    expect(remove).toHaveClass("text-danger");
    await userEvent.click(remove);
    const ask = await screen.findByRole("alertdialog", { name: "Remove the TensorX key?" });
    expect(ask).toHaveTextContent("Vaults using TensorX fall back to the built-in model and are re-indexed.");
    await userEvent.click(within(ask).getByRole("button", { name: "Remove key" }));
    await waitFor(() => expect(removed).toBe(true));
    expect(await within(key).findByRole("button", { name: "Add a key…" })).toBeInTheDocument();
  });

  it("lists which model each of her own vaults uses once there is a key, and changes it in place with the vault's dialog", async () => {
    const internal = { name: "internal", label: "On this server", description: "", external: false, available: true, reason: null, default: true, needsKey: false, encrypted: true };
    const byok = { name: "tensorx-byok", label: "TensorX", description: "EU, zero data retention", external: true, available: true, reason: null, default: false, needsKey: false, encrypted: true };
    let body: unknown = null;
    api(saved, {
      "GET /api/embeddings": () => json(200, [internal, byok]),
      "PUT /api/vaults/Work/embeddings": async (r) => {
        body = await r.json();
        return json(200, {});
      },
    });
    renderApp("/settings/services/semantic-search");
    const region = await section();
    const list = await within(region).findByRole("region", { name: "Which model each vault uses" });
    const rows = within(list).getAllByRole("listitem");
    // Her own vaults: one shared with her is its owner's to choose, a hidden discreet one isn't named.
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual(["Work", "Diary", "Ideas"]);
    expect(rows[0]).toHaveTextContent("Built-in");
    expect(rows[2]).toHaveTextContent("TensorX");
    // Changed here, so the page no longer sends her to the vault's ⋯ menu.
    expect(region).not.toHaveTextContent("Change it in the vault's");
    await userEvent.click(await within(rows[0]).findByRole("button", { name: "Change…" }));
    const dialog = await screen.findByRole("dialog", { name: "Semantic search in Work" });
    expect(within(dialog).getByRole("radio", { name: /On this server/ })).toBeChecked();
    await userEvent.click(within(dialog).getByRole("radio", { name: /TensorX/ }));
    // The same caveats as from the ⋯ menu: what is sent, and that it is embedded again.
    expect(within(dialog).getByRole("note")).toHaveTextContent("The text of every section in Work is sent to TensorX");
    await userEvent.click(within(dialog).getByRole("button", { name: "Send to TensorX" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Semantic search in Work" })).not.toBeInTheDocument());
    expect(body).toEqual({ provider: "tensorx-byok" });
  });

  it("lists no models without a key while every vault uses the built-in one", async () => {
    api(none, {
      "GET /api/vaults": () => json(200, [{ name: "Work", notes: 3, embeddings: "internal", level: "owner" }]),
    });
    renderApp("/settings/services/semantic-search");
    await within(await section()).findByText("Not saved");
    expect(screen.queryByRole("region", { name: "Which model each vault uses" })).not.toBeInTheDocument();
  });

  describe("where the admin's page sets semantic search up", () => {
    const page = (server: string[], own: boolean, used = 0) => ({ server, own, used });

    it("shows what the server provides and the tokens used", async () => {
      api({ ...none, page: page(["TensorX", "Mistral"], true, 12400) });
      renderApp("/settings/services/semantic-search");
      const region = await section();
      expect(region).toHaveTextContent("Provided by your server (TensorX, Mistral): 12,400 tokens used this month.");
      // Tokens used, never a budget or a limit.
      expect(region).not.toHaveTextContent(/\d of \d|limit/i);
      expect(within(region).getByRole("group", { name: "TensorX key" })).toHaveTextContent("Not saved");
    });

    it("hides the key where the page allows no own keys", async () => {
      api({ ...none, offered: false, page: page(["TensorX"], false, 0) });
      renderApp("/settings/services/semantic-search");
      const region = await section();
      expect(region).toHaveTextContent("Provided by your server (TensorX): 0 tokens used this month.");
      expect(within(region).queryByRole("group", { name: "TensorX key" })).not.toBeInTheDocument();
      expect(within(region).queryByRole("button", { name: "Add a key…" })).not.toBeInTheDocument();
    });

    it("says nothing of the server where it provides nothing, and offers the key", async () => {
      api({ ...none, page: page([], true) });
      renderApp("/settings/services/semantic-search");
      const region = await section();
      expect(region).not.toHaveTextContent("Provided by your server");
      expect(within(region).getByRole("button", { name: "Add a key…" })).toBeInTheDocument();
    });

    it("keeps Remove for a saved key the page no longer offers, but not Replace", async () => {
      let removed = false;
      api({ ...saved, offered: false, page: page([], false) }, {
        "DELETE /api/account/embeddings-key": () => {
          removed = true;
          return noContent();
        },
      });
      renderApp("/settings/services/semantic-search");
      const key = within(await section()).getByRole("group", { name: "TensorX key" });
      expect(key).toHaveTextContent("Saved · ends in …abcd");
      expect(within(key).queryByRole("button", { name: "Replace…" })).not.toBeInTheDocument();
      await userEvent.click(within(key).getByRole("button", { name: "Remove…" }));
      await userEvent.click(within(await screen.findByRole("alertdialog", { name: "Remove the TensorX key?" })).getByRole("button", { name: "Remove key" }));
      await waitFor(() => expect(removed).toBe(true));
    });

    it("lists which model each of her vaults uses where only the server provides it", async () => {
      const internal = { name: "internal", label: "On this server", description: "", external: false, available: true, reason: null, default: true, needsKey: false, encrypted: true };
      const tensorx = { name: "tensorx", label: "TensorX", description: "EU, zero data retention", external: true, available: true, reason: null, default: false, needsKey: false, encrypted: true };
      api({ ...none, offered: false, page: page(["TensorX"], false) }, {
        "GET /api/vaults": () => json(200, [{ name: "Work", notes: 3, embeddings: "internal", level: "owner" }]),
        "GET /api/embeddings": () => json(200, [internal, tensorx]),
      });
      renderApp("/settings/services/semantic-search");
      const list = await within(await section()).findByRole("region", { name: "Which model each vault uses" });
      expect(within(list).getAllByRole("listitem").map((r) => r.getAttribute("aria-label"))).toEqual(["Work"]);
    });
  });
});
