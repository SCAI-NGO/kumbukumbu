# External providers, step 1: the page and AI actions — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admin › External providers for AI actions (LLM): the sealing key, connections with the two switches and an
optional key per capability, LLM budgets in tokens, hand-assigned price groups, the person's and the agent's view.
Embeddings and voice stay on `.env` and show as locked or "not on this page yet"; they follow in steps 2 and 3.

**Architecture:** A new `Providers/` folder in the server holds the sealing key, the provider types, the `providers`
store (connections and capability settings, sealed keys) and the usage counter. `AiUpstreams` is rewritten to resolve
keys from that store instead of `Kumbu:AiActions:Upstreams`, and `AiApi.RunAsync` charges the budget. The web app gets an
admin tab and extends Settings › External › LLM; agents get `sh ai providers`.

**Tech Stack:** .NET 11 minimal APIs, MongoDB driver, xUnit with `KumbuAppFactory`; React, TanStack Query, Vitest,
i18next (12 locales).

**Spec:** `docs/superpowers/specs/2026-12-13-external-providers-admin-design.md` (ADRs 0195–0199). Read both.

## Global Constraints

- Existing installations keep working 1:1: nothing in `.env` changes behaviour; embeddings and voice are untouched in
  this plan.
- Without a sealing key the page offers people's own keys only: no server key field, no "server key serves", no budgets,
  no default connection, no price group; endpoint (Ollama) connections serve nobody.
- Starting state: one keyless connection per LLM provider type, own keys allowed, server key off (ADR 0187's `Own`).
- Keys: never logged, never returned; admins see the last four characters, people none of the server's keys.
- Sealing key: `Kumbu:Providers:SealingKey` (`KUMBU_PROVIDERS_SEALING_KEY`, 32 bytes base64) or
  `Kumbu:Providers:SealingKeyFile` (`KUMBU_PROVIDERS_SEALING_KEY_FILE`); both set or a bad key stops the server; never
  generated.
- No money anywhere. LLM budgets in tokens (input + output as the provider reports), per person and everyone together,
  calendar month in UTC (`yyyy-MM`, as `VoiceUsage`), server keys only.
- Price groups `almost-free`, `cheap`, `low`, `medium`, `high`, `frontier`, hand-assigned in `models.json`; a model
  without one never runs on a server key; endpoint models always may.
- Every record carries `scope: "instance"`.
- Fixed `FakeTimeProvider`s in tests that write to MongoDB start in 2037.
- British English everywhere; SPDX header on new source files; every new English i18n key in all 12 locales.
- Commits: imperative, free-form, with the session's Co-Authored-By and Claude-Session lines.

## Review Focus

- A sealing key that changed since keys were stored: the page must show each key as unopenable and the connection must
  stop serving, never throw a 500. Pinned in Task 2.
- A person with their own key and a server key for the same type: their own wins, nothing is counted. Pinned in Task 5.
- A pinned model above the allowed price group on a server key while an own key reaches it: the pin resolves through the
  own key, not greyed. Pinned in Task 4.
- Removing the sealing key from `.env` after server keys were stored: the page falls back to own-keys-only, stored keys
  stay in the database untouched, nothing serves on a server key. Pinned in Task 2.
- The pool reached mid-month while a person's own budget is left: refused with the "everyone" sentence. Pinned in Task 5.

---

### Task 1: The sealing key

**Files:**
- Create: `src/Kumbu.Server/Providers/SealingKey.cs`
- Modify: `src/Kumbu.Server/KumbuOptions.cs` (add `ProvidersOptions Providers`), `src/Kumbu.Server/KumbuOptionsValidator.cs`, `src/Kumbu.Server/Program.cs` (register singleton)
- Test: `tests/Kumbu.Server.Tests/Providers/SealingKeyTests.cs`, `tests/Kumbu.Server.Tests/Startup/KumbuOptionsValidatorTests.cs`

**Interfaces:**
- Produces: `sealed class ProvidersOptions { string? SealingKey; string? SealingKeyFile; byte[]? ReadKey(); }` (parse as `CurlOptions.ParseKey`, 32 bytes base64).
- Produces: `sealed class SealingKey(IOptions<KumbuOptions>)` with `bool Present`, `string? KeyId` (hex of `VaultCrypto.Derive(key, "kumbu/v1/providers-key-id", "instance"u8)`), `byte[] Seal(string connectionId, string slot, string secret)`, `string? Open(string connectionId, string slot, byte[] sealed)` (null on `CryptographicException`). Derivation `VaultCrypto.Derive(key, "kumbu/v1/providers", utf8(connectionId))`, context `providers:{connectionId}:{slot}` (`slot` is `"key"` or the capability id).

- [ ] **Step 1: Write the failing tests**: `Seal_then_open_returns_the_secret`; `Open_under_another_key_returns_null`; `Open_with_another_slot_returns_null`; `Absent_key_is_not_present_and_has_no_id`; validator: `Both_sealing_key_and_file_fail` and `A_sealing_key_of_31_bytes_fails` (message must not contain the key).
- [ ] **Step 2: Run** `dotnet test --solution Kumbu.slnx --filter "FullyQualifiedName~SealingKey|FullyQualifiedName~KumbuOptionsValidator"`; expect failures.
- [ ] **Step 3: Implement** the options, validator messages (`ProvidersKeyBothMessage`, `ProvidersKeyMessage`, as the curl ones at `KumbuOptionsValidator.cs:44-49`) and `SealingKey`; register `AddSingleton<SealingKey>()`. Add `KUMBU_PROVIDERS_SEALING_KEY` and `_FILE` to `compose.yaml`'s environment list beside the curl ones.
- [ ] **Step 4: Run** the same filter; expect PASS.
- [ ] **Step 5: Commit** "Add the sealing key for provider keys".

### Task 2: Provider types and the providers store

**Files:**
- Create: `src/Kumbu.Server/Providers/ProviderTypes.cs`, `src/Kumbu.Server/Providers/ProviderStore.cs`
- Test: `tests/Kumbu.Server.Tests/Providers/ProviderStoreTests.cs`

**Interfaces:**
- Produces: `record ProviderType(string Id, string Name, string KeyUrl, Uri? BaseUrl, IReadOnlyList<string> Capabilities, bool Endpoint)`; `static class ProviderTypes { IReadOnlyList<ProviderType> All; ProviderType? Find(string id); }` with, in this order: `anthropic` (llm), `tensorx` (embeddings, llm; `https://api.tensorx.ai/v1`), `ollama-cloud` (llm), `mistral` (embeddings, llm; `https://api.mistral.ai/v1`), `openrouter` (llm; `https://openrouter.ai/api/v1`), `ollama` (embeddings, llm; endpoint). Check the Ollama Cloud base URL and each `KeyUrl` against the provider's current docs before writing them. Capability ids: `embeddings`, `read`, `dictate`, `llm`.
- Produces: documents in collection `providers`: `ConnectionDocument { Id ("c_" + 12 random base32), Scope="instance", Type, Label, Order, byte[]? Key, string? KeyLast4, string? KeyId, string? Endpoint, Dictionary<string, RowDocument> Rows }`, `RowDocument { Serves ("off"|"all"|"pick"), Own, byte[]? Key, string? KeyLast4, string? KeyId }`; `CapabilityDocument { Id ("cap:" + capability), Scope, DefaultConnection?, long? PersonBudget, long? PoolBudget, string? MaxGroup }`.
- Produces: `sealed class ProviderStore(IMongoDatabase, SealingKey, TimeProvider)` with `Task<ProvidersView> ReadAsync(ct)` (seeds the starting state on first read when the collection holds no connection, with a unique `_id` so two servers seeding at once leave one set), `Task<ConnectionDocument> AddAsync(type, label, endpoint?, ct)`, `Task ChangeAsync(id, Action<ConnectionDocument>, ct)`, `Task RemoveAsync(id, ct)`, `Task SetKeyAsync(id, string? capability, string? key, ct)` (throws `InvalidOperationException` without a sealing key), `Task SetCapabilityAsync(string capability, Action<CapabilityDocument>, ct)`, `string? OpenKey(ConnectionDocument c, string? capability)` (row key, else connection key; null when absent, sealed under another key id, or no sealing key).
- Produces: `record ProvidersView(bool Sealing, IReadOnlyList<ConnectionDocument> Connections, IReadOnlyDictionary<string, CapabilityDocument> Capabilities)`.

- [ ] **Step 1: Write the failing tests**: `First_read_seeds_one_keyless_llm_connection_per_type_with_own_keys` (5 connections: anthropic, tensorx, ollama-cloud, mistral, openrouter; each `Rows["llm"] = {Serves:"off", Own:true}`; no `ollama` endpoint seeded); `Seeding_twice_concurrently_leaves_one_set`; `A_key_is_sealed_with_last4_and_never_stored_in_clear` (read the raw BSON, assert the key's text is absent); `A_row_key_wins_over_the_connection_key`; `SetKey_without_a_sealing_key_throws`; `A_key_sealed_under_another_sealing_key_opens_to_null` (Review Focus 1); `Without_a_sealing_key_stored_keys_stay_but_open_to_null` (Review Focus 4).
- [ ] **Step 2: Run** `--filter FullyQualifiedName~ProviderStore`; expect failures.
- [ ] **Step 3: Implement** the types and the store (indexes created lazily with a `_ready` flag, as `Proposals/Proposals.cs:115-126`).
- [ ] **Step 4: Run**; expect PASS.
- [ ] **Step 5: Commit** "Keep provider connections in the database, keys sealed".

### Task 3: Resolve AI keys from connections; drop the environment modes

**Files:**
- Modify: `src/Kumbu.Server/Ai/AiUpstreams.cs` (rewrite), `src/Kumbu.Server/Ai/AiApi.cs` (callers at :138-142, :255-284, :364-365), `src/Kumbu.Server/Program.cs:139-141`, `src/Kumbu.Server/KumbuOptions.cs:111-139` (remove `Upstreams`, `AiUpstreamOptions`, `AiUpstreamMode`), `src/Kumbu.Server/KumbuOptionsValidator.cs:125-134`
- Modify: `src/Kumbu.Server/Accounts/UserDocuments.cs` (add `List<string>? ProviderPicks` as `providerPicks`, capabilities the admin picked the person for)
- Test: `tests/Kumbu.Server.Tests/Ai/AiUpstreamsTests.cs`, `tests/Kumbu.Server.Tests/Api/AiApiTests.cs`

**Interfaces:**
- Consumes: `ProviderStore`, `ProviderTypes`, `SealingKey` (Tasks 1–2).
- Produces: upstream ids are provider type ids, except an endpoint connection, whose upstream id is `ollama:{connectionId}`. `record UpstreamKey(string Key, bool Server, string? ConnectionId)`. `sealed class AiUpstreams(IEnumerable<ILlmProvider> providers, ProviderStore store, SealingKey sealing, ILogger<AiUpstreams>)` with `Task<IReadOnlyList<ILlmProvider>> OfferedAsync(UserDocument user, ct)` (types with a connection whose llm row allows own keys, plus types and endpoints whose server key serves this person), `Task<UpstreamKey?> KeyForAsync(UserDocument user, AiState state, string upstream, ct)` (spec §2.5: own key if the type allows own keys, else the serving connection: the capability's default connection, else the first by `Order`; `Serves=="pick"` only when `user.ProviderPicks` contains `llm`), `Task<List<AiUpstreamSetting>> OrderAsync(UserDocument user, AiState state, ct)`.
- Produces: `ILlmProvider` registrations for `tensorx`, `ollama-cloud`, `mistral`, `openrouter` as `OpenAiCompatibleProvider` with the base URLs of Task 2; an endpoint connection gets a provider made on the fly from its `Endpoint`.

- [ ] **Step 1: Write the failing tests**: `With_the_starting_state_a_persons_own_anthropic_key_is_used_and_not_server` (1:1 with today); `An_own_key_is_refused_for_a_type_whose_own_keys_were_switched_off`; `A_server_key_serves_everyone_when_the_row_serves_all`; `A_pick_row_serves_only_picked_people`; `An_own_key_wins_over_the_server_key` (Review Focus 2); `Without_a_sealing_key_no_server_key_serves_even_if_stored`. In `AiApiTests`, keep the existing key tests green and replace any test that set `Kumbu:AiActions:Upstreams:*` with one that sets the connection through `ProviderStore`.
- [ ] **Step 2: Run** `--filter "FullyQualifiedName~AiUpstreams|FullyQualifiedName~AiApi"`; expect failures.
- [ ] **Step 3: Implement**; remove the old options and their README rows; the `SetKeyAsync` 404 now reads "This server doesn't let people add their own key for '{provider}'." when the type exists but own keys are off.
- [ ] **Step 4: Run**; expect PASS. Then the whole server suite once: `dotnet test --solution Kumbu.slnx`.
- [ ] **Step 5: Commit** "Resolve AI keys from the admin's connections".

### Task 4: Price groups

**Files:**
- Modify: `src/Kumbu.Server/Ai/ModelRegistry.cs` (optional `string? PriceGroup` on `RegistryModel`), `src/Kumbu.Server/Ai/models.json`, `src/Kumbu.Server/Ai/LevelResolver.cs`
- Test: `tests/Kumbu.Server.Tests/Ai/LevelResolverTests.cs` (create if absent; else extend the existing resolver tests)

**Interfaces:**
- Produces: `Offer` gains `bool Server` (true when the upstream's key for this person is a server key) and `bool Endpoint`. `LevelResolver.Resolve(..., string? maxGroup)` as a new last parameter: on a `Server` offer that isn't `Endpoint`, a model whose `PriceGroup` is null or ranks above `maxGroup` is dropped from the candidates. `static class PriceGroups { IReadOnlyList<string> All; int Rank(string? group); }` in `ModelRegistry.cs`. Reason sentence when a pin is dropped by the group: "Your server's keys don't reach this model; add your own key for it in Settings › External."
- `models.json`: Haiku `low`, Sonnet `high`, Opus `frontier` (the maintainer's grouping); the further curated models come from the maintainer, not this task.

- [ ] **Step 1: Write the failing tests**: `Auto_on_a_server_key_skips_models_above_the_group`; `A_model_without_a_group_never_runs_on_a_server_key`; `Endpoint_models_run_whatever_the_group`; `A_pin_above_the_group_resolves_through_an_own_key_offering_it` (Review Focus 3: offers list the same model twice, server first, own second; the own one is picked); `A_pin_above_the_group_with_only_a_server_key_is_refused_with_the_sentence`.
- [ ] **Step 2: Run** `--filter FullyQualifiedName~LevelResolver`; expect failures.
- [ ] **Step 3: Implement**; candidates keep the first offer per model *that survives the group filter*.
- [ ] **Step 4: Run**; expect PASS.
- [ ] **Step 5: Commit** "Let server keys reach up to a price group".

### Task 5: LLM budgets

**Files:**
- Create: `src/Kumbu.Server/Providers/ProviderUsage.cs`
- Modify: `src/Kumbu.Server/Ai/AiApi.cs` (`RunAsync`, :360-428), `src/Kumbu.Server/Accounts/UserDocuments.cs` (add `Dictionary<string,long>? Budgets` as `budgets`: per capability, −1 for no limit)
- Test: `tests/Kumbu.Server.Tests/Providers/ProviderUsageTests.cs`, `tests/Kumbu.Server.Tests/Api/AiApiTests.cs`

**Interfaces:**
- Produces: collection `providerUsage`, documents `{ _id: "{userId}:{capability}:{yyyy-MM}", amount }` and the pool `{ _id: "*:{capability}:{yyyy-MM}", amount }`. `sealed class ProviderUsage(IMongoDatabase, ProviderStore, TimeProvider)` with `Task CheckAsync(UserDocument user, string capability, ct)` (throws `ProviderBudgetSpentException(bool everyone, DateOnly renews)`), `Task AddAsync(string userId, string capability, long amount, ct)` (person and pool, one upsert each), `Task<UsageView> ViewAsync(UserDocument user, string capability, ct)`; `record UsageView(long Used, long? Allowed, long PoolUsed, long? PoolAllowed)`.
- In `RunAsync`: `CheckAsync` before the call only when `UpstreamKey.Server`; `AddAsync(userId, "llm", In + Out)` in the `finally` when `Server` and `last` is not null. Refusal: 429, code `ai-budget`, sentences: "Your AI budget on this server is used up until {d MMMM}. You can add your own key in Settings › External." / "The AI budget for everyone on this server is used up until {d MMMM}. You can add your own key in Settings › External."

- [ ] **Step 1: Write the failing tests** (clock in 2037): `Usage_adds_to_the_person_and_the_pool`; `A_new_month_starts_at_zero`; `The_persons_override_beats_the_default`; `Minus_one_means_no_limit`; `Check_refuses_at_the_persons_budget`; `Check_refuses_at_the_pool_with_everyone` (Review Focus 5); in `AiApiTests`: `A_run_on_a_server_key_is_charged_its_tokens`, `A_run_on_an_own_key_is_never_charged`, `A_run_past_the_budget_gets_429_ai_budget`.
- [ ] **Step 2: Run** `--filter "FullyQualifiedName~ProviderUsage|FullyQualifiedName~AiApi"`; expect failures.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run**; expect PASS.
- [ ] **Step 5: Commit** "Count AI tokens on the server's keys against budgets".

### Task 6: The admin API

**Files:**
- Create: `src/Kumbu.Server/Providers/ProvidersAdminApi.cs`
- Modify: `src/Kumbu.Server/Program.cs` (map it), `tests/Kumbu.Server.Tests/Api/PasswordWindowTests.cs` (inventory)
- Test: `tests/Kumbu.Server.Tests/Api/ProvidersAdminApiTests.cs`

**Interfaces:**
- Consumes: `ProviderStore`, `ProviderUsage`, `ProviderTypes`, `ModelRegistry`, `AdminRules.RequireAdminAsync`.
- Produces (session only, admin only, group `/api/admin/providers`):
  - `GET ""` → `ProvidersAdminView(bool Sealing, bool KeysUnopenable, IReadOnlyList<ProviderTypeView> Types, IReadOnlyList<ConnectionView> Connections, Dictionary<string, CapabilityView> Capabilities, Dictionary<string, string?> Locked)`; `ConnectionView(Id, Type, Label, string? Endpoint, string? KeyLast4, bool KeyUnopenable, Dictionary<string, RowView> Rows)`; `RowView(string Serves, bool Own, string? KeyLast4, bool KeyUnopenable)`; `CapabilityView(string? DefaultConnection, long? PersonBudget, long? PoolBudget, string? MaxGroup, long PoolUsed, Dictionary<string, List<string>>? Groups)` (`Groups` only for llm: group → model names). `Locked`: `embeddings` → "Ollama" / "TensorX" / the provider names / null, `read` and `dictate` → "ElevenLabs" / null, from the rules of spec §4. Without a sealing key, every server-only field is null and `Serves` is "off".
  - `POST /connections` `{type, label, endpoint?}`; `PATCH /connections/{id}` `{label?, order?, rows?: {cap: {serves?, own?}}}`; `DELETE /connections/{id}`; `PUT /connections/{id}/key` and `PUT /connections/{id}/rows/{cap}/key` `{key}` (password window, key checked with the type's `CheckKeyAsync`, 409 "Set a sealing key first." without one); the matching `DELETE`s; `PUT /capabilities/{cap}` `{defaultConnection?, personBudget?, poolBudget?, maxGroup?}`; `PUT /users/{id}` `{picks: [cap], budgets: {cap: long|null}}` (password window).
  - Validation at the boundary: label 1–60 printable characters; endpoint an absolute `http(s)` URL without credentials, query or path, as `KUMBU_OLLAMA_URL`'s rule; `serves` in `off|all|pick`; `serves != off` refused (400) without a sealing key or without a key for a keyed type; `cap` among the type's capabilities; a locked capability refuses every write with 409 and the locked sentence; budgets 0 to 10^12 or null; `maxGroup` in `PriceGroups.All`.
  - Every change logs `admin {AdminId} changed provider connection {ConnectionId}` at information level, never a key.

- [ ] **Step 1: Write the failing tests**: `A_non_admin_gets_403`; `The_view_never_contains_a_key` (save a key, scan the JSON for it); `Without_a_sealing_key_server_fields_are_absent_and_serving_is_refused`; `With_a_sealing_key_an_admin_saves_a_key_and_sees_last4`; `An_endpoint_with_credentials_is_refused`; `Embeddings_show_locked_when_KUMBU_OLLAMA_URL_is_set` (set `Kumbu:Embeddings:Ollama:Url` on a derived host); `Voice_shows_locked_when_voice_is_on`; `Picking_a_person_lets_a_pick_row_serve_them`. Add the new password-window endpoints to `PasswordWindowTests`.
- [ ] **Step 2: Run** `--filter "FullyQualifiedName~ProvidersAdminApi|FullyQualifiedName~PasswordWindow"`; expect failures.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run**; expect PASS.
- [ ] **Step 5: Commit** "Let the admin configure provider connections".

### Task 7: What a person and an agent see

**Files:**
- Modify: `src/Kumbu.Server/Ai/AiApi.cs` (`AiView` gains `Budget: UsageView?` and `MaxGroup: string?`; `AiUpstreamView.Shared` means "served by a server key"; `Last4` never set for a server key)
- Create: `src/Kumbu.Core/Sh/IAiProviders.cs` (with `NoAiProviders`), `src/Kumbu.Core/Sh/Commands/AiCommand.cs`, `src/Kumbu.Server/Providers/ShellAiProviders.cs`
- Modify: `src/Kumbu.Core/Sh/Shell.cs`, `src/Kumbu.Core/Sh/Manual.cs`, `src/Kumbu.Server/Program.cs` (scoped adapter beside `IWikipedia`)
- Test: `tests/Kumbu.Core.Tests/Sh/AiCommandTests.cs`, `tests/Kumbu.Core.Tests/Sh/HelpTests.cs`, `tests/Kumbu.Server.Tests/Api/AiApiTests.cs`

**Interfaces:**
- Produces: `interface IAiProviders { Task<IReadOnlyList<CapabilityLine>> ListAsync(CancellationToken ct); }`, `record CapabilityLine(string Capability, string? LockedBy, IReadOnlyList<string> ServerNames, long? Used, long? Allowed, string Unit, string? MaxGroup, IReadOnlyList<string> OwnKeyTypes)`.
- `sh ai providers` prints one block per capability in the order `embeddings`, `read`, `dictate`, `llm`, as spec §9: locked → "by the server ({LockedBy}). Nothing to do."; server names with "{Used:N0} of {Allowed:N0} {Unit} used this month" or "no limit"; for llm "; models up to {MaxGroup}"; each own-key type as "{Name}: they may add their own key in Settings › External" (an agent can't read a person's own keys, which are sealed under their user key; the web app shows them); nothing → "not offered on this server; their admin hasn't set one up." Embeddings, read and dictate in this step: locked, or "not offered on this server" when their `.env` family is unset.

- [ ] **Step 1: Write the failing tests**: Core: `Providers_lists_each_capability_with_its_state` against a fake `IAiProviders`; `HelpTests` inventories include `ai`. Server: `The_ai_view_shows_the_budget_on_a_server_key`, `The_ai_view_never_shows_last4_of_a_server_key`.
- [ ] **Step 2: Run** `dotnet test --solution Kumbu.slnx --filter "FullyQualifiedName~AiCommand|FullyQualifiedName~HelpTests|FullyQualifiedName~AiApi"`; expect failures.
- [ ] **Step 3: Implement**; update spec §9's example to the "may add their own key" wording.
- [ ] **Step 4: Run**; expect PASS.
- [ ] **Step 5: Commit** "Tell people and agents what their server provides".

### Task 8: The admin tab

**Files:**
- Create: `web/src/routes/admin/Providers.tsx`, `web/src/routes/admin/Providers.test.tsx`, `web/src/providers/api.ts` (hand-written path types as `web/src/ai/api.ts:170-188`)
- Modify: `web/src/routes/settings/Admin.tsx` (tab `providers`, label key `settings.admin.providers` "External providers"), `web/src/routes/admin/Users.tsx` (per person: picked capabilities and LLM budget, through `PUT /api/admin/providers/users/{id}`), `web/src/i18n/locales/*/admin.ts` and `*/settings.ts`

**Interfaces:**
- Consumes: Task 6's routes and view types.
- The tab follows the prototype (v4) and spec §5: the sealing-key notice when `Sealing` is false; capabilities blocks (llm editable; embeddings, read, dictate show `Locked`'s sentence or "Coming to this page in a later version; set up in `.env` for now."); connections with their rows (switches, "for everyone / for people I pick", key per row), **Add connection**; the price-group table. Uses `Section` from `routes/settings/Section`. Destructive actions (remove connection, remove key) confirm in a dialog as `RemoveDialog` in `LlmSection.tsx:248`.

- [ ] **Step 1: Write the failing tests** with `fakeApi` and `renderApp("/settings/admin/providers")`: `shows_the_sealing_notice_and_no_key_fields_without_a_sealing_key`; `ticks_own_keys_for_a_connection`; `saves_a_key_and_shows_last4`; `shows_embeddings_locked_with_the_sentence`; `adds_a_second_ollama_connection`.
- [ ] **Step 2: Run** `pnpm -C web test --run src/routes/admin/Providers.test.tsx`; expect failures.
- [ ] **Step 3: Implement**; add every key in all 12 locales (English text for now in the others is not allowed: translate).
- [ ] **Step 4: Run** `pnpm -C web test --run` and `pnpm -C web build`; expect PASS.
- [ ] **Step 5: Commit** "Add the External providers admin tab".

### Task 9: Settings › External › LLM

**Files:**
- Modify: `web/src/routes/settings/LlmSection.tsx` (+ test), `web/src/ai/api.ts` (view types), `web/src/i18n/locales/*/ai.ts`

**Interfaces:**
- Consumes: Task 7's `AiView.Budget` and `MaxGroup`.
- Shows, per spec §8: "Provided by your server: {names}" with the budget bar and "{used} of {allowed} tokens used this month" or "no limit"; "On the server's keys: up to {group}. With your own key: every model."; own-key rows only for types that allow them. A 429 `ai-budget` from a run shows its sentence in the result view.

- [ ] **Step 1: Write the failing tests**: `shows_the_server_budget`; `hides_add_key_for_a_type_without_own_keys`; `shows_the_budget_sentence_on_429`.
- [ ] **Step 2: Run** `pnpm -C web test --run src/routes/settings/LlmSection.test.tsx`; expect failures.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** `pnpm -C web test --run` and `pnpm -C web build`; expect PASS.
- [ ] **Step 5: Commit** "Show the server's AI budget in the person's settings".

### Task 10: Documentation

**Files:**
- Modify: `README.md` (a section "External providers" after "AI actions": the page, the sealing key with `openssl rand -base64 32` and a Docker secret example, own keys without a sealing key, the lock rule, LLM budgets, price groups; the configuration list gains the two variables and loses `Kumbu:AiActions:Upstreams:*`), `docs/security-architecture.md` (§5.6 rows `providers` and `providerUsage`, `users.providerPicks` and `users.budgets`; "Outside MongoDB" gains the sealing key; a §6 paragraph "Provider keys" modelled on the curl key's at :803)

- [ ] **Step 1: Write** the sections.
- [ ] **Step 2: Check** every variable named exists in `KumbuOptions.cs` (`rg -n "SealingKey" src/Kumbu.Server/KumbuOptions.cs`).
- [ ] **Step 3: Commit** "Document external providers".
