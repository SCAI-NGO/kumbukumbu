// SPDX-License-Identifier: AGPL-3.0-or-later
// What GET /api/ai and GET /api/ai/vaults/{vault} answer for a person with Anthropic connected by their own key and
// every level on Auto (more AI providers spec §4): Haiku low, Sonnet medium, Opus high.
import type { AiInfo, AiVault, Resolved } from "../ai/api";

const model = (id: string, name: string, quick: number, balanced: number, thorough: number, efforts = ["low", "medium", "high"]) => ({
  id: `anthropic/${id}`,
  name,
  creator: "anthropic",
  upstream: "anthropic",
  efforts,
  scores: { quick, balanced, thorough },
});

export const aiModels = [
  model("claude-haiku-5-5", "Claude Haiku 5.5", 8, 5, 3),
  model("claude-sonnet-5-5", "Claude Sonnet 5.5", 6, 8, 6),
  model("claude-opus-5-5", "Claude Opus 5.5", 3, 6, 9, ["medium", "high"]),
];

export const resolvedTo = (id: string, name: string, effort: string | null, pinned = false): Resolved => ({
  model: `anthropic/${id}`,
  name,
  upstream: "anthropic",
  upstreamName: "Anthropic",
  effort,
  pinned,
  reason: null,
});

export const noModel = (reason = "No allowed model for this level in this vault."): Resolved => ({
  model: null,
  name: null,
  upstream: null,
  upstreamName: null,
  effort: null,
  pinned: false,
  reason,
});

export const autoResolved = {
  quick: resolvedTo("claude-haiku-5-5", "Claude Haiku 5.5", "low"),
  balanced: resolvedTo("claude-sonnet-5-5", "Claude Sonnet 5.5", "medium"),
  thorough: resolvedTo("claude-opus-5-5", "Claude Opus 5.5", "high"),
};

export const anthropic = { id: "anthropic", name: "Anthropic", keyUrl: "https://platform.claude.com/settings/keys", shared: false, ownKey: true };

export const aiInfo: AiInfo = {
  upstreams: [anthropic],
  connected: [{ id: "anthropic", on: true, last4: "x7Qa", problem: null }],
  models: aiModels,
  pins: {},
  resolved: autoResolved,
  adultMode: true,
  remembered: {},
  targets: [],
  glossary: [],
};

export const aiVault: AiVault = { adult: false, canMarkAdult: true, overrides: {}, resolved: autoResolved, policy: null, providers: [{ id: "anthropic", name: "Anthropic" }, { id: "mistral", name: "Mistral" }, { id: "ollama", name: "Ollama" }], makers: [{ id: "anthropic", name: "Anthropic" }, { id: "z-ai", name: "Z.ai" }] };
