// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type {
  ProviderConnection,
  ProviderRow,
  ProvidersAdmin,
} from "../../providers/api";
import { useSession } from "../../state/session";
import { fakeApi, json, noContent, renderApp } from "../../test/app";

const admin = { id: "u1", username: "ada", display: "Ada", role: "admin" };

const types = [
  {
    id: "anthropic",
    name: "Anthropic",
    keyUrl: "https://platform.claude.com/settings/keys",
    capabilities: ["llm"],
    endpoint: false,
    ownKeys: ["llm"],
  },
  {
    id: "tensorx",
    name: "TensorX",
    keyUrl: "https://docs.tensorx.ai/api-keys",
    capabilities: ["embeddings", "llm"],
    endpoint: false,
    ownKeys: ["embeddings", "llm"],
  },
  {
    id: "ollama",
    name: "Ollama",
    keyUrl: "",
    capabilities: ["embeddings", "llm"],
    endpoint: true,
    ownKeys: [],
  },
];
const mistral = {
  id: "mistral",
  name: "Mistral",
  keyUrl: "https://console.mistral.ai/api-keys",
  capabilities: ["embeddings", "llm"],
  endpoint: false,
  ownKeys: ["llm"],
};

const row = (extra: Partial<ProviderRow> = {}): ProviderRow => ({
  serves: "off",
  own: false,
  keyLast4: null,
  keyUnopenable: false,
  ...extra,
});
const connection = (
  id: string,
  type: string,
  label: string,
  extra: Partial<ProviderConnection> = {},
): ProviderConnection => ({
  id,
  type,
  label,
  endpoint: null,
  keyLast4: null,
  keyUnopenable: false,
  rows:
    type === "anthropic" ? { llm: row() } : { embeddings: row(), llm: row() },
  ollama: type === "ollama" ? { model: "4b", keepAliveMinutes: 4 } : null,
  ...extra,
});

const none = {
  defaultConnection: null,
  personBudget: null,
  poolBudget: null,
  maxGroup: null,
  poolUsed: 0,
  groups: null,
  voice: null,
};
const readVoice = {
  region: "default",
  zeroRetention: false,
  model: null,
  defaultVoice: null,
  defaultModel: "eleven_flash_v2_5",
};
const dictateVoice = {
  region: "default",
  zeroRetention: false,
  model: "scribe_v2_realtime",
  defaultVoice: null,
  defaultModel: "scribe_v3_live",
};
const read = { ...none, voice: readVoice };
const dictate = { ...none, voice: dictateVoice };
const groups = {
  "almost-free": ["DeepSeek Flash"],
  cheap: ["GLM Flash"],
  low: ["Claude Haiku"],
  medium: ["Kimi"],
  high: ["Claude Sonnet"],
  frontier: ["Claude Opus"],
};

function view(extra: Partial<ProvidersAdmin> = {}): ProvidersAdmin {
  return {
    sealing: true,
    keysUnopenable: false,
    types: types as ProvidersAdmin["types"],
    connections: [
      connection("c1", "anthropic", "Anthropic"),
      connection("c2", "tensorx", "TensorX"),
      connection("c3", "ollama", "Ollama", { endpoint: "http://ollama:11434" }),
    ],
    capabilities: {
      embeddings: none,
      read,
      dictate,
      llm: { ...none, poolUsed: 12400, groups },
    },
    locked: { embeddings: null, read: null, dictate: null, llm: null },
    ...extra,
  };
}

function api(
  state: { current: ProvidersAdmin },
  extra: Parameters<typeof fakeApi>[0] = {},
) {
  return fakeApi({
    "GET /api/session": () =>
      json(200, { user: admin, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, []),
    "GET /api/access-requests": () => json(200, { enabled: false }),
    "GET /api/admin/providers": () => json(200, state.current),
    ...extra,
  });
}

const sent = (
  fetch: ReturnType<typeof fakeApi>,
  method: string,
  path: string,
) =>
  fetch.mock.calls
    .map(([r]) => r as Request)
    .filter((r) => r.method === method && new URL(r.url).pathname === path);

/** Opens a connection's dialog from the Connections tab's list. */
const connectionGroup = async (name: string) => {
  const done = screen.queryByRole("button", { name: "Done" });
  if (done) await userEvent.click(done);
  await userEvent.click(await screen.findByRole("button", { name }));
  return within(await screen.findByRole("dialog", { name }));
};

/** Moves to one of the page's tabs. */
const showTab = async (name: string) =>
  userEvent.click(await screen.findByRole("tab", { name }));

afterEach(() => {
  cleanup();
  useSession.getState().reset();
});

describe("Admin › External providers", () => {
  it("shows the sealing notice and no key fields without a sealing key", async () => {
    const off = { embeddings: none, read, dictate, llm: none };
    api({ current: view({ sealing: false, capabilities: off }) });
    renderApp("/settings/admin/providers");
    expect(
      await screen.findByRole("region", {
        name: "People's own keys only, for now",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("KUMBU_PROVIDERS_SEALING_KEY_FILE"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Key ending in|No key/)).not.toBeInTheDocument();
    const anthropic = await connectionGroup("Anthropic");
    expect(
      anthropic.getByRole("checkbox", {
        name: "People may use their own keys for AI actions",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Key/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^Token/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("radiogroup", { name: /Server key serves/ }),
    ).not.toBeInTheDocument();
    await userEvent.click(anthropic.getByRole("button", { name: "Done" }));
    await showTab("AI actions");
    expect(
      screen.getByRole("group", { name: "Served by" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "AI actions" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Price groups")).not.toBeInTheDocument();
    expect(screen.queryByText(/a month/)).not.toBeInTheDocument();
  });

  it("lists each connection on one line: its key and what it serves for whom", async () => {
    const tensorx = connection("c2", "tensorx", "TensorX", {
      keyLast4: "3f9a",
      rows: {
        embeddings: row({ serves: "pick" }),
        llm: row({ serves: "all", own: true }),
      },
    });
    const anthropic = connection("c1", "anthropic", "Anthropic", {
      rows: { llm: row({ own: true }) },
    });
    api({
      current: view({
        connections: [
          anthropic,
          tensorx,
          connection("c3", "ollama", "Ollama", {
            endpoint: "http://ollama:11434",
          }),
        ],
      }),
    });
    renderApp("/settings/admin/providers");
    expect(
      await screen.findByRole("button", { name: "TensorX" }),
    ).toHaveAccessibleDescription(
      "Key ending in 3f9a Semantic search: people you pick AI actions: everyone",
    );
    expect(
      screen.getByRole("button", { name: "Anthropic" }),
    ).toHaveAccessibleDescription("No key AI actions: own keys");
    expect(
      screen.getByRole("button", { name: "Ollama" }),
    ).toHaveAccessibleDescription("Your server Not in use");
  });

  it("names a connection's type under it only where its label doesn't", async () => {
    api({
      current: view({
        connections: [
          connection("c1", "anthropic", "Anthropic"),
          connection("c2", "tensorx", "TensorX EU"),
          connection("c3", "ollama", "Ollama", {
            endpoint: "http://ollama:11434",
          }),
        ],
      }),
    });
    renderApp("/settings/admin/providers");
    expect(
      (await screen.findByRole("button", { name: "Anthropic" })).textContent,
    ).toBe("AnthropicNo keyNot in use");
    expect(screen.getByRole("button", { name: "TensorX EU" }).textContent).toBe(
      "TensorX EUTensorXNo keyNot in use",
    );
    // An endpoint's address is worth its line, whatever the label.
    expect(screen.getByRole("button", { name: "Ollama" }).textContent).toBe(
      "OllamaOllama · http://ollama:11434Your serverNot in use",
    );
  });

  it("opens a connection from a capability's tab, by who it serves", async () => {
    const state = { current: view() };
    state.current.connections[1] = connection("c2", "tensorx", "TensorX", {
      keyLast4: "3f9a",
      rows: { embeddings: row(), llm: row({ serves: "all" }) },
    });
    state.current.capabilities.llm = {
      ...state.current.capabilities.llm,
      defaultConnection: "c2",
    };
    api(state);
    renderApp("/settings/admin/providers");
    await showTab("AI actions");
    const served = within(screen.getByRole("group", { name: "Served by" }));
    expect(served.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "AnthropicNo keyOff",
      "TensorXKey ending in 3f9aFor everyoneDefault",
      "OllamaYour serverOff",
    ]);
    await userEvent.click(served.getByRole("button", { name: /^TensorX/ }));
    const dialog = within(
      await screen.findByRole("dialog", { name: "TensorX" }),
    );
    expect(
      within(
        dialog.getByRole("radiogroup", {
          name: "Server key serves AI actions",
        }),
      ).getByRole("radio", { name: "Everyone" }),
    ).toBeChecked();
    // Price groups are there, folded away.
    expect(
      screen.getByText("Price groups").closest("details"),
    ).not.toHaveAttribute("open");
  });

  it("ticks own keys for a connection", async () => {
    const state = { current: view() };
    const fetch = api(state, {
      "PATCH /api/admin/providers/connections/c1": () => noContent(),
    });
    renderApp("/settings/admin/providers");
    const anthropic = await connectionGroup("Anthropic");
    await userEvent.click(
      anthropic.getByRole("checkbox", {
        name: "People may use their own keys for AI actions",
      }),
    );
    await waitFor(() =>
      expect(
        sent(fetch, "PATCH", "/api/admin/providers/connections/c1"),
      ).toHaveLength(1),
    );
    expect(
      await sent(
        fetch,
        "PATCH",
        "/api/admin/providers/connections/c1",
      )[0].json(),
    ).toEqual({ rows: { llm: { own: true } } });
  });

  it("saves a key and shows last4", async () => {
    const state = { current: view() };
    const fetch = api(state, {
      "PUT /api/admin/providers/connections/c2/key": () => {
        state.current = view({
          connections: [
            connection("c1", "anthropic", "Anthropic"),
            connection("c2", "tensorx", "TensorX", { keyLast4: "3f9a" }),
          ],
        });
        return noContent();
      },
    });
    renderApp("/settings/admin/providers");
    const tensorx = await connectionGroup("TensorX");
    await userEvent.type(
      tensorx.getByLabelText("Key of TensorX"),
      "tx-secret-3f9a",
    );
    await userEvent.click(tensorx.getByRole("button", { name: "Save key" }));
    expect(await tensorx.findByText("Key ending in 3f9a")).toBeInTheDocument();
    expect(
      await sent(
        fetch,
        "PUT",
        "/api/admin/providers/connections/c2/key",
      )[0].json(),
    ).toEqual({ key: "tx-secret-3f9a" });
    expect(tensorx.queryByLabelText("Key of TensorX")).not.toBeInTheDocument();
  });

  it("shows embeddings locked with the sentence", async () => {
    api({
      current: view({
        locked: {
          embeddings: "Ollama / TensorX",
          read: null,
          dictate: null,
          llm: null,
        },
      }),
    });
    renderApp("/settings/admin/providers");
    await showTab("Semantic search");
    expect(
      screen.queryByRole("group", { name: "Served by" }),
    ).not.toBeInTheDocument();
    const block = within(
      await screen.findByRole("group", { name: "Semantic search" }),
    );
    expect(
      block.getByText(
        "Semantic search is already handled via Ollama / TensorX on the instance installation level.",
      ),
    ).toBeInTheDocument();
    expect(block.queryByRole("textbox")).not.toBeInTheDocument();
    expect(block.queryByRole("spinbutton")).not.toBeInTheDocument();
    // Only semantic search is locked; voice is set up here.
    await showTab("Voice");
    const reading = within(
      screen.getByRole("group", { name: "Reading aloud" }),
    );
    expect(reading.getByLabelText("Region")).toHaveValue("default");
    expect(
      reading.getByLabelText("Per person, a month (characters)"),
    ).toBeInTheDocument();
    expect(
      reading.queryByText(
        "Coming to this page in a later version; set up in .env for now.",
      ),
    ).not.toBeInTheDocument();
  });

  it("shows reading aloud and dictation settings without a sealing key", async () => {
    api({
      current: view({
        sealing: false,
        capabilities: { embeddings: none, read, dictate, llm: none },
      }),
    });
    renderApp("/settings/admin/providers");
    await showTab("Voice");
    const section = within(
      await screen.findByRole("tabpanel", { name: "Voice" }),
    );
    const reading = within(
      section.getByRole("group", { name: "Reading aloud" }),
    );
    expect(reading.getByRole("combobox", { name: "Region" })).toHaveValue(
      "default",
    );
    expect(
      reading.getByRole("option", { name: "European Union" }),
    ).toBeInTheDocument();
    expect(
      reading.getByRole("checkbox", {
        name: "Zero retention: ElevenLabs keeps nothing of it",
      }),
    ).not.toBeChecked();
    // No model chosen: the field stays empty and shows the code's, which an update may change.
    expect(reading.getByRole("textbox", { name: "Model" })).toHaveValue("");
    expect(reading.getByRole("textbox", { name: "Model" })).toHaveAttribute(
      "placeholder",
      "eleven_flash_v2_5",
    );
    expect(
      reading.getByRole("textbox", { name: "Model" }),
    ).toHaveAccessibleDescription(
      "Left empty, it follows Kumbu²'s default, which an update may change.",
    );
    expect(reading.getByRole("textbox", { name: "Default voice" })).toHaveValue(
      "",
    );
    expect(
      reading.getByText(
        "Region and zero retention apply to reading aloud and dictation.",
      ),
    ).toBeInTheDocument();
    expect(reading.queryByRole("spinbutton")).not.toBeInTheDocument();
    expect(
      reading.queryByLabelText("Default connection"),
    ).not.toBeInTheDocument();
    const dictation = within(section.getByRole("group", { name: "Dictation" }));
    expect(dictation.getByRole("textbox", { name: "Model" })).toHaveValue(
      "scribe_v2_realtime",
    );
    expect(
      dictation.queryByRole("textbox", { name: "Default voice" }),
    ).not.toBeInTheDocument();
  });

  it("saves the region for both voice capabilities", async () => {
    const state = { current: view() };
    const fetch = api(state, {
      "PUT /api/admin/providers/capabilities/read/voice": async (r) => {
        const body = await r.clone().json();
        const c = state.current.capabilities;
        const shared = {
          region: body.region,
          zeroRetention: body.zeroRetention,
        };
        state.current = {
          ...state.current,
          capabilities: {
            ...c,
            read: {
              ...c.read,
              voice: {
                ...c.read.voice!,
                ...shared,
                model: body.model,
                defaultVoice: body.defaultVoice,
              },
            },
            dictate: {
              ...c.dictate,
              voice: { ...c.dictate.voice!, ...shared },
            },
          },
        };
        return noContent();
      },
    });
    renderApp("/settings/admin/providers");
    await showTab("Voice");
    await userEvent.type(
      within(await screen.findByRole("group", { name: "Dictation" })).getByRole(
        "textbox",
        { name: "Model" },
      ),
      "_x",
    );
    const reading = within(
      within(
        await screen.findByRole("group", { name: "Reading aloud" }),
      ).getByRole("form", { name: "Voice settings" }),
    );
    await userEvent.selectOptions(
      reading.getByRole("combobox", { name: "Region" }),
      "eu",
    );
    await userEvent.click(
      reading.getByRole("checkbox", {
        name: "Zero retention: ElevenLabs keeps nothing of it",
      }),
    );
    await userEvent.type(
      reading.getByRole("textbox", { name: "Default voice" }),
      "voice_42",
    );
    await userEvent.click(reading.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(
        sent(fetch, "PUT", "/api/admin/providers/capabilities/read/voice"),
      ).toHaveLength(1),
    );
    expect(
      await sent(
        fetch,
        "PUT",
        "/api/admin/providers/capabilities/read/voice",
      )[0].json(),
    ).toEqual({
      region: "eu",
      zeroRetention: true,
      model: null,
      defaultVoice: "voice_42",
    });
    const dictation = within(screen.getByRole("group", { name: "Dictation" }));
    await waitFor(() =>
      expect(dictation.getByRole("combobox", { name: "Region" })).toHaveValue(
        "eu",
      ),
    );
    // The other block's unsaved model stays as typed.
    expect(dictation.getByRole("textbox", { name: "Model" })).toHaveValue(
      "scribe_v2_realtime_x",
    );
    expect(
      dictation.getByRole("checkbox", {
        name: "Zero retention: ElevenLabs keeps nothing of it",
      }),
    ).toBeChecked();
    expect(
      within(screen.getByRole("group", { name: "Reading aloud" })).getByText(
        "Saved",
      ),
    ).toBeInTheDocument();
  });

  it("sets the dictation budget in minutes", async () => {
    const state = { current: view() };
    state.current.capabilities.dictate = { ...dictate, poolUsed: 42 };
    const fetch = api(state, {
      "PUT /api/admin/providers/capabilities/dictate": () => noContent(),
    });
    renderApp("/settings/admin/providers");
    await showTab("Voice");
    const block = within(
      await screen.findByRole("group", { name: "Dictation" }),
    );
    expect(
      block.getByText("Used this month by everyone: 42 min"),
    ).toBeInTheDocument();
    expect(
      block.queryByLabelText("Server keys reach up to"),
    ).not.toBeInTheDocument();
    const keys = within(block.getByRole("form", { name: "Server keys" }));
    await userEvent.type(
      keys.getByLabelText("Per person, a month (minutes)"),
      "15",
    );
    await userEvent.type(
      keys.getByLabelText("Everyone together, a month (minutes)"),
      "600",
    );
    await userEvent.click(keys.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(
        sent(fetch, "PUT", "/api/admin/providers/capabilities/dictate"),
      ).toHaveLength(1),
    );
    expect(
      await sent(
        fetch,
        "PUT",
        "/api/admin/providers/capabilities/dictate",
      )[0].json(),
    ).toEqual({
      defaultConnection: null,
      personBudget: 15,
      poolBudget: 600,
      maxGroup: null,
    });
  });

  it("shows voice locked with the sentence when KUMBU_VOICE is on", async () => {
    const elevenlabs = {
      id: "elevenlabs",
      name: "ElevenLabs",
      keyUrl: "https://elevenlabs.io/app/settings/api-keys",
      capabilities: ["read", "dictate"],
      endpoint: false,
      ownKeys: ["read", "dictate"],
    };
    const voiceConnection = connection("c4", "elevenlabs", "ElevenLabs", {
      rows: { read: row(), dictate: row() },
    });
    api({
      current: view({
        types: [...types, elevenlabs] as ProvidersAdmin["types"],
        connections: [...view().connections, voiceConnection],
        locked: {
          embeddings: null,
          read: "ElevenLabs",
          dictate: "ElevenLabs",
          llm: null,
        },
      }),
    });
    renderApp("/settings/admin/providers");
    await showTab("Voice");
    const reading = within(
      await screen.findByRole("group", { name: "Reading aloud" }),
    );
    expect(
      reading.getByText(
        "Reading aloud is already handled via ElevenLabs on the instance installation level.",
      ),
    ).toBeInTheDocument();
    expect(reading.queryByRole("combobox")).not.toBeInTheDocument();
    expect(reading.queryByRole("spinbutton")).not.toBeInTheDocument();
    const dictation = within(screen.getByRole("group", { name: "Dictation" }));
    expect(
      dictation.getByText(
        "Dictation is already handled via ElevenLabs on the instance installation level.",
      ),
    ).toBeInTheDocument();
    await showTab("Connections");
    const card = await connectionGroup("ElevenLabs");
    expect(
      card.queryByRole("radiogroup", {
        name: "Server key serves Reading aloud",
      }),
    ).not.toBeInTheDocument();
    expect(
      card.getByText(
        "Dictation is already handled via ElevenLabs on the instance installation level.",
      ),
    ).toBeInTheDocument();
  });

  it("moves along the tabs with the left and right arrows", async () => {
    api({ current: view() });
    renderApp("/settings/admin/providers");
    const tabs = await screen.findByRole("tablist", {
      name: "External providers",
    });
    expect(tabs).not.toHaveAttribute("aria-orientation", "vertical");
    await userEvent.click(screen.getByRole("tab", { name: "Connections" }));
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "AI actions" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(screen.getByRole("tab", { name: "Voice" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("tells two connections of one type apart by their key where they serve", async () => {
    const state = { current: view() };
    state.current.connections = [
      connection("c2", "tensorx", "TensorX", {
        keyLast4: "3f9a",
        rows: { embeddings: row(), llm: row({ serves: "all" }) },
      }),
      connection("c5", "tensorx", "TensorX", {
        rows: { embeddings: row(), llm: row({ own: true }) },
      }),
    ];
    api(state);
    renderApp("/settings/admin/providers");
    await showTab("AI actions");
    const served = within(screen.getByRole("group", { name: "Served by" }));
    expect(served.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "TensorXKey ending in 3f9aFor everyone",
      "TensorXNo keyOwn keys only",
    ]);
  });

  it("opens the keyless connection of a type rather than adding a second", async () => {
    const fetch = api({ current: view() });
    renderApp("/settings/admin/providers");
    await userEvent.click(
      await screen.findByRole("button", { name: "Add connection…" }),
    );
    const dialog = within(
      screen.getByRole("dialog", { name: "Add a connection" }),
    );
    await userEvent.selectOptions(dialog.getByLabelText("Type"), "tensorx");
    expect(dialog.getByRole("note")).toHaveTextContent(
      "TensorX is already here without a key",
    );
    await userEvent.click(dialog.getByRole("button", { name: "Open TensorX" }));
    expect(
      await screen.findByRole("dialog", { name: "TensorX" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", { name: "Add a connection" }),
    ).not.toBeInTheDocument();
    expect(
      sent(fetch, "POST", "/api/admin/providers/connections"),
    ).toHaveLength(0);
  });

  it("adds a second ollama connection", async () => {
    const state = { current: view() };
    const fetch = api(state, {
      "POST /api/admin/providers/connections": () => {
        const added = connection("c4", "ollama", "Ollama, GPU box", {
          endpoint: "http://gpu:11434",
        });
        state.current = view({ connections: [...view().connections, added] });
        return json(201, added);
      },
    });
    renderApp("/settings/admin/providers");
    await userEvent.click(
      await screen.findByRole("button", { name: "Add connection…" }),
    );
    const dialog = within(
      screen.getByRole("dialog", { name: "Add a connection" }),
    );
    await userEvent.selectOptions(dialog.getByLabelText("Type"), "ollama");
    await userEvent.clear(dialog.getByLabelText("Label"));
    await userEvent.type(dialog.getByLabelText("Label"), "Ollama, GPU box");
    await userEvent.type(dialog.getByLabelText("Address"), "http://gpu:11434");
    await userEvent.click(dialog.getByRole("button", { name: "Add" }));
    // Its own dialog opens, for the key and what it serves.
    expect(
      await screen.findByRole("dialog", { name: "Ollama, GPU box" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", { name: "Add a connection" }),
    ).not.toBeInTheDocument();
    expect(
      await sent(fetch, "POST", "/api/admin/providers/connections")[0].json(),
    ).toEqual({
      type: "ollama",
      label: "Ollama, GPU box",
      endpoint: "http://gpu:11434",
    });
  });

  it("saves the AI actions settings whole, budgets in tokens", async () => {
    const state = { current: view() };
    state.current.connections[1] = connection("c2", "tensorx", "TensorX", {
      keyLast4: "3f9a",
      rows: { embeddings: row(), llm: row({ serves: "all" }) },
    });
    const fetch = api(state, {
      "PUT /api/admin/providers/capabilities/llm": () => noContent(),
    });
    renderApp("/settings/admin/providers");
    await showTab("AI actions");
    const llm = within(
      await screen.findByRole("group", { name: "AI actions" }),
    );
    expect(
      llm.getByText("Used this month by everyone: 12,400 tokens"),
    ).toBeInTheDocument();
    await userEvent.selectOptions(
      llm.getByLabelText("Default connection"),
      "c2",
    );
    await userEvent.selectOptions(
      llm.getByLabelText("Server keys reach up to"),
      "medium",
    );
    await userEvent.type(
      llm.getByLabelText("Per person, a month (tokens)"),
      "50000",
    );
    await userEvent.click(llm.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(
        sent(fetch, "PUT", "/api/admin/providers/capabilities/llm"),
      ).toHaveLength(1),
    );
    expect(
      await sent(
        fetch,
        "PUT",
        "/api/admin/providers/capabilities/llm",
      )[0].json(),
    ).toEqual({
      defaultConnection: "c2",
      personBudget: 50000,
      poolBudget: null,
      maxGroup: "medium",
    });
  });

  it("asks before removing a connection", async () => {
    const state = { current: view() };
    const fetch = api(state, {
      "DELETE /api/admin/providers/connections/c3": () => noContent(),
    });
    renderApp("/settings/admin/providers");
    const ollama = await connectionGroup("Ollama");
    await userEvent.click(
      ollama.getByRole("button", { name: "Remove connection…" }),
    );
    const dialog = within(
      screen.getByRole("alertdialog", { name: "Remove Ollama?" }),
    );
    expect(
      sent(fetch, "DELETE", "/api/admin/providers/connections/c3"),
    ).toHaveLength(0);
    await userEvent.click(dialog.getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(
        sent(fetch, "DELETE", "/api/admin/providers/connections/c3"),
      ).toHaveLength(1),
    );
  });
  it("shows Saved once the changed settings come back", async () => {
    const state = { current: view() };
    state.current.connections[1] = connection("c2", "tensorx", "TensorX", {
      keyLast4: "3f9a",
      rows: { embeddings: row(), llm: row({ serves: "all" }) },
    });
    api(state, {
      "PUT /api/admin/providers/capabilities/llm": async (r) => {
        const body = await r.json();
        state.current = {
          ...state.current,
          capabilities: {
            ...state.current.capabilities,
            llm: { ...state.current.capabilities.llm, ...body },
          },
        };
        return noContent();
      },
    });
    renderApp("/settings/admin/providers");
    await showTab("AI actions");
    const llm = within(
      await screen.findByRole("group", { name: "AI actions" }),
    );
    await userEvent.type(
      llm.getByLabelText("Per person, a month (tokens)"),
      "50000",
    );
    await userEvent.click(llm.getByRole("button", { name: "Save" }));
    expect(await llm.findByText("Saved")).toBeInTheDocument();
    expect(llm.getByLabelText("Per person, a month (tokens)")).toHaveValue(
      50000,
    );
  });

  it("moves a connection down the list", async () => {
    const fetch = api(
      { current: view() },
      { "PATCH /api/admin/providers/connections/c1": () => noContent() },
    );
    renderApp("/settings/admin/providers");
    expect(
      await screen.findByRole("button", { name: "Move Anthropic up" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Move Ollama down" }),
    ).toBeDisabled();
    await userEvent.click(
      screen.getByRole("button", { name: "Move Anthropic down" }),
    );
    await waitFor(() =>
      expect(
        sent(fetch, "PATCH", "/api/admin/providers/connections/c1"),
      ).toHaveLength(1),
    );
    expect(
      await sent(
        fetch,
        "PATCH",
        "/api/admin/providers/connections/c1",
      )[0].json(),
    ).toEqual({ order: 1 });
  });

  it("renames a connection in place", async () => {
    const state = { current: view() };
    const fetch = api(state, {
      "PATCH /api/admin/providers/connections/c3": () => {
        state.current = view({
          connections: [
            view().connections[0],
            view().connections[1],
            connection("c3", "ollama", "Ollama, GPU box", {
              endpoint: "http://ollama:11434",
            }),
          ],
        });
        return noContent();
      },
    });
    renderApp("/settings/admin/providers");
    const ollama = await connectionGroup("Ollama");
    await userEvent.click(ollama.getByRole("button", { name: "Rename" }));
    const field = ollama.getByRole("textbox", { name: "Label of Ollama" });
    await userEvent.clear(field);
    await userEvent.type(field, "Ollama, GPU box{Enter}");
    expect(
      await screen.findByRole("dialog", { name: "Ollama, GPU box" }),
    ).toBeInTheDocument();
    expect(
      await sent(
        fetch,
        "PATCH",
        "/api/admin/providers/connections/c3",
      )[0].json(),
    ).toEqual({ label: "Ollama, GPU box" });
    expect(
      screen.queryByRole("textbox", { name: /^Label of/ }),
    ).not.toBeInTheDocument();
  });

  it("shows a key the sealing key no longer opens, and its connection serving nobody", async () => {
    const tensorx = connection("c2", "tensorx", "TensorX", {
      keyLast4: "3f9a",
      keyUnopenable: true,
    });
    api({
      current: view({
        keysUnopenable: true,
        connections: [connection("c1", "anthropic", "Anthropic"), tensorx],
      }),
    });
    renderApp("/settings/admin/providers");
    expect(
      await screen.findByText(
        "Some keys can't be opened with this sealing key any more, or your server's address can't be confirmed. Enter them again (your server without a token: choose again whom it serves); until then, what they serve stops.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Key can't be opened")).toBeInTheDocument();
    const card = await connectionGroup("TensorX");
    expect(card.getByText("Key ending in 3f9a")).toBeInTheDocument();
    expect(
      card.getByText("Can't be opened any more: enter it again."),
    ).toBeInTheDocument();
    expect(card.getByLabelText("Key of TensorX")).toBeInTheDocument();
    // Both rows, semantic search's and AI actions'.
    for (const option of card.getAllByRole("radio", { name: "Everyone" }))
      expect(option).toBeDisabled();
    expect(card.getAllByText("Needs a key first.")).toHaveLength(2);
  });

  it("lets a row that still serves after its key went be switched off, and nothing else", async () => {
    const keyless = connection("c2", "tensorx", "TensorX", {
      rows: { embeddings: row(), llm: row({ serves: "all" }) },
    });
    const state = {
      current: view({
        connections: [connection("c1", "anthropic", "Anthropic"), keyless],
      }),
    };
    const fetch = api(state, {
      "PATCH /api/admin/providers/connections/c2": () => noContent(),
    });
    renderApp("/settings/admin/providers");
    const card = await connectionGroup("TensorX");
    const options = within(
      card.getByRole("radiogroup", { name: "Server key serves AI actions" }),
    );
    expect(options.getByRole("radio", { name: "Everyone" })).toBeChecked();
    expect(options.getByRole("radio", { name: "Off" })).toBeEnabled();
    expect(options.getByRole("radio", { name: "Everyone" })).toBeDisabled();
    expect(options.getByRole("radio", { name: "Picked" })).toBeDisabled();
    await userEvent.click(options.getByRole("radio", { name: "Off" }));
    await waitFor(() =>
      expect(
        sent(fetch, "PATCH", "/api/admin/providers/connections/c2"),
      ).toHaveLength(1),
    );
    expect(
      await sent(
        fetch,
        "PATCH",
        "/api/admin/providers/connections/c2",
      )[0].json(),
    ).toEqual({ rows: { llm: { serves: "off" } } });
  });

  it("labels the key field and the own-keys checkbox visibly", async () => {
    api({ current: view() });
    renderApp("/settings/admin/providers");
    const tensorx = await connectionGroup("TensorX");
    expect(tensorx.getByLabelText("Key of TensorX")).toBe(
      tensorx
        .getByText("Key of TensorX")
        .closest("form")!
        .querySelector("input"),
    );
    expect(tensorx.getByLabelText("Key of TensorX")).toBeVisible();
    expect(tensorx.getByText("Key of TensorX").tagName).toBe("LABEL");
    for (const own of tensorx.getAllByLabelText(
      /^People may use their own keys for/,
    ))
      expect(own).toHaveAttribute("type", "checkbox");
  });

  it("shows the semantic search block with warning thresholds", async () => {
    const state = { current: view() };
    state.current.connections[1] = connection("c2", "tensorx", "TensorX", {
      keyLast4: "3f9a",
      rows: { embeddings: row({ serves: "all" }), llm: row() },
    });
    state.current.capabilities.embeddings = { ...none, poolUsed: 1830000 };
    const fetch = api(state, {
      "PUT /api/admin/providers/capabilities/embeddings": () => noContent(),
    });
    renderApp("/settings/admin/providers");
    await showTab("Semantic search");
    const block = within(
      await screen.findByRole("group", { name: "Semantic search" }),
    );
    expect(block.queryByText(/is already handled via/)).not.toBeInTheDocument();
    expect(block.queryByText(/the default from \.env/)).not.toBeInTheDocument();
    expect(
      block.getByText("Used this month by everyone: 1,830,000 tokens"),
    ).toBeInTheDocument();
    expect(
      block.getByText(
        "Semantic search is never stopped: past a threshold, Admin › Server shows a warning.",
      ),
    ).toBeInTheDocument();
    expect(
      block.queryByLabelText("Per person, a month (tokens)"),
    ).not.toBeInTheDocument();
    expect(
      block.queryByLabelText("Server keys reach up to"),
    ).not.toBeInTheDocument();
    await userEvent.selectOptions(
      block.getByLabelText("Default connection"),
      "c2",
    );
    await userEvent.type(
      block.getByLabelText("Warn above, per person a month (tokens)"),
      "500000",
    );
    await userEvent.type(
      block.getByLabelText("Warn above, everyone together a month (tokens)"),
      "5000000",
    );
    await userEvent.click(block.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(
        sent(fetch, "PUT", "/api/admin/providers/capabilities/embeddings"),
      ).toHaveLength(1),
    );
    expect(
      await sent(
        fetch,
        "PUT",
        "/api/admin/providers/capabilities/embeddings",
      )[0].json(),
    ).toEqual({
      defaultConnection: "c2",
      personBudget: 500000,
      poolBudget: 5000000,
      maxGroup: null,
      tokensPerMinute: null,
      pauseOverBudget: false,
    });
  });

  it("shows the default .env had, which saving the thresholds alone keeps", async () => {
    const state = { current: view() };
    state.current.connections[1] = connection("c2", "tensorx", "TensorX", {
      keyLast4: "3f9a",
      rows: { embeddings: row({ serves: "all" }), llm: row() },
    });
    state.current.capabilities.embeddings = {
      ...none,
      legacyDefault: "tensorx",
    };
    const fetch = api(state, {
      "PUT /api/admin/providers/capabilities/embeddings": () => noContent(),
    });
    renderApp("/settings/admin/providers");
    await showTab("Semantic search");
    const block = within(
      await screen.findByRole("group", { name: "Semantic search" }),
    );
    expect(
      block.getByText(
        "Vaults whose owners never chose run on TensorX, the default from .env, until you choose a default connection.",
      ),
    ).toBeInTheDocument();
    expect(block.getByLabelText("Default connection")).toHaveValue("");
    await userEvent.type(
      block.getByLabelText("Warn above, per person a month (tokens)"),
      "500000",
    );
    await userEvent.click(block.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(
        sent(fetch, "PUT", "/api/admin/providers/capabilities/embeddings"),
      ).toHaveLength(1),
    );
    expect(
      await sent(
        fetch,
        "PUT",
        "/api/admin/providers/capabilities/embeddings",
      )[0].json(),
    ).toEqual({
      defaultConnection: null,
      personBudget: 500000,
      poolBudget: null,
      maxGroup: null,
      tokensPerMinute: null,
      pauseOverBudget: false,
    });
  });

  it("words the budgets as budgets once they pause indexing, and saves the limit per minute", async () => {
    const state = { current: view() };
    state.current.capabilities.embeddings = { ...none, personBudget: 500000 };
    const fetch = api(state, {
      "PUT /api/admin/providers/capabilities/embeddings": () => noContent(),
    });
    renderApp("/settings/admin/providers");
    await showTab("Semantic search");
    const block = within(
      await screen.findByRole("group", { name: "Semantic search" }),
    );
    const past = block.getByLabelText("Past the budget");
    expect(past).toHaveValue("warn");
    await userEvent.selectOptions(past, "Pause indexing");
    expect(block.getByLabelText("Per person, a month (tokens)")).toHaveValue(
      500000,
    );
    expect(
      block.getByLabelText("Everyone together, a month (tokens)"),
    ).toBeInTheDocument();
    expect(block.queryByLabelText(/^Warn above/)).not.toBeInTheDocument();
    expect(
      block.getByText(/^Past a budget, new and changed notes aren't embedded/),
    ).toBeInTheDocument();

    const rate = block.getByLabelText("Tokens per person and minute, at most");
    expect(rate).toHaveValue(null);
    await userEvent.type(rate, "0");
    expect(block.getByRole("alert")).toHaveTextContent(
      "Enter a whole number, 1 or more, or nothing for no limit.",
    );
    expect(block.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.clear(rate);
    await userEvent.type(rate, "20000");
    await userEvent.click(block.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(
        sent(fetch, "PUT", "/api/admin/providers/capabilities/embeddings"),
      ).toHaveLength(1),
    );
    expect(
      await sent(
        fetch,
        "PUT",
        "/api/admin/providers/capabilities/embeddings",
      )[0].json(),
    ).toEqual({
      defaultConnection: null,
      personBudget: 500000,
      poolBudget: null,
      maxGroup: null,
      tokensPerMinute: 20000,
      pauseOverBudget: true,
    });
  });

  it("offers neither a limit per minute nor a pause for AI actions", async () => {
    api({ current: view() });
    renderApp("/settings/admin/providers");
    await showTab("AI actions");
    const block = within(
      await screen.findByRole("group", { name: "AI actions" }),
    );
    expect(block.queryByLabelText("Past the budget")).not.toBeInTheDocument();
    expect(
      block.queryByLabelText("Tokens per person and minute, at most"),
    ).not.toBeInTheDocument();
  });

  it("offers own keys for semantic search on tensorx only", async () => {
    const state = {
      current: view({
        types: [...types, mistral] as ProvidersAdmin["types"],
        connections: [
          ...view().connections,
          connection("c4", "mistral", "Mistral"),
        ],
      }),
    };
    const fetch = api(state, {
      "PATCH /api/admin/providers/connections/c2": () => noContent(),
    });
    renderApp("/settings/admin/providers");
    const tensorx = await connectionGroup("TensorX");
    expect(
      tensorx.getAllByRole("checkbox", {
        name: /^People may use their own keys for/,
      }),
    ).toHaveLength(2);
    await userEvent.click(
      tensorx.getByRole("checkbox", {
        name: "People may use their own keys for Semantic search",
      }),
    );
    await waitFor(() =>
      expect(
        sent(fetch, "PATCH", "/api/admin/providers/connections/c2"),
      ).toHaveLength(1),
    );
    expect(
      await sent(
        fetch,
        "PATCH",
        "/api/admin/providers/connections/c2",
      )[0].json(),
    ).toEqual({ rows: { embeddings: { own: true } } });
    const mistralCard = await connectionGroup("Mistral");
    expect(
      mistralCard.getAllByRole("checkbox", {
        name: /^People may use their own keys for/,
      }),
    ).toHaveLength(1);
    expect(
      mistralCard.getByText(
        "People can bring their own key for semantic search only to TensorX.",
      ),
    ).toBeInTheDocument();
  });

  it("saves an ollama connections model and keep-alive", async () => {
    const state = { current: view() };
    const fetch = api(state, {
      "PATCH /api/admin/providers/connections/c3": async (r) => {
        const body = await r.clone().json();
        state.current = view({
          connections: [
            view().connections[0],
            view().connections[1],
            connection("c3", "ollama", "Ollama", {
              endpoint: "http://ollama:11434",
              ollama: {
                model: body.ollamaModel,
                keepAliveMinutes: body.keepAliveMinutes,
              },
            }),
          ],
        });
        return noContent();
      },
    });
    renderApp("/settings/admin/providers");
    const ollama = await connectionGroup("Ollama");
    const form = within(
      ollama.getByRole("form", { name: "Semantic search on this server" }),
    );
    expect(form.getByRole("combobox", { name: "Model" })).toHaveValue("4b");
    expect(form.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "qwen3-embedding:0.6b",
      "qwen3-embedding:4b",
      "qwen3-embedding:8b",
    ]);
    expect(
      form.getByRole("spinbutton", { name: "Keep-alive (minutes)" }),
    ).toHaveValue(4);
    expect(
      form.getByRole("spinbutton", { name: "Keep-alive (minutes)" }),
    ).toHaveAccessibleDescription(
      "How long Ollama keeps the model loaded after use; 0 is off.",
    );
    await userEvent.selectOptions(
      form.getByRole("combobox", { name: "Model" }),
      "8b",
    );
    await userEvent.clear(
      form.getByRole("spinbutton", { name: "Keep-alive (minutes)" }),
    );
    await userEvent.type(
      form.getByRole("spinbutton", { name: "Keep-alive (minutes)" }),
      "61",
    );
    expect(await form.findByRole("alert")).toHaveTextContent(
      "Enter a whole number from 0 to 60.",
    );
    expect(form.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.clear(
      form.getByRole("spinbutton", { name: "Keep-alive (minutes)" }),
    );
    await userEvent.type(
      form.getByRole("spinbutton", { name: "Keep-alive (minutes)" }),
      "0",
    );
    await userEvent.click(form.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(
        sent(fetch, "PATCH", "/api/admin/providers/connections/c3"),
      ).toHaveLength(1),
    );
    expect(
      await sent(
        fetch,
        "PATCH",
        "/api/admin/providers/connections/c3",
      )[0].json(),
    ).toEqual({ ollamaModel: "8b", keepAliveMinutes: 0 });
    const saved = within(
      ollama.getByRole("form", { name: "Semantic search on this server" }),
    );
    expect(await saved.findByText("Saved")).toBeInTheDocument();
    expect(saved.getByRole("combobox", { name: "Model" })).toHaveValue("8b");
    // The TensorX connection has no such settings.
    expect(
      (await connectionGroup("TensorX")).queryByRole("form", {
        name: "Semantic search on this server",
      }),
    ).not.toBeInTheDocument();
  });

  it("says why a budget with a decimal can't be saved", async () => {
    api({ current: view() });
    renderApp("/settings/admin/providers");
    await showTab("AI actions");
    const llm = within(
      await screen.findByRole("group", { name: "AI actions" }),
    );
    await userEvent.type(
      llm.getByLabelText("Per person, a month (tokens)"),
      "1.5",
    );
    expect(await llm.findByRole("alert")).toHaveTextContent(
      "Enter a whole number, 0 or more.",
    );
    expect(
      llm.getByLabelText("Per person, a month (tokens)"),
    ).toHaveAccessibleDescription("Enter a whole number, 0 or more.");
    expect(llm.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.clear(llm.getByLabelText("Per person, a month (tokens)"));
    await userEvent.type(
      llm.getByLabelText("Per person, a month (tokens)"),
      "15",
    );
    expect(llm.queryByRole("alert")).not.toBeInTheDocument();
    expect(llm.getByRole("button", { name: "Save" })).toBeEnabled();
  });
});
