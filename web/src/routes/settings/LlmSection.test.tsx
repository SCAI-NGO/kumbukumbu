// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../../state/session";
import { fakeApi, json, noContent, renderApp, user } from "../../test/app";

const model = (id: string, name: string, efforts = ["low", "medium", "high"]) => ({ id: `anthropic/${id}`, name, efforts });
const levels = {
  quick: { model: "anthropic/claude-haiku-5-5", effort: "low" },
  balanced: { model: "anthropic/claude-sonnet-5-5", effort: "medium" },
  thorough: { model: "anthropic/claude-opus-5-5", effort: "high" },
};
const info = {
  providers: [
    {
      id: "anthropic",
      name: "Anthropic · Claude",
      keyUrl: "https://platform.claude.com/settings/keys",
      models: [model("claude-haiku-5-5", "Claude Haiku 5.5"), model("claude-sonnet-5-5", "Claude Sonnet 5.5"), model("claude-opus-5-5", "Claude Opus 5.5", ["medium", "high"])],
    },
  ],
  keys: [] as { provider: string; last4: string }[],
  levels,
  defaults: levels,
  remembered: {},
  targets: [],
  glossary: [{ term: "Kumbu²", note: "note-taking app" }],
};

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

describe("Settings, External: LLM (AI actions spec §9)", () => {
  it("isn't there while the server doesn't offer AI actions", async () => {
    api(() => null);
    renderApp("/settings/external/llm");
    expect(await screen.findByText("This server offers no external services.")).toBeInTheDocument();
  });

  it("is a tab of External when it does, saying what goes to the provider", async () => {
    api(() => info);
    renderApp("/settings/external/llm");
    const region = within(await page());
    expect(screen.getByRole("tab", { name: "LLM" })).toHaveAttribute("aria-selected", "true");
    expect(region.getByRole("note")).toHaveTextContent("the note’s body, its vault’s glossary and the prompt. Nothing else of the vault.");
    expect(region.getByText("No provider added yet.")).toBeInTheDocument();
  });

  it("adds a provider with a key, then shows it by its last four characters", async () => {
    let view = info;
    const bodies: unknown[] = [];
    api(() => view, {
      "PUT /api/ai/keys/anthropic": async (r) => {
        bodies.push(await r.json());
        view = { ...info, keys: [{ provider: "anthropic", last4: "x7Qa" }] };
        return noContent();
      },
    });
    renderApp("/settings/external/llm");
    await userEvent.click(within(await page()).getByRole("button", { name: "Add provider…" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Add provider" }));
    expect(dialog.getByRole("radio", { name: "Anthropic · Claude" })).toBeChecked();
    expect(dialog.getByRole("link", { name: "platform.claude.com" })).toHaveAttribute("href", "https://platform.claude.com/settings/keys");
    expect(dialog.getByText(/pays for it with their own key/)).toBeInTheDocument();
    await userEvent.type(dialog.getByLabelText("API key"), " sk-ant-x7Qa ");
    await userEvent.click(dialog.getByRole("button", { name: "Save key" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add provider" })).not.toBeInTheDocument());
    expect(bodies).toEqual([{ key: "sk-ant-x7Qa" }]);
    const row = within(await screen.findByRole("group", { name: "Anthropic · Claude" }));
    expect(row.getByText("Key ending in x7Qa")).toBeInTheDocument();
    // Every provider is added: nothing left to add.
    expect(screen.queryByRole("button", { name: "Add provider…" })).not.toBeInTheDocument();
  });

  it("shows the server's sentence for a key the provider refused", async () => {
    api(() => info, { "PUT /api/ai/keys/anthropic": () => json(400, { error: "Anthropic refused this key." }) });
    renderApp("/settings/external/llm");
    await userEvent.click(within(await page()).getByRole("button", { name: "Add provider…" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Add provider" }));
    await userEvent.type(dialog.getByLabelText("API key"), "sk-wrong-0000");
    await userEvent.click(dialog.getByRole("button", { name: "Save key" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("Anthropic refused this key.");
  });

  it("removes a key after asking", async () => {
    let view = { ...info, keys: [{ provider: "anthropic", last4: "x7Qa" }] };
    let removed = false;
    api(() => view, {
      "DELETE /api/ai/keys/anthropic": () => {
        removed = true;
        view = { ...info, keys: [] };
        return noContent();
      },
    });
    renderApp("/settings/external/llm");
    const row = within(await screen.findByRole("group", { name: "Anthropic · Claude" }));
    await userEvent.click(row.getByRole("button", { name: "Replace key…" }));
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Replace the key for Anthropic · Claude" })).getByRole("button", { name: "Cancel" }));
    await userEvent.click(row.getByRole("button", { name: "Remove…" }));
    const ask = within(await screen.findByRole("alertdialog", { name: "Remove the key for Anthropic · Claude?" }));
    await userEvent.click(ask.getByRole("button", { name: "Remove key" }));
    await waitFor(() => expect(removed).toBe(true));
    expect(await within(await page()).findByText("No provider added yet.")).toBeInTheDocument();
  });

  it("saves a level's model, its effort following what the model takes, and resets to the defaults", async () => {
    const sent: unknown[] = [];
    let view = info;
    api(() => view, {
      "PUT /api/ai/settings": async (r) => {
        const body = (await r.json()) as { levels: typeof levels };
        sent.push(body);
        view = { ...view, levels: body.levels };
        return noContent();
      },
    });
    renderApp("/settings/external/llm");
    const levelsRegion = within(await screen.findByRole("region", { name: "Levels" }));
    expect(levelsRegion.getByRole("button", { name: "Reset to defaults" })).toBeDisabled();
    await userEvent.selectOptions(levelsRegion.getByRole("combobox", { name: "Model for Quick" }), "Claude Opus 5.5");
    await waitFor(() => expect(sent).toEqual([{ levels: { ...levels, quick: { model: "anthropic/claude-opus-5-5", effort: "high" } } }]));
    await userEvent.click(levelsRegion.getByRole("button", { name: "Reset to defaults" }));
    await waitFor(() => expect(sent[1]).toEqual({ levels }));
  });

  it("edits the personal glossary in place and saves it whole, empty rows left out", async () => {
    const sent: unknown[] = [];
    api(() => info, {
      "PUT /api/ai/settings": async (r) => {
        sent.push(await r.json());
        return noContent();
      },
    });
    renderApp("/settings/external/llm");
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
});
