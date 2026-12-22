// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { aiInfo, aiVault, autoResolved, noModel, resolvedTo } from "../test/ai";
import { fakeApi, json, noContent, renderApp, user } from "../test/app";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
  localStorage.clear();
});

const work = { id: "v-work", name: "Work", notes: 3, embeddings: "internal", level: "owner", canWrite: true, shared: false, pending: false };
const garden = { id: "v-garden", name: "Garden", notes: 5, embeddings: "internal", level: "read", canWrite: false, shared: true, pending: false, owner: "Alice", ownerUsername: "alice", membership: "m1" };

/**
 * The server: Work (hers) and Garden (Alice's, shared with her); AI actions as `ai` says (null: not offered), each
 * vault's AI setup as `vaults` says. `puts` records what a vault's AI setup was sent.
 */
function server({ ai = aiInfo as object | null, vaults = {} as Record<string, object>, conflict = false } = {}) {
  const puts: { vault: string; body: unknown }[] = [];
  const views: Record<string, object> = { Work: aiVault, Garden: { ...aiVault, canMarkAdult: false }, ...vaults };
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [work, garden]),
    "GET /api/account/preferences": () => json(200, {}),
    "GET /api/vault-events": () => json(200, []),
    "GET /api/account/storage": () => json(200, { used: 0, limit: null, vaults: {} }),
    "GET /api/account/calendar": () => json(200, { zone: "Europe/Vienna", serverZone: "Europe/Vienna" }),
    "GET /api/ai": () => (ai ? json(200, ai) : json(404, { error: "This server doesn't offer AI actions." })),
    "GET /api/ai/vaults/*": (r) => json(200, views[decodeURIComponent(new URL(r.url).pathname.split("/").pop()!)]),
    "PUT /api/ai/vaults/*": async (r) => {
      const vault = decodeURIComponent(new URL(r.url).pathname.split("/").pop()!);
      const body = (await r.json()) as Record<string, unknown>;
      puts.push({ vault, body });
      const { was, ...policy } = (body.policy ?? {}) as { was?: object | null };
      if (conflict) return json(409, { error: "The limits of this vault changed meanwhile. Look at them as they are now." });
      views[vault] = { ...views[vault], ...body, ...(was !== undefined && { policy }) };
      return noContent();
    },
    "GET /api/keys": () => json(200, []),
    "GET /api/connections": () => json(200, []),
    "GET /api/dav-shares": () => json(200, { enabled: true, shares: [] }),
    "GET /api/vaults/*": () => json(200, []),
    "GET /api/activity/*": () => json(200, { days: [] }),
  });
  return { puts, views };
}

describe("a vault's AI actions tab (more AI providers spec §5, §6)", () => {
  it("isn't there while the server doesn't offer AI actions", async () => {
    server({ ai: null });
    renderApp("/settings/vaults/Work/agents");
    expect(await screen.findByRole("tab", { name: "Agents" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "AI actions" })).not.toBeInTheDocument();
  });

  it("lets the owner mark her vault adult, saying in a line what that does", async () => {
    const { puts } = server();
    renderApp("/settings/vaults/Work/ai");
    const mark = await screen.findByRole("switch", { name: "Adult vault" });
    expect(mark).not.toBeChecked();
    expect(mark).toHaveAccessibleDescription(/models made by Anthropic or OpenAI are never used/);
    await userEvent.click(mark);
    await waitFor(() => expect(puts).toEqual([{ vault: "Work", body: { adult: true } }]));
    await waitFor(() => expect(mark).toBeChecked());
  });

  it("shows no adult mark to a member, nor to the owner while the server's adult mode is off", async () => {
    server({ vaults: { Garden: { ...aiVault, canMarkAdult: false, adult: true } } });
    renderApp("/settings/vaults/Garden/ai");
    expect(await screen.findByText("Its owner marked this vault adult: models made by Anthropic or OpenAI aren’t used here.")).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Adult vault" })).not.toBeInTheDocument();
    cleanup();

    server({ ai: { ...aiInfo, adultMode: false }, vaults: { Work: { ...aiVault, adult: true } } });
    renderApp("/settings/vaults/Work/ai");
    expect(await screen.findByText("This server has adult mode off, so adult vaults have no AI actions.")).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Adult vault" })).not.toBeInTheDocument();
  });

  it("keeps the person's own levels here: Inherit, Auto or a pin, each with what it resolves to in this vault", async () => {
    const { puts, views } = server({ vaults: { Garden: { ...aiVault, canMarkAdult: false, overrides: { thorough: { auto: true } }, resolved: { ...autoResolved, balanced: noModel() } } } });
    renderApp("/settings/vaults/Garden/ai");
    const levels = within(await screen.findByRole("region", { name: "Your levels in this vault" }));
    const quick = levels.getByRole("combobox", { name: "Model for Quick" });
    expect(quick).toHaveValue("inherit");
    expect(quick).toHaveAccessibleDescription("Runs with Claude Haiku 5.5 via Anthropic · low");
    expect(levels.getByRole("combobox", { name: "Model for Balanced" })).toHaveAccessibleDescription("No allowed model for this level in this vault.");
    expect(levels.getByRole("combobox", { name: "Model for Thorough" })).toHaveValue("auto");

    await userEvent.selectOptions(quick, "Claude Sonnet 5.5");
    await waitFor(() => expect(puts).toEqual([{ vault: "Garden", body: { overrides: { thorough: { auto: true }, quick: { pin: { model: "anthropic/claude-sonnet-5-5", effort: "low" } } } } }]));
    views.Garden = { ...views.Garden, resolved: { ...autoResolved, quick: resolvedTo("claude-sonnet-5-5", "Claude Sonnet 5.5", "low", true) } };
    await waitFor(() => expect(quick).toHaveValue("pin:anthropic/claude-sonnet-5-5"));
    expect(await levels.findByRole("combobox", { name: "Effort for Quick" })).toHaveValue("low");

    await userEvent.selectOptions(levels.getByRole("combobox", { name: "Model for Thorough" }), "Inherit");
    await waitFor(() => expect(puts[1]).toEqual({ vault: "Garden", body: { overrides: { quick: { pin: { model: "anthropic/claude-sonnet-5-5", effort: "low" } } } } }));
    // A member's overrides are hers: the owner's adult mark isn't offered to her.
    expect(screen.queryByRole("switch", { name: "Adult vault" })).not.toBeInTheDocument();
  });

  it("lets the owner limit the providers and makers: everything ticked at first, never none, and the other list kept", async () => {
    const { puts } = server();
    renderApp("/settings/vaults/Work/ai");
    const box = within(await screen.findByRole("region", { name: "Providers and models allowed here" }));
    expect(box.getByText(/for a prompt from this vault wherever it runs/)).toBeInTheDocument();
    await userEvent.click(box.getByRole("switch", { name: "Limit the providers" }));
    const providers = within(await box.findByRole("group", { name: "Allowed providers" }));
    expect(puts.at(-1)?.body).toEqual({ policy: { providers: ["anthropic", "mistral", "ollama"], makers: null, was: null } });
    await userEvent.click(providers.getByRole("checkbox", { name: "Anthropic" }));
    await waitFor(() => expect(providers.getByRole("checkbox", { name: "Anthropic" })).not.toBeChecked());
    await userEvent.click(providers.getByRole("checkbox", { name: "This server’s own models" }));
    await waitFor(() => expect(puts.at(-1)?.body).toEqual({ policy: { providers: ["mistral"], makers: null, was: { providers: ["mistral", "ollama"], makers: null } } }));
    await waitFor(() => expect(providers.getByRole("checkbox", { name: "Anthropic" })).toBeEnabled());
    expect(providers.getByRole("checkbox", { name: "Mistral" })).toBeDisabled();
    await userEvent.click(box.getByRole("switch", { name: "Limit the model makers" }));
    await waitFor(() => expect(puts.at(-1)?.body).toEqual({ policy: { providers: ["mistral"], makers: ["anthropic", "z-ai"], was: { providers: ["mistral"], makers: null } } }));
    await waitFor(() => expect(box.getByRole("switch", { name: "Limit the providers" })).toBeEnabled());
    await userEvent.click(box.getByRole("switch", { name: "Limit the providers" }));
    await waitFor(() => expect(puts.at(-1)?.body).toEqual({ policy: { providers: null, makers: ["anthropic", "z-ai"], was: { providers: ["mistral"], makers: ["anthropic", "z-ai"] } } }));
  });

  it("shows the limits as they are now where they were changed elsewhere meanwhile", async () => {
    const { views } = server({ conflict: true });
    renderApp("/settings/vaults/Work/ai");
    const box = within(await screen.findByRole("region", { name: "Providers and models allowed here" }));
    views.Work = { ...views.Work, policy: { providers: ["mistral"], makers: null } };
    await userEvent.click(box.getByRole("switch", { name: "Limit the model makers" }));
    expect(await box.findByText(/The limits of this vault changed meanwhile/)).toBeInTheDocument();
    await waitFor(() => expect(box.getByRole("checkbox", { name: "Mistral" })).toBeChecked());
    expect(box.getByRole("checkbox", { name: "Anthropic" })).not.toBeChecked();
    expect(box.getByRole("switch", { name: "Limit the model makers" })).not.toBeChecked();
  });

  it("keeps a provider that is allowed but no longer offered, to be unticked", async () => {
    server({ vaults: { Work: { ...aiVault, policy: { providers: ["mistral", "gone"], makers: null } } } });
    renderApp("/settings/vaults/Work/ai");
    const box = within(await screen.findByRole("region", { name: "Providers and models allowed here" }));
    await userEvent.click(box.getByRole("checkbox", { name: "gone" }));
    await waitFor(() => expect(box.queryByRole("checkbox", { name: "gone" })).not.toBeInTheDocument());
    expect(box.getByRole("checkbox", { name: "Mistral" })).toBeDisabled();
  });

  it("shows a member what the owner allows, with nothing to change", async () => {
    server({ vaults: { Garden: { ...aiVault, canMarkAdult: false, policy: { providers: ["mistral", "ollama"] } } } });
    renderApp("/settings/vaults/Garden/ai");
    const box = within(await screen.findByRole("region", { name: "Providers and models allowed here" }));
    expect(box.getByText("Providers: Mistral, This server’s own models")).toBeInTheDocument();
    expect(box.queryByText(/Model makers:/)).not.toBeInTheDocument();
    expect(box.queryByRole("switch")).not.toBeInTheDocument();
  });
});
