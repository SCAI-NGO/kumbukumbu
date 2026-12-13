// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { ProviderConnection, ProviderRow, ProvidersAdmin } from "../../providers/api";
import { useSession } from "../../state/session";
import { fakeApi, json, noContent, renderApp } from "../../test/app";

const admin = { id: "u1", username: "ada", display: "Ada", role: "admin" };

const types = [
  { id: "anthropic", name: "Anthropic", keyUrl: "https://platform.claude.com/settings/keys", capabilities: ["llm"], endpoint: false },
  { id: "tensorx", name: "TensorX", keyUrl: "https://docs.tensorx.ai/api-keys", capabilities: ["embeddings", "llm"], endpoint: false },
  { id: "ollama", name: "Ollama", keyUrl: "", capabilities: ["embeddings", "llm"], endpoint: true },
];

const row = (extra: Partial<ProviderRow> = {}): ProviderRow => ({ serves: "off", own: false, keyLast4: null, keyUnopenable: false, ...extra });
const connection = (id: string, type: string, label: string, extra: Partial<ProviderConnection> = {}): ProviderConnection => ({
  id,
  type,
  label,
  endpoint: null,
  keyLast4: null,
  keyUnopenable: false,
  rows: type === "anthropic" ? { llm: row() } : { embeddings: row(), llm: row() },
  ...extra,
});

const none = { defaultConnection: null, personBudget: null, poolBudget: null, maxGroup: null, poolUsed: 0, groups: null };
const groups = { "almost-free": ["DeepSeek Flash"], cheap: ["GLM Flash"], low: ["Claude Haiku"], medium: ["Kimi"], high: ["Claude Sonnet"], frontier: ["Claude Opus"] };

function view(extra: Partial<ProvidersAdmin> = {}): ProvidersAdmin {
  return {
    sealing: true,
    keysUnopenable: false,
    types: types as ProvidersAdmin["types"],
    connections: [connection("c1", "anthropic", "Anthropic"), connection("c2", "tensorx", "TensorX"), connection("c3", "ollama", "Ollama", { endpoint: "http://ollama:11434" })],
    capabilities: { embeddings: none, read: none, dictate: none, llm: { ...none, poolUsed: 12400, groups } },
    locked: { embeddings: null, read: null, dictate: null, llm: null },
    ...extra,
  };
}

function api(state: { current: ProvidersAdmin }, extra: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user: admin, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, []),
    "GET /api/access-requests": () => json(200, { enabled: false }),
    "GET /api/admin/providers": () => json(200, state.current),
    ...extra,
  });
}

const sent = (fetch: ReturnType<typeof fakeApi>, method: string, path: string) =>
  fetch.mock.calls.map(([r]) => r as Request).filter((r) => r.method === method && new URL(r.url).pathname === path);

const connectionGroup = async (name: string) => within(await screen.findByRole("group", { name }));

afterEach(() => {
  cleanup();
  useSession.getState().reset();
});

describe("Admin › External providers", () => {
  it("shows the sealing notice and no key fields without a sealing key", async () => {
    const off = { embeddings: none, read: none, dictate: none, llm: none };
    api({ current: view({ sealing: false, capabilities: off }) });
    renderApp("/settings/admin/providers");
    expect(await screen.findByRole("region", { name: "People's own keys only, for now" })).toBeInTheDocument();
    expect(screen.getByText("KUMBU_PROVIDERS_SEALING_KEY_FILE")).toBeInTheDocument();
    const anthropic = await connectionGroup("Anthropic");
    expect(anthropic.getByRole("checkbox", { name: "People's own keys for AI actions" })).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Key/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^Token/)).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: /Server key serves/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Capabilities" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Price groups" })).not.toBeInTheDocument();
    expect(screen.queryByText(/a month/)).not.toBeInTheDocument();
  });

  it("ticks own keys for a connection", async () => {
    const state = { current: view() };
    const fetch = api(state, { "PATCH /api/admin/providers/connections/c1": () => noContent() });
    renderApp("/settings/admin/providers");
    const anthropic = await connectionGroup("Anthropic");
    await userEvent.click(anthropic.getByRole("checkbox", { name: "People's own keys for AI actions" }));
    await waitFor(() => expect(sent(fetch, "PATCH", "/api/admin/providers/connections/c1")).toHaveLength(1));
    expect(await sent(fetch, "PATCH", "/api/admin/providers/connections/c1")[0].json()).toEqual({ rows: { llm: { own: true } } });
  });

  it("saves a key and shows last4", async () => {
    const state = { current: view() };
    const fetch = api(state, {
      "PUT /api/admin/providers/connections/c2/key": () => {
        state.current = view({ connections: [connection("c1", "anthropic", "Anthropic"), connection("c2", "tensorx", "TensorX", { keyLast4: "3f9a" })] });
        return noContent();
      },
    });
    renderApp("/settings/admin/providers");
    const tensorx = await connectionGroup("TensorX");
    await userEvent.type(tensorx.getByLabelText("Key of TensorX"), "tx-secret-3f9a");
    await userEvent.click(tensorx.getByRole("button", { name: "Save key" }));
    expect(await tensorx.findByText("Key ending in 3f9a")).toBeInTheDocument();
    expect(await sent(fetch, "PUT", "/api/admin/providers/connections/c2/key")[0].json()).toEqual({ key: "tx-secret-3f9a" });
    expect(tensorx.queryByLabelText("Key of TensorX")).not.toBeInTheDocument();
  });

  it("shows embeddings locked with the sentence", async () => {
    api({ current: view({ locked: { embeddings: "Ollama / TensorX", read: null, dictate: null, llm: null } }) });
    renderApp("/settings/admin/providers");
    const block = within(await screen.findByRole("group", { name: "Search by meaning" }));
    expect(block.getByText("Search by meaning is already handled via Ollama / TensorX on the instance installation level.")).toBeInTheDocument();
    expect(block.queryByRole("textbox")).not.toBeInTheDocument();
    expect(block.queryByRole("spinbutton")).not.toBeInTheDocument();
    // Voice isn't on this page yet, and says so.
    const reading = within(screen.getByRole("group", { name: "Reading aloud" }));
    expect(reading.getByText("Coming to this page in a later version; set up in .env for now.")).toBeInTheDocument();
  });

  it("adds a second ollama connection", async () => {
    const state = { current: view() };
    const fetch = api(state, {
      "POST /api/admin/providers/connections": () => {
        const added = connection("c4", "ollama", "Ollama, GPU box", { endpoint: "http://gpu:11434" });
        state.current = view({ connections: [...view().connections, added] });
        return json(201, added);
      },
    });
    renderApp("/settings/admin/providers");
    await userEvent.click(await screen.findByRole("button", { name: "Add connection…" }));
    const dialog = within(screen.getByRole("dialog", { name: "Add a connection" }));
    await userEvent.selectOptions(dialog.getByLabelText("Type"), "ollama");
    await userEvent.clear(dialog.getByLabelText("Label"));
    await userEvent.type(dialog.getByLabelText("Label"), "Ollama, GPU box");
    await userEvent.type(dialog.getByLabelText("Address"), "http://gpu:11434");
    await userEvent.click(dialog.getByRole("button", { name: "Add" }));
    expect(await screen.findByRole("group", { name: "Ollama, GPU box" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Add a connection" })).not.toBeInTheDocument();
    expect(await sent(fetch, "POST", "/api/admin/providers/connections")[0].json()).toEqual({ type: "ollama", label: "Ollama, GPU box", endpoint: "http://gpu:11434" });
  });

  it("saves the AI actions settings whole, budgets in tokens", async () => {
    const state = { current: view() };
    state.current.connections[1] = connection("c2", "tensorx", "TensorX", { keyLast4: "3f9a", rows: { embeddings: row(), llm: row({ serves: "all" }) } });
    const fetch = api(state, { "PUT /api/admin/providers/capabilities/llm": () => noContent() });
    renderApp("/settings/admin/providers");
    const llm = within(await screen.findByRole("group", { name: "AI actions" }));
    expect(llm.getByText("Used this month by everyone: 12,400 tokens")).toBeInTheDocument();
    await userEvent.selectOptions(llm.getByLabelText("Default connection"), "c2");
    await userEvent.selectOptions(llm.getByLabelText("Server keys reach up to"), "medium");
    await userEvent.type(llm.getByLabelText("Per person, a month (tokens)"), "50000");
    await userEvent.click(llm.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent(fetch, "PUT", "/api/admin/providers/capabilities/llm")).toHaveLength(1));
    expect(await sent(fetch, "PUT", "/api/admin/providers/capabilities/llm")[0].json()).toEqual({
      defaultConnection: "c2",
      personBudget: 50000,
      poolBudget: null,
      maxGroup: "medium",
    });
  });

  it("asks before removing a connection", async () => {
    const state = { current: view() };
    const fetch = api(state, { "DELETE /api/admin/providers/connections/c3": () => noContent() });
    renderApp("/settings/admin/providers");
    const ollama = await connectionGroup("Ollama");
    await userEvent.click(ollama.getByRole("button", { name: "Remove connection…" }));
    const dialog = within(screen.getByRole("alertdialog", { name: "Remove Ollama?" }));
    expect(sent(fetch, "DELETE", "/api/admin/providers/connections/c3")).toHaveLength(0);
    await userEvent.click(dialog.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(sent(fetch, "DELETE", "/api/admin/providers/connections/c3")).toHaveLength(1));
  });
});
