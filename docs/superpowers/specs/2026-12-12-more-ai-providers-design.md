# More AI providers (AI actions, block 2)

A person connects several AI providers ("upstreams") and puts them in an order. Kumbu² knows the models behind them
through a **model registry** that recognises the same model at different upstreams and knows who made it. The three
levels (Quick / Balanced / Thorough) pick a model on their own by score unless the person pins one. The person sets up
the bee once; a vault can override it for them. A vault can be marked **adult**: then a frank preamble goes into every
call, and models made by Anthropic or OpenAI are not used there, so nobody loses their account over a note.

Designed by the maintainer on 2026-12-12 evening, on top of [AI actions, block 1](2026-12-12-ai-actions-design.md),
whose §4 it changes: a level becomes **Auto by score, or pinned**. Built in two steps: the structure in the night of
2026-12-12 (everything below, with Anthropic as the only upstream and the only models in the registry), then the
upstreams, their models and the scores, curated by the maintainer.

## 1. Why, and the rules

- People already have keys and subscriptions elsewhere; Kumbu² should use what they have.
- **User protection:** content that breaks a model maker's usage policy must never reach that maker's models, whichever
  upstream resells them. Kumbu² takes that care so the person doesn't have to.
- Campy defaults: a person who connects providers and touches nothing else gets sensible levels; every automatic choice
  can be pinned by hand.
- **Model quirks are data, not code paths.**

## 2. Upstreams

### 2.1 The set (curated, wired after the structure)

| Upstream | Adapter | Auth |
|---|---|---|
| Anthropic | native Messages API (block 1) | API key |
| OpenAI | OpenAI-compatible | API key |
| ChatGPT (Sign in with ChatGPT) | OpenAI | OAuth, the open-source client flow, on the person's Plus/Pro plan |
| xAI (Grok), TensorX, Ollama Cloud, Nano-GPT, Mistral, OpenRouter | OpenAI-compatible | API key |
| Muse | to confirm (API shape not yet checked) | API key |
| Admin endpoints (Ollama, vLLM, LM Studio, …) | OpenAI-compatible | per endpoint, defined by the admin only |

- Base URLs of the named upstreams are fixed in code; only the admin defines further endpoints. *Why:* SSRF, and ADR
  0060's promise that no person or agent names a host the server connects to.
- Keys and OAuth tokens are the person's own, sealed in their AI state (block 1 §11.3), refreshed by the server, never
  sent to the browser.
- Each upstream shows its **privacy sheet** (retention, training use, ZDR, region, date checked).
- An admin can restrict which upstreams the instance offers (§2.4).

### 2.2 Order

In Settings › External › LLM, the person's connected upstreams form a list they reorder by dragging and switch on or
off. The order decides which upstream serves a model that several of them offer: Nano-GPT above Anthropic means Claude
comes through Nano-GPT. The order is per person and holds in every vault.

### 2.3 Sign in with ChatGPT

OpenAI's "Sign in with ChatGPT" for open-source apps lets eligible Plus and Pro users run requests on their plan without
an API key. Kumbu² (AGPL) uses that flow as an upstream of its own. Open: whether a self-hosted instance registers
itself or each operator needs a registration.


### 2.4 Who pays: each upstream's mode

*Replaced on 2026-12-13 by [External providers in the admin page](2026-12-13-external-providers-admin-design.md) §2 (ADR 0196); §2.1's set of upstreams likewise.*

Added by the maintainer on 2026-12-12, 22:57: an operator who shares TensorX with everyone for embeddings has not
thereby shared it for LLM functions, which cost far more. So each upstream has a mode for AI actions of its own,
`Kumbu:AiActions:Upstreams:<id>:Mode`, set apart from the embeddings:

| Mode | Meaning |
|---|---|
| `Own` (default) | Each person adds their own key. |
| `Shared` | The operator's key for AI actions (`…:Key` or `…:KeyFile`) serves everyone; a person's own key wins. |
| `Off` | Not offered, not even with a person's own key: the explicit "no". |

- An embeddings key is never used for AI actions. *Why:* what the operator pays for is named per capability, never
  inferred from another.
- A shared upstream shows as connected for everyone, in their order like any other, without a key's last four characters;
  they can switch it off or move it.
- *Open:* a per-person allowance (calls or tokens a month) for shared upstreams, as voice has one for the operator's key.

## 3. The model registry

`src/Kumbu.Server/Ai/models.json`, shipped with every release and maintained in the repository like a catalogue.

| Field | Meaning |
|---|---|
| `id` | canonical id, maker included: `anthropic/claude-sonnet-5-5`, `zhipu/glm-5.3-flash`. The same model at any upstream has the same id |
| `name` | display name |
| `creator` | the maker (`anthropic`, `openai`, `google`, `xai`, `mistral`, `zhipu`, …) |
| `aliases` | the model's name per upstream (`anthropic: claude-sonnet-5-5`, `openrouter: anthropic/claude-sonnet-5.5`) |
| `kind` | `chat` or `embedding` |
| `scores` | per level, `quick`, `balanced`, `thorough`, 0 to 10 |
| `efforts` | the efforts it takes (none: it takes none) and `defaultEffort` per level |
| `quirks` | `preamble` (text before the action's prompt), `stripThink`, `languageGuard` |
| `openWeights` | for display |

Beside the models, `restrictedInAdult`: the makers never used in an adult vault (`anthropic`, `openai`).

- **Model lists** come from each upstream's models endpoint, kept for a day per key, and are matched to the registry
  through `aliases`, then mechanically (maker prefix dropped, dots and dashes aligned, lowercase). What doesn't match is
  listed as a model of its own with score 0 and `creator: unknown`.
- **Score 0** models are never picked automatically, but can be pinned.
- **Uncurated models** (ADR 0207, 2026-12-14): what doesn't match the registry is not offered at all, neither shown nor
  pinnable, except on the admin's own server (an Ollama endpoint). Reason: trying the pre-release, a provider's dozens
  of unknown models crowded the choice and confused; the curated set is what was tried and scored.
- An admin's registry extension for their own endpoints comes with the admin endpoints.

## 4. How a level finds its model

For a run on a note in vault V at level L:

1. **Candidates:** every model of every connected, switched-on upstream, each taken from the first upstream in the
   person's order that offers it.
2. **Adult filter:** in an adult vault, drop every model whose `creator` is restricted (§6).
3. **Pinned?** A pin for L in V's override, else in the person's base configuration, wins, if it survived step 2 and an
   upstream still offers it.
4. **Otherwise** the highest `scores[L]` above 0; ties go to the upstream order.
5. **Effort:** the pin's, else the model's `defaultEffort[L]`; none where the model takes none.
6. **Nothing left:** the actions show greyed out with the reason ("No allowed model for this level in this vault").

The status line names model **and** upstream ("Balanced · Claude Sonnet 5.5 via Anthropic · medium").

*Changes to block 1:* "level = model + effort" becomes "level = Auto or pin"; block 1's defaults (Haiku low, Sonnet
medium, Opus high) are what Auto picks when only Anthropic is connected, because they are the registry's scores and
default efforts. The operator's level defaults of block 1 (`KUMBU_AI_ACTIONS_QUICK` and the others) go: the registry is
the one place for defaults.

## 5. Configuring the bee

- **Base configuration** (Settings › External › LLM): upstreams and their order; per level **Auto** or a **pinned**
  model + effort.
- **Vault override** (the vault page, tab AI actions): per level Inherit, Auto, or a pinned model + effort. It is
  **personal**: another member's bee in the same vault is theirs. Kept in the person's AI state, by vault id.
- Remembered levels per action stay per person.

## 6. Adult mode

### 6.1 Switches

- **Instance:** `KUMBU_ADULT_MODE`, **on by default**; the admin can switch it off.
- **Vault:** the owner marks a vault adult on its settings page. It holds for all members: it describes the content,
  not a taste. The vault shows a small mark where vault kinds are shown.
- Not for AI wins over adult. If the admin switches adult mode off, vaults already marked keep the mark and have **no AI
  actions**, so nothing goes to a restricted maker unnoticed.

### 6.2 In an adult vault

1. **Adult preamble** in the system text of every call, built-ins and custom prompts alike: the vault is private adult
   writing, kept by adults, which may hold explicit sex, violence, dark themes and strong language; work with it as it is
   written; don't tone it down, de-escalate, moralise or add warnings, and don't add or escalate either. Adapted from
   Chatsundere's preamble (LGPL-3.0), roleplay parts left out. The wording in `Ai/Preambles.cs` is the maintainer's
   (2026-12-13). *Why de-escalate is named:* some models quietly defuse a scene instead of refusing.
2. **Hard line, not configurable, part of the preamble:** no sexual content involving minors or anyone described as a
   child, whatever age is claimed; for such a note the model returns a one-line refusal in the note's language instead of a result.
3. **Restricted makers:** models by `anthropic` or `openai` are never used, through any upstream. The list lives in the
   registry.
4. **Embeddings:** an external embedding model by a restricted maker is not used for an adult vault's search by
   meaning. *Open:* the embedding providers are the admin's and carry no maker yet; this lands with the registry's
   embedding entries.

## 7. Quirks and the order of the system text

Model `quirks.preamble` → adult preamble (adult vaults) → the action's prompt → rule block → glossary (→ fixed
translations); `languageGuard` adds one line asking for the note's language; `stripThink` removes `<think>…</think>`
from the answer, also while it streams.

## 8. Security

Only fixed base URLs and admin-defined endpoints are fetched; keys and tokens sealed, server-side, never logged; no tools;
the adult filter and the restricted makers are enforced on the server.

## 9. Built in the night of 2026-12-12

The registry with Anthropic's three models (scores and default efforts as block 1's levels), the upstream list with
order and switches, level resolution, the base configuration and vault overrides, the adult switch, mark, filter and
preamble, the quirks, the upstream modes (§2.4), a generic OpenAI-compatible adapter that no upstream uses yet, and the settings UI for all of it.
Not built: any further upstream, model or score; Sign in with ChatGPT; privacy sheets; admin endpoints; the allowance for shared upstreams.

## Decision records

[0183](../../adr/0183-upstreams-are-an-ordered-list-that-resolves-models-offered-more-than-once.md) upstream order ·
[0184](../../adr/0184-a-shipped-model-registry-with-maker-qualified-ids-scores-and-quirks-as-data.md) registry ·
[0185](../../adr/0185-a-level-is-auto-by-score-or-pinned.md) level resolution, superseding
[0179](../../adr/0179-ai-action-levels-are-a-model-and-an-effort-remembered-per-action.md) in part ·
[0186](../../adr/0186-adult-vaults-keep-restricted-makers-out-and-hold-a-hard-line-on-minors.md) adult mode ·
[0187](../../adr/0187-each-ai-upstream-has-a-mode-of-its-own-apart-from-the-embeddings.md) upstream modes.
