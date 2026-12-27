// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../../state/session";
import type { AiInfo } from "../../ai/api";
import { aiInfo, anthropic, autoResolved, noModel, resolvedTo } from "../../test/ai";
import { fakeApi, json, noContent, renderApp, user } from "../../test/app";

const connect = "Connect an AI provider in Settings › Services › AI actions first.";

// The person before adding a key: nothing connected, so nothing resolves.
const info: AiInfo = {
  ...aiInfo,
  connected: [],
  models: [],
  resolved: { quick: noModel(connect), balanced: noModel(connect), thorough: noModel(connect) },
  glossary: [{ term: "Kumbu²", note: "note-taking app" }],
};
const keyed: AiInfo = { ...aiInfo, glossary: info.glossary };

function api(ai: () => unknown, overrides: Record<string, (r: Request) => Response | Promise<Response>> = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, []),
    "GET /api/account/preferences": () => json(200, { askPasswordForDownloads: true }),
    "GET /api/vault-events": () => json(200, []),
    "GET /api/account/storage": () => json(200, { used: 0, limit: null }),
    "GET /api/account/embeddings-key": () => json(200, { offered: false, keySaved: false, last4: null, refusedAt: null }),
    "GET /api/voice": () => json(404, { error: "This server doesn't offer voice." }),
    "GET /api/ai": () => {
      const view = ai();
      return view ? json(200, view) : json(404, { error: "This server doesn't offer AI actions." });
    },
    ...overrides,
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  localStorage.clear();
});

const page = () => screen.findByRole("region", { name: "Language models" });

describe("Settings, Services: AI actions (AI actions spec §9)", () => {
  it("isn't there while the server doesn't offer AI actions", async () => {
    api(() => null);
    renderApp("/settings/services/ai-actions");
    expect(await screen.findByText("This server offers no services.")).toBeInTheDocument();
  });

  it("is a tab of Services when it does, saying what goes to the provider", async () => {
    api(() => info);
    renderApp("/settings/services/ai-actions");
    const region = within(await page());
    expect(screen.getByRole("tab", { name: "AI actions" })).toHaveAttribute("aria-selected", "true");
    expect(region.getByRole("note")).toHaveTextContent("the linked notes you choose and the glossaries. Never the whole vault.");
    expect(region.getByText("No provider added yet.")).toBeInTheDocument();
  });

  it("adds a provider with a key, then shows it by its last four characters", async () => {
    let view = info;
    const bodies: unknown[] = [];
    api(() => view, {
      "PUT /api/ai/keys/anthropic": async (r) => {
        bodies.push(await r.json());
        view = keyed;
        return noContent();
      },
    });
    renderApp("/settings/services/ai-actions");
    await userEvent.click(within(await page()).getByRole("button", { name: "Add provider…" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Add provider" }));
    expect(dialog.getByRole("radio", { name: "Anthropic" })).toBeChecked();
    expect(dialog.getByRole("link", { name: "platform.claude.com" })).toHaveAttribute("href", "https://platform.claude.com/settings/keys");
    expect(dialog.getByText(/pays for it with their own key/)).toBeInTheDocument();
    expect(dialog.getByText("With your key, what an AI action works on goes to Anthropic, under the contract you have with it.")).toBeInTheDocument();
    await userEvent.type(dialog.getByLabelText("API key"), " sk-ant-x7Qa ");
    await userEvent.click(dialog.getByRole("button", { name: "Save key" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add provider" })).not.toBeInTheDocument());
    expect(bodies).toEqual([{ key: "sk-ant-x7Qa" }]);
    const row = within(await screen.findByRole("listitem", { name: "Anthropic" }));
    expect(row.getByText("Key ending in x7Qa")).toBeInTheDocument();
    // Every provider is added: nothing left to add.
    expect(screen.queryByRole("button", { name: "Add provider…" })).not.toBeInTheDocument();
  });

  it("shows the server's sentence for a key the provider refused", async () => {
    api(() => info, { "PUT /api/ai/keys/anthropic": () => json(400, { error: "Anthropic refused this key." }) });
    renderApp("/settings/services/ai-actions");
    await userEvent.click(within(await page()).getByRole("button", { name: "Add provider…" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Add provider" }));
    await userEvent.type(dialog.getByLabelText("API key"), "sk-wrong-0000");
    await userEvent.click(dialog.getByRole("button", { name: "Save key" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("Anthropic refused this key.");
  });

  it("removes a key after asking", async () => {
    let view = keyed;
    let removed = false;
    api(() => view, {
      "DELETE /api/ai/keys/anthropic": () => {
        removed = true;
        view = info;
        return noContent();
      },
    });
    renderApp("/settings/services/ai-actions");
    const row = within(await screen.findByRole("listitem", { name: "Anthropic" }));
    await userEvent.click(row.getByRole("button", { name: "Replace key…" }));
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Replace the key for Anthropic" })).getByRole("button", { name: "Cancel" }));
    await userEvent.click(row.getByRole("button", { name: "Remove…" }));
    const ask = within(await screen.findByRole("alertdialog", { name: "Remove the key for Anthropic?" }));
    expect(ask.getByText("AI actions with Anthropic stop until you add a key again.")).toBeInTheDocument();
    await userEvent.click(ask.getByRole("button", { name: "Remove key" }));
    await waitFor(() => expect(removed).toBe(true));
    expect(await within(await page()).findByText("No provider added yet.")).toBeInTheDocument();
  });

  it("shows a provider the server shares as connected without a key, which the person may still add their own to", async () => {
    let view: AiInfo = { ...keyed, upstreams: [{ ...anthropic, shared: true }], connected: [{ id: "anthropic", on: true, last4: null, problem: null }] };
    api(() => view, {
      "PUT /api/ai/keys/anthropic": () => {
        view = { ...view, connected: [{ id: "anthropic", on: true, last4: "x7Qa", problem: null }] };
        return noContent();
      },
      "DELETE /api/ai/keys/anthropic": () => {
        view = { ...view, connected: [{ id: "anthropic", on: true, last4: null, problem: null }] };
        return noContent();
      },
    });
    renderApp("/settings/services/ai-actions");
    const row = within(await screen.findByRole("listitem", { name: "Anthropic" }));
    expect(row.getByText("Provided by this server")).toBeInTheDocument();
    expect(row.queryByRole("button", { name: "Remove…" })).not.toBeInTheDocument();
    expect(row.getByRole("switch", { name: "Use Anthropic" })).toBeChecked();
    await userEvent.click(within(await page()).getByRole("button", { name: "Add provider…" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Add provider" }));
    await userEvent.type(dialog.getByLabelText("API key"), "sk-ant-x7Qa");
    await userEvent.click(dialog.getByRole("button", { name: "Save key" }));
    expect(await row.findByText("Key ending in x7Qa")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add provider…" })).not.toBeInTheDocument();
    await userEvent.click(row.getByRole("button", { name: "Remove…" }));
    const ask = within(await screen.findByRole("alertdialog", { name: "Remove the key for Anthropic?" }));
    expect(ask.getByText("Your own key goes; Anthropic goes on with this server’s key.")).toBeInTheDocument();
    await userEvent.click(ask.getByRole("button", { name: "Remove key" }));
    expect(await row.findByText("Provided by this server")).toBeInTheDocument();
  });

  it("reorders the connected providers with the buttons, switches one off, and says a provider's problem", async () => {
    // A placeholder second upstream: the order needs two; tonight's server offers Anthropic alone.
    const second = { id: "second", name: "Second upstream", keyUrl: "https://second.example/keys", shared: false, ownKey: true };
    const sent: unknown[] = [];
    let view: AiInfo = {
      ...keyed,
      upstreams: [anthropic, second],
      connected: [
        { id: "anthropic", on: true, last4: "x7Qa", problem: null },
        { id: "second", on: true, last4: "9zZz", problem: "key" },
      ],
    };
    api(() => view, {
      "PUT /api/ai/settings": async (r) => {
        const body = (await r.json()) as { upstreams: { id: string; on: boolean }[] };
        sent.push(body);
        view = { ...view, connected: body.upstreams.map((u) => ({ ...view.connected.find((c) => c.id === u.id)!, on: u.on })) };
        return noContent();
      },
    });
    renderApp("/settings/services/ai-actions");
    const list = within(await screen.findByRole("list", { name: "Providers" }));
    const names = () => list.getAllByRole("listitem").map((li) => li.getAttribute("aria-label"));
    expect(names()).toEqual(["Anthropic", "Second upstream"]);
    expect(within(list.getByRole("listitem", { name: "Second upstream" })).getByText("The provider refused the key, so its models can’t be listed.")).toBeInTheDocument();
    expect(list.getByRole("button", { name: "Move Anthropic up" })).toBeDisabled();
    await userEvent.click(list.getByRole("button", { name: "Move Second upstream up" }));
    await waitFor(() => expect(names()).toEqual(["Second upstream", "Anthropic"]));
    await userEvent.click(list.getByRole("switch", { name: "Use Second upstream" }));
    await waitFor(() => expect(list.getByRole("switch", { name: "Use Second upstream" })).not.toBeChecked());
    expect(sent).toEqual([
      { upstreams: [{ id: "second", on: true }, { id: "anthropic", on: true }] },
      { upstreams: [{ id: "second", on: false }, { id: "anthropic", on: true }] },
    ]);
  });

  it("sets a level Auto, showing what it resolves to, or pins a model with an effort it takes", async () => {
    const sent: unknown[] = [];
    let view = keyed;
    api(() => view, {
      "PUT /api/ai/settings": async (r) => {
        const body = (await r.json()) as { pins: Record<string, { model: string; effort: string }> };
        sent.push(body);
        const quick = body.pins.quick ? resolvedTo("claude-opus-5-5", "Claude Opus 5.5", body.pins.quick.effort, true) : autoResolved.quick;
        view = { ...view, pins: body.pins, resolved: { ...autoResolved, quick } };
        return noContent();
      },
    });
    renderApp("/settings/services/ai-actions");
    const levels = within(await screen.findByRole("region", { name: "Levels" }));
    const quick = levels.getByRole("combobox", { name: "Model for Quick" });
    expect(quick).toHaveValue("auto");
    expect(quick).toHaveAccessibleDescription("Runs with Claude Haiku 5.5 via Anthropic · low");
    expect(levels.queryByRole("combobox", { name: "Effort for Quick" })).not.toBeInTheDocument();
    expect(levels.getByRole("button", { name: "Set every level to Auto" })).toBeDisabled();
    // Opus takes medium and high, not Quick's low: the pin starts at its middle one.
    await userEvent.selectOptions(quick, "Claude Opus 5.5");
    await waitFor(() => expect(sent).toEqual([{ pins: { quick: { model: "anthropic/claude-opus-5-5", effort: "high" } } }]));
    const effort = await levels.findByRole("combobox", { name: "Effort for Quick" });
    expect(within(effort).getAllByRole("option").map((o) => o.textContent)).toEqual(["medium", "high"]);
    await userEvent.selectOptions(effort, "medium");
    await waitFor(() => expect(sent[1]).toEqual({ pins: { quick: { model: "anthropic/claude-opus-5-5", effort: "medium" } } }));
    expect(await levels.findByText("Runs with Claude Opus 5.5 via Anthropic · medium")).toBeInTheDocument();
    await userEvent.click(levels.getByRole("button", { name: "Set every level to Auto" }));
    await waitFor(() => expect(sent[2]).toEqual({ pins: {} }));
    expect(await levels.findByText("Runs with Claude Haiku 5.5 via Anthropic · low")).toBeInTheDocument();
  });

  it("says why a level resolves to nothing", async () => {
    api(() => info);
    renderApp("/settings/services/ai-actions");
    const levels = within(await screen.findByRole("region", { name: "Levels" }));
    expect(levels.getByRole("combobox", { name: "Model for Thorough" })).toHaveAccessibleDescription(connect);
    expect(within(levels.getByRole("combobox", { name: "Model for Thorough" })).getAllByRole("option").map((o) => o.textContent)).toEqual(["Auto"]);
  });

  it("edits the personal glossary in place and saves it whole, empty rows left out", async () => {
    const sent: unknown[] = [];
    api(() => info, {
      "PUT /api/ai/settings": async (r) => {
        sent.push(await r.json());
        return noContent();
      },
    });
    renderApp("/settings/services/ai-actions");
    const glossary = within(await screen.findByRole("region", { name: "Personal glossary" }));
    expect(glossary.getAllByRole("textbox", { name: "Term" })[0]).toHaveValue("Kumbu²");
    await userEvent.click(glossary.getByRole("button", { name: "Add term" }));
    await userEvent.type(glossary.getAllByRole("textbox", { name: "Term" })[1], "Lindenhof");
    await userEvent.type(glossary.getAllByRole("textbox", { name: "What it is" })[1], "a farm");
    await userEvent.click(glossary.getByRole("button", { name: "Add term" }));
    await userEvent.click(glossary.getAllByRole("button", { name: "Remove this term" })[0]);
    await userEvent.click(glossary.getByRole("button", { name: "Save glossary" }));
    await waitFor(() => expect(sent).toEqual([{ glossary: [{ term: "Lindenhof", note: "a farm" }] }]));
    expect(await glossary.findByText("Saved")).toBeInTheDocument();
  });

  it("shows_the_server_budget", async () => {
    const budget = { used: 12400, allowed: 50000, poolUsed: 80000, poolAllowed: null };
    api(() => ({ ...keyed, upstreams: [{ ...anthropic, shared: true }], budget, maxGroup: "medium" }));
    renderApp("/settings/services/ai-actions");
    const region = within(await page());
    expect(await region.findByText("Provided by your server: Anthropic")).toBeInTheDocument();
    expect(region.getByText("12,400 of 50,000 tokens used this month")).toBeInTheDocument();
    expect(region.getByRole("meter", { name: "Your budget this month" })).toHaveAttribute("aria-valuenow", "25");
    expect(region.getByText("80,000 tokens used this month by everyone, no limit")).toBeInTheDocument();
    expect(region.getByText("On the server’s keys: up to Medium. With your own key: every model.")).toBeInTheDocument();
  });

  it("says no limit, and shows nothing where no server key serves", async () => {
    api(() => ({ ...keyed, upstreams: [{ ...anthropic, shared: true }], budget: { used: 3, allowed: null, poolUsed: 3, poolAllowed: null }, maxGroup: null }));
    renderApp("/settings/services/ai-actions");
    expect(await within(await page()).findByText("3 tokens used this month, no limit")).toBeInTheDocument();
    cleanup();
    api(() => keyed);
    renderApp("/settings/services/ai-actions");
    await within(await page()).findByText("Key ending in x7Qa");
    expect(screen.queryByText(/Provided by your server/)).not.toBeInTheDocument();
  });

  it("hides_add_key_for_a_type_without_own_keys", async () => {
    const closed = { ...anthropic, shared: true, ownKey: false };
    api(() => ({ ...info, upstreams: [closed], connected: [{ id: "anthropic", on: true, last4: null, problem: null }], budget: { used: 0, allowed: 10, poolUsed: 0, poolAllowed: null } }));
    renderApp("/settings/services/ai-actions");
    const row = within(await screen.findByRole("listitem", { name: "Anthropic" }));
    expect(row.getByText("Provided by this server")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add provider…" })).not.toBeInTheDocument();
  });
});
