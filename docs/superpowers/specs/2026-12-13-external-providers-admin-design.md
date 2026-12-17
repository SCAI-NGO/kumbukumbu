# External providers in the admin page (AI actions, block 2, part 2)

An admin sets up, in **Admin › External providers**, which outside services the instance uses and who pays for them:
for **search by meaning** (embeddings), **reading aloud**, **dictation** and **AI actions** (LLM). Each service is a
**connection** that may deliver one or more of these **capabilities**; per connection and capability the admin decides
whether the server's key serves people and whether people may add a key of their own. Per capability the admin sets a
monthly **budget** in that capability's own unit, for the server's keys only. Keys entered there are sealed under a
**sealing key** the database never holds, and server keys can be entered only once one is configured; without one the
page still decides which providers people may use with their own keys, and an installation that leaves the page alone
works exactly as before, from its `.env`.

Designed by the maintainer with Claude on 2026-12-13 in a design round with a click prototype
(<https://claude.ai/artifact/4DoHn2ns14pkTcYczZKvW5>), with an eye on 2.0.0, where Kumbu² serves several organisations
from one instance. It builds on [More AI providers](2026-12-12-more-ai-providers-design.md), whose §2.1 (the set of
upstreams) and §2.4 (upstream modes) it replaces, and supersedes ADR 0187.

## 1. Why, and the rules

The maintainer's framing: there are two axes, **who owns the key** and **what the key may do**. Until now the answer was
spread over environment variables, one family per capability (`KUMBU_EMBEDDINGS_*`, `KUMBU_OLLAMA_*`, `KUMBU_VOICE_*`,
`Kumbu:AiActions:Upstreams:*`), and one provider that covers several capabilities (TensorX: embeddings and LLM) forced
rules such as "an embeddings key is never an AI key" (ADR 0187).

- **Existing installations keep working 1:1.** Nothing an installation has in its `.env` today changes behaviour. *Why:*
  the maintainer's first condition; a good admin moves to the page, nobody has to.
- **Cost and consent are named per capability, never inferred.** A server key serves only what is ticked for it.
- **Kumbu² never shows money.** Budgets are tokens, characters and minutes. *Why:* liability; prices change, and a
  figure in euros that turned out wrong would be "you let us run up costs". It also spares us maintaining prices.
- **Limits apply to the server's keys only.** What a person does with their own key is their business.
- **Ready for organisations (2.0.0)**: every record carries a scope; 1.1.0 knows one, the instance (§11).

## 2. The model: capabilities, connections, the matrix

### 2.1 Capabilities

| Capability | Unit | Today configured by |
|---|---|---|
| Search by meaning (`embeddings`) | tokens | `Kumbu:Embeddings:*`, `KUMBU_OLLAMA_*` |
| Read aloud (`read`) | characters | `KUMBU_VOICE_*` |
| Dictation (`dictate`) | minutes | `KUMBU_VOICE_*` |
| AI actions (`llm`) | tokens | `Kumbu:AiActions:*` (unreleased) |

Voice is two capabilities. *Why:* some providers transcribe well and don't speak (or the reverse), and an admin may want
to offer only one; in 1.1.0 ElevenLabs is the only provider for both.

### 2.2 Connections

A **connection** is one configured service: a **provider type** (fixed in code, with its base URL and the capabilities it
can deliver), a label, and optionally a key, or for an endpoint type an address. A connection without a key only lets
people bring their own. The admin may add several of the same type: two
Ollama servers, one for embeddings and one for LLM, or two TensorX accounts with separate budgets at TensorX.

Provider types in 1.1.0:

| Type | Can deliver | Auth |
|---|---|---|
| TensorX | embeddings, llm | key |
| ElevenLabs | read, dictate | key |
| Ollama (the admin's endpoint) | embeddings, llm | address, optional bearer token (only over https or loopback, as today) |
| Ollama Cloud | llm | key |
| Anthropic | llm | key |
| Mistral | embeddings, llm | key |
| OpenRouter | llm | key |

Not in 1.1.0 (the maintainer, 2026-12-13): OpenAI and with it "Sign in with ChatGPT", xAI (Grok), Muse, Gemini. Further
OpenAI-compatible endpoints (vLLM, LM Studio) follow the Ollama endpoint type when wanted. Base URLs of the named types
stay fixed in code; only the admin names an address (ADR 0060's promise holds: no person or agent names a host).

### 2.3 The matrix

Each connection shows one row per capability its type can deliver, with:

- **Server key serves**: off, *for everyone*, or *for people I pick* (§10). Needs a key (or an address) on the connection
  or on the row.
- **People's own keys**: allowed or not. Not offered for an endpoint type, which has no key a person could bring.
- **Key for this capability**: by default the connection's key; the admin may set a key of the row's own. *Why:* keeps
  what ADR 0187 wanted, separate keys and therefore separate budgets and limits at the provider, without a rule in code.

The two ticks are independent, so all four combinations exist: off; own keys only; server key only; both (a person's own
key then wins for them, §2.5).

### 2.4 Capabilities block

Above the connections, one block per capability:

- **Default connection**, among those whose server key serves this capability. For embeddings this is today's
  `KUMBU_EMBEDDINGS_DEFAULT`: what a vault whose owner never chose uses; `internal` (the model in the server) stays a
  choice and stays the default until the admin picks another.
- **Settings of the capability** that today live in `.env`: for reading aloud and dictation the region, zero retention,
  the models and the default voice; for Ollama embeddings the model size and keep-alive (these two belong to the
  connection, shown there).
- **Budget per person a month** and **everyone together a month** (§6); for LLM also **the highest price group the
  server's keys reach** (§7).

### 2.5 Which key a call uses

For a person P, capability C:

1. P's own key for a connection type that allows own keys for C, if P saved one: used, nothing counted.
2. Else a connection whose server key serves C for P: the row's key, else the connection's; counted against P's budget
   and the pool.
3. Else C is not available for P, and the UI and agents say so (§8, §9).

For LLM the person's upstream order (More AI providers §2.2) still decides among several usable connections; it and
people's own keys stay keyed by **provider type** (`AiState` unchanged), and where two connections of one type serve a
person, the capability's default connection wins, else the first in the admin's list; for
embeddings the vault's provider as its owner chose it, and the budget charged is the **owner's** (the owner chose to send
the vault's text out; members searching it don't decide that). For voice, the default connection.

## 3. The sealing key

- Keys entered on the page are stored in MongoDB **sealed under a key derived from the sealing key**, which is never in
  the database, never logged, never returned. `Kumbu:Providers:SealingKey` (`KUMBU_PROVIDERS_SEALING_KEY`, 32 bytes of
  base64) or `Kumbu:Providers:SealingKeyFile` (`KUMBU_PROVIDERS_SEALING_KEY_FILE`, a Docker secret). Both set, or a key
  that isn't 32 bytes, keeps the server from starting, as with the curl key.
- **Never generated** by the server. *Why:* the maintainer: a good instance admin sets it on purpose; an installation that
  doesn't is a legacy installation and stays one.
- **Without it, the page offers people's own keys only.** The admin can add keyless connections and tick or untick
  "people's own keys" per capability; every field for a server key, "server key serves", the budgets, the default
  connections and the price group are absent, with a line saying how to set a sealing key (the variable, a link to the
  README). An endpoint connection (Ollama) serves people without a key of theirs, so it too waits for the sealing key.
  *Why:* the maintainer, 2026-12-13: an organisation will let its people connect their own Claude (each has a budget
  there) well before it moves its embeddings off `.env`; people's own keys are sealed under their own user key and never
  needed the sealing key.
- **An endpoint is added only once there is a sealing key**: its address is bound under it when it is added (§12).
  *Why:* bound later, at the first switch to serve, it would bind whatever address the database holds by then. One
  that no longer holds its binding (its address changed in the database, or the sealing key was replaced) is bound again
  only by the admin: entering its token again, or, without one, switching a capability on, binds the address the page
  shows, after the link-local check, in the same compare-and-set write. *Why:* removing and adding it again would lose
  its rows, its default, model and keep-alive, and its id, which vaults' routes name; the admin's act confirms the
  address she sees.
- **The starting state is today's**: on the first start of this version the page holds one keyless connection per LLM
  provider type, "people's own keys" allowed on each, as every type now carries a curated model (the maintainer,
  2026-12-13, with 1.1.0's curation; before it, only Claude, ADR 0187's default for the one upstream it registered).
  Setting a sealing key later changes nothing by itself either. *Why:* 1:1, also at the moment of upgrading and of
  switching.
- **A lost or changed sealing key**: the server stores a key id derived from it; on a mismatch the page shows each sealed
  key as "can't be opened any more, enter it again", the connections that need one stop serving, and nothing else breaks.
  Rotation is that same path, done on purpose. *Why:* the curl key's preview sites set the precedent.
- Admins see a key's last four characters; people never see the server's keys at all.

## 4. What the environment sets locks the capability

Legacy configuration wins, for the whole capability, and the page says so in place of the controls:
"Search by meaning is already handled via Ollama / TensorX on the instance installation level." (likewise for voice).

| Capability | Locked when any of these is set |
|---|---|
| embeddings | `KUMBU_OLLAMA_URL`; any `Kumbu:Embeddings:Providers:<name>`; `KUMBU_EMBEDDINGS_DEFAULT` other than `internal`; `KUMBU_EMBEDDINGS_BYOK=true` |
| read, dictate | `KUMBU_VOICE=true` |
| llm | nothing: no released configuration exists |

- For a locked capability, Settings › External keeps **today's screens and texts unchanged**; the new view (§8) is only
  for capabilities the page manages. `sh ai providers` reports a locked capability as "by the server". *Why:* the safest
  reading of 1:1 is that nobody's screen changes; the cost is two paths in the UI until the legacy family goes.
- A locked capability behaves exactly as in 1.0.x, with its `.env` allowances (`KUMBU_VOICE_TTS_CHARACTERS`,
  `KUMBU_VOICE_STT_MINUTES`) and Admin › Users' per-person voice allowances. *Why:* 1:1 for existing installations; one
  source per capability, never a merge of two.
- The internal model (`KUMBU_SEARCH_*`) is not an external provider and is never locked or configured here.
- **PR 675's environment modes go**: `Kumbu:AiActions:Upstreams:<id>:Mode`, `…:Key` and `…:KeyFile` were never released;
  the page replaces them. `KUMBU_AI_ACTIONS` (the switch for AI actions as a whole) stays.
- Moving from `.env` to the page: the admin removes the variables and restarts; the page opens for that capability.
  People's own TensorX and ElevenLabs keys saved under the legacy BYOK switches keep working, now as own keys for the
  matching provider type (the build migrates them on first use; the person does nothing). Admin › Users' per-person voice
  allowances carry over as per-person voice budgets, where the page has none yet, whenever voice leaves the lock. The
  server-wide defaults `KUMBU_VOICE_TTS_CHARACTERS` and `KUMBU_VOICE_STT_MINUTES` do not. *Why:* they belong to the
  locked family (one source per capability, ADR 0197), and out of the box nothing is restricted on a server key (§6): no
  server key serves until the admin enters one, in the same block where she sets the page's budgets. A person's explicit
  allowance is her own setting and is kept; a default is the old source's, and isn't. Copying the defaults into the
  page's per-person budget is a candidate for 1.2.0.
- Vaults whose embeddings provider was named in `.env` (`ollama`, a provider name, `tensorx-byok`) move to the connection
  of the same type and model, keeping their vectors (ADR 0205). A vault names the type, and the page picks the
  connection per owner; a `.env` provider set up as a type's preset under another name (`my-tx`) is read as that type,
  its name kept as the vault's alias, so its vectors' model key and its members' earlier OK still match. Every locked
  start records these names, the default and the BYOK switch in the `embeddings-lock` marker, and the first unlocked
  start carries the default (as the block's `legacyDefault`, until the admin chooses a default connection) and lets
  TensorX take own keys. *Why only a chosen connection lets it go:* the block is one form with the budgets, so a save of
  a threshold alone would move every vault that never chose to the internal model and embed it anew, for a choice the
  admin never made; the block shows the carried default's type, so she sees what those vaults run on. A default
  connection of the carried default's type keeps `.env`'s name for them (`my-tx`, from the marker), so choosing what
  they already ran on embeds nothing anew and keeps members' OK. Moving them to the internal model on purpose would need
  a default connection of no type; nobody has asked for it, so it is left out. A vault whose name no connection serves, one with no match included, is **found by words, its vectors kept**,
  and is never moved to `internal`; once a connection of that type and model serves it, it is searched by meaning again
  without a new embedding. So is a vault created or unlocked while the page can't be read, until it can. *Why:* falling
  back to `internal` as a removed provider does would embed every such vault anew on the server, and again once the
  admin has set the connection up, paying twice (in time, and in the owners' tokens for own keys) for a move only the
  admin made; words with the reason are the honest interim. A default of a provider that matches no preset has nothing
  to carry, and its vaults go to `internal`. *Claude's call; the maintainer may overrule.*
- **Voice on without `KUMBU_VOICE`**: once the page offers voice, the Content Security Policy's `connect-src` and the
  privacy statement's voice section follow the page's current state (computed per response, not once at startup). With
  neither `KUMBU_VOICE` nor voice on the page, both stay exactly as today, ElevenLabs' host absent.

## 5. The page

Admin › External providers, a tab beside Users and Server, for admins only. Top to bottom: the capabilities blocks (§2.4),
the connections with their matrix (§2.3) and **Add connection** (a type, then label, key or address), then the price
groups as a reference table (§7). Each block shows this month's use of the pool. Every change is logged in the server
log with the admin's id and the connection, never a key. A key is checked with one small request when saved, as
people's own keys are today.

## 6. Budgets

- **Per capability, across connections**: "15 minutes of dictation a month, wherever it runs". *Why:* the maintainer:
  that is what an organisation means; "20 here, 20 there" is not.
- Two limits per capability: **per person a month** and **everyone together a month**. Empty is no limit.
- **Embeddings default to no limit**, and both their fields, per person and everyone together, are **warning
  thresholds**, not stops: past one, Admin › Server's health list shows a warning naming the person or "everyone". *Why:*
  embeddings rarely cost much, and a stop would leave a vault's new notes unsearchable by meaning with no action on which
  to say why, which is worse than the bill.
- The month is the calendar month in UTC, as voice counts today (`VoiceUsage`).
- Counted only on the server's keys, after the call, from what the provider reports (tokens) or what was sent
  (characters) or granted (dictation minutes, as today). A call that has started finishes; the next one is refused.
  An AI action that ends without the provider's count (stopped, failed, or on an upstream that reports no usage) is
  charged an estimate: a token per four characters sent and streamed, reasoning included, the input tokens the
  provider reported early where it did. Only a call the provider refused before answering costs nothing. *Why:* the
  provider bills a stopped or failed call too, and a budget that only a run reaching its end counts could be
  bypassed by stopping each run just before it.
- At the limit, the action says what happened and what helps: "Your AI budget on this server is used up until 1 January.
  You can add your own key in Settings › External." (or "… for everyone on this server …" for the pool).
- **Out of the box nothing is restricted on server keys:** empty budgets mean no limit. The admin limits with monthly
  token budgets. *Why:* the maintainer (2026-12-13): a restriction nobody asked for would stop a first server key from
  working at all; the admin knows what the key may cost.
- Per-person exceptions in Admin › Users, as voice allowances are today (§10).

## 7. Price groups and the curated models

- Each LLM model in the registry (`models.json`) carries a hand-assigned `priceGroup`: `almost-free`, `cheap`, `low`,
  `medium`, `high`, `frontier`. **No prices are stored.** *Why:* the maintainer: maintaining prices would never end, and
  the groups are static enough.
- The LLM block sets **the highest group the server's keys reach**. Auto picks only from models within it on a server
  key; a pin above it is greyed with the reason. Own keys reach every group.
- A model without a group (one an upstream lists that the registry doesn't know) is never used on a server key.
  Models of the admin's own endpoints are always allowed: the admin runs that hardware. They have no scores, so in 1.1.0
  they are pinned, never picked by Auto; mapping an endpoint's model to a registry entry comes later.
- **Out of the box there is no ceiling:** with none set, a server key reaches every model that has a group. The admin
  lowers it. *Why:* the maintainer (2026-12-13), as for the budgets (§6).
- The page lists which curated models each group holds, so "up to medium" names what it means.
- **The curated set for 1.1.0** (the maintainer, 2026-12-13): narrow, popular and well-known models, covering the range:
  Claude (Haiku, Sonnet, Opus; not Fable), Kimi, GLM (Flash and the full model), DeepSeek (Flash and the full model),
  Mistral 4 Medium and Large, Ergo (one model). Rough grouping by the maintainer: DeepSeek Flash almost free; GLM Flash
  cheap; Haiku, GLM, DeepSeek low; Kimi and its peers medium; Sonnet high; Opus frontier. Exact ids, aliases, scores and
  groups are the maintainer's curation. Later: Nemotron (with its next generation), MiMo. Not Qwen.

## 8. What a person sees

Settings › External shows the four capabilities. Each says one of: handled by the server ("Your server takes care of
this"); provided by the server's key, with this month's use against the person's budget; where they may add their own key;
or that the server offers nothing. For LLM it names the group the server's keys reach and that their own key reaches
every model. A person never sees the server's key, nor any part of it.

## 9. What agents see (UX for agents)

`sh ai providers` gives the same facts per capability, one line each, phrased so the agent knows what to tell its person:

```
embeddings  server: TensorX, no limit
read        server: ElevenLabs, 41,200 of 90,000 characters used this month
dictate     server: ElevenLabs, 22 of 60 minutes used this month
llm         server: TensorX, 12,400 of 50,000 tokens used this month; models up to medium
            Anthropic: they may add their own key in Settings › External
```

An agent can't read a person's own keys (they are sealed under the person's own key), so the line says only that they may add one; the web app shows the keys they have. A refused call's error says the cause and the next step ("budget used up until 1 January; their own Anthropic key still
works: ask them whether to use it"). No key, nor any part of one, ever reaches an agent. Agents cannot change the page.

## 10. Admin › Users

Per person, beside today's storage and voice allowances: per capability whether the server's key serves them (for rows
set to *for people I pick*) and their own budget overriding the default. *Why:* one place for everything about one
person; it is where voice allowances already live.

## 11. Towards 2.0.0

Every connection, capability block and budget carries `scope` (`instance` in 1.1.0). In 2.0.0 an organisation gets the
same page: a third column "organisation key" (the organisation pays), and the chain becomes instance → organisation →
person, where each level can only narrow what the level above leaves open. Nothing of that is built now.

## 12. Security

- Sealed keys: AES-256-GCM under a key derived (HKDF, own label, per connection id as salt) from the sealing key; a
  database dump alone opens none. The running server sees keys as it sees every credential.
- Only fixed base URLs and admin-named addresses are fetched; plain http only for the Ollama endpoint type, with the
  warning and token rules of today's Ollama mode. A key is sealed with its connection's type and address in the
  context, and a keyless endpoint carries a MAC of both under the sealing key: one changed in the database serves
  nobody. *Why:* both are plain fields, and where a key and a vault's text go must not change with the database
  alone. The admin's address may be loopback or a private network (the admin's own hardware), never link-local or a
  cloud metadata service. *Why:* no Ollama runs there, and the key check would make the page a probe of them.
- Budgets are enforced on the server; the browser only shows them.
- A discreet vault's text stays on this server: it may choose only the internal model, marking it discreet moves it
  there, and one that never chose runs on it whatever the default connection; the owner's web session, the only one
  that knows the vault is discreet, stores the internal model as its choice the first time it opens one that names
  anything else. *Why:* the BYOK rule's reason holds for every external provider, the operator's keys included; stored,
  it holds for agents, devices and members too, also after a restart. Not for AI vaults are untouched by any of this; adult mode
  (More AI providers §6) applies on every key.

## 13. What changes elsewhere

- ADR 0187 is superseded by 0196: modes become the two ticks of the matrix, the separate AI key a key per row.
- More AI providers §2.1 (the set of upstreams) and §2.4 (modes) are replaced by §2.2 and §2.3 here; its open allowance
  question is answered by §6.
- `docs/security-architecture.md` gains the sealing key and the `providers` collection; the README gains the page, the
  sealing key, the lock rules and the budgets.

## 14. Approaches considered

- **A, the matrix (chosen):** per connection and capability, "server key serves" and "own keys allowed" independently.
  Covers the case that caused ADR 0187: TensorX's server key for embeddings only, people's own TensorX keys also for LLM.
- **B, ticks per provider and one "key for everyone" per capability:** simpler, but can't express that case.
- **Budgets in money (rejected):** honest about real cost, but needs maintained prices and creates liability.
- **Price groups computed from prices (rejected):** self-correcting, but again needs prices.
- **Generating the sealing key like the curl key (rejected):** legacy installations would silently change behaviour.

## 15. Left to the builder

Wiring the provider types of §2.2 on the generic OpenAI-compatible adapter (block 2's structure has it); their registry
entries, aliases, scores and groups come from the maintainer's curation, and until then the build carries placeholders
marked as such. The collection layout (one `providers` collection with connections, capability blocks and usage per person and month),
how the legacy BYOK keys move, the wording of messages beyond those quoted, and the exact `sh ai providers` columns.

## Decision records

[0195](../../adr/0195-provider-keys-entered-by-an-admin-are-sealed-under-a-key-outside-the-database.md) sealing key ·
[0196](../../adr/0196-connections-deliver-capabilities-and-each-pairing-has-a-server-key-and-an-own-key-switch.md)
connections and the matrix, superseding [0187](../../adr/0187-each-ai-upstream-has-a-mode-of-its-own-apart-from-the-embeddings.md) ·
[0197](../../adr/0197-a-capability-configured-in-the-environment-is-locked-in-the-admin-page.md) environment locks ·
[0198](../../adr/0198-budgets-are-per-capability-in-its-own-unit-for-the-servers-keys-only.md) budgets ·
[0199](../../adr/0199-models-carry-hand-assigned-price-groups-and-server-keys-reach-up-to-one.md) price groups ·
[0205](../../adr/0205-a-vault-names-its-embeddings-provider-by-type-and-the-page-picks-the-connection.md) a vault names
its embeddings provider by type.
