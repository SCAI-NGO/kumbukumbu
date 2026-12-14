# External providers, step 3: search by meaning — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Search by meaning (`embeddings`, tokens) on Admin › External providers through the TensorX, Mistral and Ollama
connections: which connection's server key embeds whose vaults, people's own TensorX keys, the Ollama connection's model
and keep-alive, token budgets that only warn the admin, the person's and the agent's view. With any embeddings variable
in `.env` the capability is locked and everything behaves exactly as in 1.0.x.

**Architecture:** A vault keeps naming its provider in its sealed meta; on the page that name is a **provider type**
(`tensorx`, `mistral`, `ollama`), or `tensorx-byok` for the owner's own TensorX key, so the names of today's
configurations (`ollama`, `tensorx`, `tensorx-byok`) carry over without rewriting a meta or asking members to consent
again. A new `Search/EmbeddingsAccess.cs` holds a snapshot of the page (`EmbeddingsPage`): per type, which connection's
key serves which owner (spec §2.5: the default connection, else the first in the admin's order). `EmbeddingProviders`
resolves a vault from the environment when locked (today's code, untouched) and from the snapshot otherwise, with drivers
per connection from `Search/PageEmbeddingDrivers.cs`. The index charges the tokens a server key spent to the vault's
owner through step 1's `ProviderUsage`; past a threshold Admin › Server warns, and nothing is ever refused.

**Tech Stack:** .NET 11 minimal APIs, MongoDB driver, xUnit with `KumbuAppFactory` and `MongoFixture`; React, TanStack
Query, Vitest, i18next (12 locales).

**Spec:** `docs/superpowers/specs/2026-12-13-external-providers-admin-design.md` (§2.2–§2.5, §3, §4 incl. the lock table
and the vault migration, §6 incl. the embeddings budgets, §8, §9, §10; ADRs 0195–0199). Steps 1 and 2:
`docs/superpowers/plans/2026-12-13-external-providers-llm.md`, `…-voice.md`.

## Global Constraints

- **1:1 for existing installations is the review criterion.** Locked = `ProvidersAdminApi.Locked(options)[embeddings]`
  is not null (`KUMBU_OLLAMA_URL`, any `Kumbu:Embeddings:Providers:<name>`, `KUMBU_EMBEDDINGS_DEFAULT` other than
  `internal`, `KUMBU_EMBEDDINGS_BYOK=true`). Locked, nothing reads the page for embeddings: `EmbeddingProviders.FromOptions`,
  `VaultCatalog.Provider`'s rules, `EmbeddingsKeyApi`, the privacy statement and the deletion receipt are as today, and
  `ByokApiTests`, `EmbeddingApiTests`, `ByokIndexTests`, `SearchIndexTests`, `OllamaKeepAliveTests`, `ByokSection.test.tsx`
  and `EmbeddingsDialog` tests pass **without a changed assertion** (fixtures may gain fields).
- The page shows, for a locked capability, "Search by meaning is already handled via {by} on the instance installation
  level." (exists: `ProvidersAdminApi.CheckCapability`, `admin.providers.locked`).
- Starting state (unlocked, page untouched) is today's without embeddings variables: the internal model only, no own
  keys. So the `embeddings` rows of TensorX and Mistral start `{serves: "off", own: false}`, and a new connection's
  `embeddings` row starts the same.
- Vault names on the page: `internal`, `tensorx`, `mistral`, `ollama` (the type ids), `tensorx-byok` (own TensorX key,
  `Search.Byok.Provider`). Model keys stay what today's drivers make (`OpenAiCompatibleDriver.ModelKey`): `tensorx:qwen/qwen3-embedding-8b@1024`,
  `ollama:qwen3-embedding:{size}@1024`, `tensorx-byok:…` (ByokDrivers unchanged), `mistral:mistral-embed`; so a vault
  moved from `.env` keeps its vectors where its name and model match.
- Own keys for embeddings are **TensorX only** in this version (the existing `EmbeddingsKeys` store, the vault's sealed
  copy, `ByokDrivers`): `ProviderType.OwnKeys` lists `embeddings` for `tensorx` alone; Mistral's and Ollama's rows refuse `own: true`.
- No connection serves without a sealing key (`ProviderStore.OpenKey` null; an Ollama endpoint waits for it too, spec §3).
- Embeddings budgets (per person, everyone together, tokens, calendar month UTC) are **warning thresholds for the admin
  only**: no call is refused, no person sees a budget, `sh ai providers` says "no limit". Charged to the **vault's owner**
  (pool only for a vault without one) on server keys only, never on own keys. One counter: `providerUsage`.
- Anything that reads or writes MongoDB at start-up runs in the background, never fails the host start, retries; a new
  hosted service that writes at start is removed in `KumbuAppFactory`; `EmbeddingsAccess`'s refresh loop is off there
  (`RunsOnItsOwn = false`). Tests that change the page use their own database (`app.NewDatabase()`, as `VoicePageApiTests`).
- Read the page once per request (`await access.PageAsync(ct)`, then the `…On(page, …)` forms); the locked path never reads it.
- Base URLs stay fixed in code (`ProviderTypes`); only the admin names an Ollama address. Embedding clients follow no
  redirect (`EmbeddingClients` covers every `embeddings:` client name). No note text in any log or exception.
- `ChunkTokenizer.Needed` is unchanged. Every record carries `scope: "instance"`. Fixed `FakeTimeProvider`s in tests that
  write to MongoDB start in 2037.
- Web types for new view fields are written by hand (`web/src/providers/api.ts`, `web/src/api/notes.ts`, `Server.tsx`):
  `schema.d.ts` isn't regenerated.
- British English; SPDX header on new source files; every new English i18n key in all 12 locales, translated (German
  with "du"). Commits: imperative, free-form, with the session's Co-Authored-By and Claude-Session lines.

Build and test commands used below: `dotnet build Kumbu.slnx -v q` (first); server tests
`bash .superpowers/sdd/run-server-tests.sh Server -class "<FQN>"` (Docker and the `mongo` container); web
`pnpm -C web test --run <path>` and `pnpm -C web build`.

## Review Focus

- An admin who removed `KUMBU_OLLAMA_URL` (or a `tensorx` provider) and restarted, before she has added the matching
  connection: vaults that named it, and vaults that never chose while it was the default, are found by words with the
  reason, **nothing is re-embedded** and their vectors stay; once an Ollama connection (same model) serves them, the next
  unlock searches them by meaning again without a new embedding. Pinned in Tasks 3 and 5.
- A test host or a server whose database is away at start: the host starts, the first vault unlock reads the page then,
  and no vault without a choice is put on the internal model because the page wasn't loaded yet. Pinned in Tasks 2 and 5.
- A shared vault on `tensorx` moved from `.env` to the page: the member's earlier OK still holds (same name), her searches
  are charged to the owner, never to her. Pinned in Tasks 5 and 6.
- A `pick` row and an owner not picked: her vault named `tensorx` is not embedded with the server key, and a vault that
  never chose falls to `internal`, not to the default connection. Pinned in Tasks 2 and 5.
- Past a person's or everyone's threshold, embedding goes on: the next note is embedded and charged, and only Admin ›
  Server shows the warning. Pinned in Tasks 6 and 8.

---

### Task 1: Embeddings rows, the Ollama connection's settings, the store's change signal

**Files:**
- Modify: `src/Kumbu.Server/Providers/ProviderTypes.cs`, `src/Kumbu.Server/Providers/ProviderStore.cs`
- Test: `tests/Kumbu.Server.Tests/Providers/ProviderStoreTests.cs`

**Interfaces:**
- Produces: `ProviderType` gains `IReadOnlyList<string> OwnKeys` (the capabilities people may bring a key for): every
  llm type except `ollama` → `[llm]`, plus `embeddings` for `tensorx`; `elevenlabs` → `[read, dictate]`; `ollama` → `[]`.
- Produces: `ConnectionDocument.OllamaModel` (`ollamaModel`, one of `OllamaOptions.Models`, null = `"8b"`) and
  `ConnectionDocument.KeepAliveMinutes` (`keepAliveMinutes`, 0–60, null = 4, 0 = off), both `BsonIgnoreIfNull`, for
  `ollama` connections only.
- Produces: `CapabilityDocument.LegacyDefault` (`legacyDefault`, a type id, `BsonIgnoreIfNull`, `cap:embeddings` only;
  written by Task 3, cleared by the admin's save in Task 7).
- Produces: `ProviderStore.Written` (`event Action?`), raised by `Touch()`; `public void Touched()` raises `Version` and
  `Written` for writes made elsewhere (a person's picks, Task 7).
- `New` makes every row of the type, `embeddings` included; a new `embeddings` row starts `{Serves: "off", Own: false}`
  (*why:* own keys there would hand everyone BYOK on adding a TensorX connection).
- Seeding: a third marker `seeded:embeddings` adds `embeddings: {off, false}` to **every** connection whose type delivers
  embeddings and lacks the row (seeds and connections added by steps 1 and 2 alike), with `UpdateMany` on
  `rows.embeddings: {$exists: false}`; then the marker.

- [ ] **Step 1: Write the failing tests**: extend `First_read_seeds_…` so `c_seed_tensorx` and `c_seed_mistral` carry
  `embeddings` with `Serves == "off"` and `Own == false`; new `A_database_seeded_before_embeddings_gets_closed_rows_once`
  (insert `seeded`, `seeded:elevenlabs` and an added TensorX connection by hand without the row; read twice: both gain it,
  `llm` untouched); `A_new_ollama_connection_has_closed_embeddings_and_an_llm_row`; `Ollama_settings_round_trip`;
  `Touched_raises_the_version_and_the_event`; `Own_keys_per_type` (`tensorx` → `embeddings, llm`; `mistral` → `llm`; `ollama` → none).
- [ ] **Step 2: Run** `dotnet build Kumbu.slnx -v q && bash .superpowers/sdd/run-server-tests.sh Server -class "Kumbu.Server.Tests.Providers.ProviderStoreTests"`; expect failures.
- [ ] **Step 3: Implement** as above.
- [ ] **Step 4: Run** it, then `-class "Kumbu.Server.Tests.Api.ProvidersAdminApiTests"` (a test asserting a connection's
  rows may need the new `embeddings` row in its expectation; nothing else changes); expect PASS.
- [ ] **Step 5: Commit** "Give TensorX, Mistral and Ollama connections a closed search-by-meaning row".

### Task 2: The page's embeddings, read once and kept

**Files:**
- Create: `src/Kumbu.Server/Search/EmbeddingsAccess.cs`
- Modify: `src/Kumbu.Server/Program.cs` (singleton plus hosted service), `tests/Kumbu.Server.Tests/KumbuAppFactory.cs` (`RunsOnItsOwn = false`)
- Test: `tests/Kumbu.Server.Tests/Search/EmbeddingsAccessTests.cs`

**Interfaces:**
- Consumes: `ProviderStore` (`Version`, `Written`, `OpenKey`), `SealingKey`, `ProvidersAdminApi.Locked`.
- Produces: `public sealed record EmbeddingConnection(ConnectionDocument Connection, ProviderType Type, string Serves, string? Key)`
  (`Key` opened; null only for an Ollama endpoint without a token).
- Produces: `public sealed record EmbeddingsPage(IReadOnlyList<EmbeddingConnection> Serving, string? DefaultConnection, string? LegacyDefault, bool OwnKeys, IReadOnlySet<string> Picked, IReadOnlyDictionary<string, string> Aliases)` with
  - `static EmbeddingsPage Empty`;
  - `EmbeddingConnection? For(string type, string? owner)`: among `Serving` of `type` that serve `owner` (`all`, or
    `pick` with `owner` in `Picked`; a vault without an owner only `all`), the `DefaultConnection` one, else the first;
  - `string DefaultFor(string? owner)`: the default connection's type when it serves `owner`; else `LegacyDefault`
    (Task 3) while there is one; else `internal`;
  - `string Name(string stored)`: `Aliases.GetValueOrDefault(stored, stored)`;
  - `bool Offers(string name)`: `internal`; `tensorx-byok` while `OwnKeys`; a type with any serving connection.
  `Serving` holds, in the admin's order, rows `embeddings` with `Serves != "off"` whose key opens (any key for an
  endpoint), none without a sealing key. `OwnKeys`: a `tensorx` row with `Own`. `Picked`: ids of users whose
  `providerPicks` holds `embeddings`. `Aliases`: Task 3's marker, empty until then.
- Produces: `public sealed class EmbeddingsAccess(ProviderStore store, SealingKey sealing, IMongoDatabase db, IOptions<KumbuOptions> options, TimeProvider time, ILogger<EmbeddingsAccess> log) : BackgroundService` with
  - `bool Locked`;
  - `EmbeddingsPage Current` (`Empty` until loaded; always `Empty` locked);
  - `Task<EmbeddingsPage> PageAsync(CancellationToken ct)`: locked → `Empty` without the database; else the kept page
    while `store.Version` is unchanged and it is under 30 seconds old, otherwise read anew (and `Current` replaced);
  - `event Action? Changed`, raised after a read whose page differs from the kept one (compare a fingerprint of ids,
    serves, key last four and key id, endpoint, model, default, legacy default, own keys, picked, aliases; never a key);
  - `bool RunsOnItsOwn` (default true): `ExecuteAsync` reads every 30 seconds and at `store.Written`, logs a failure
    once and keeps going; never throws. Unlocked only.
- `Program.cs`: `AddSingleton<EmbeddingsAccess>()`, `AddHostedService(sp => sp.GetRequiredService<EmbeddingsAccess>())`.

- [ ] **Step 1: Write the failing tests** (`MongoFixture`, a fresh database each, clock in 2037):
  `Each_embeddings_variable_locks_and_the_page_is_never_read` (theory over the four variables; the access built on a
  `MongoClient` to an unreachable address with a 1-second server selection timeout: `PageAsync` returns `Empty` at once
  and nothing throws);
  `The_starting_state_serves_nothing_and_offers_no_own_keys`; `A_row_serves_only_with_a_sealing_key_and_a_key_that_opens`;
  `A_keyless_ollama_endpoint_serves_once_there_is_a_sealing_key`; `The_default_connection_wins_then_the_admins_order`;
  `A_pick_row_serves_only_picked_owners` (Review Focus 4); `A_vault_without_an_owner_is_served_only_by_all_rows`;
  `The_default_for_an_owner_not_served_by_it_is_internal` (Review Focus 4); `A_write_is_seen_at_once_and_another_servers_within_30_seconds`;
  `Changed_is_raised_only_when_the_page_differs`.
- [ ] **Step 2: Run** `dotnet build Kumbu.slnx -v q && bash .superpowers/sdd/run-server-tests.sh Server -class "Kumbu.Server.Tests.Search.EmbeddingsAccessTests"`; expect failures.
- [ ] **Step 3: Implement**; in `KumbuAppFactory` replace the registration as `MembershipSweeper`'s is, with `RunsOnItsOwn = false`.
- [ ] **Step 4: Run** it; expect PASS.
- [ ] **Step 5: Commit** "Keep the page's search-by-meaning settings at hand".

### Task 3: Moving from `.env` to the page

**Files:**
- Create: `src/Kumbu.Server/Search/EmbeddingsCarryOver.cs`
- Modify: `src/Kumbu.Server/Search/EmbeddingsAccess.cs` (calls `MoveAsync` before its first unlocked read), `src/Kumbu.Server/Program.cs`, `tests/Kumbu.Server.Tests/KumbuAppFactory.cs` (remove the hosted service, as `VoiceCarryOver`)
- Test: `tests/Kumbu.Server.Tests/Search/EmbeddingsCarryOverTests.cs`

**Interfaces:**
- Produces: `public sealed class EmbeddingsCarryOver(IMongoDatabase db, ProviderStore store, IOptions<KumbuOptions> options, ILogger<EmbeddingsCarryOver> log) : BackgroundService`
  (`ExecuteAsync` as `VoiceCarryOver`'s: retries every 30 seconds, never fails the start):
  - `Task RecordAsync(CancellationToken ct)`, locked only: upserts `{_id: "embeddings-lock", kind: "marker", locked: true,
    aliases, default, byok}` in `providers`. `aliases`: each name of `Embeddings.Offered` whose settings are a type's
    preset (Task 4's `EmbeddingPresets.Matches`: same host as the type's `BaseUrl`, same model and dimensions; Ollama mode:
    `ollama`), mapped to the type id. `default`: `Embeddings.EffectiveDefault` through `aliases` (`internal` if it maps to
    nothing). `byok`: `Embeddings.ByokOffered`.
  - `Task MoveAsync(CancellationToken ct)`, unlocked only: claims the marker with `FindOneAndUpdate({_id, locked: true}, {$set: {locked: false}})`;
    if claimed: `cap:embeddings.legacyDefault = default` unless `internal` or a default connection is set; with `byok`,
    every `tensorx` connection's `embeddings` row gets `own: true`; both through `ProviderStore`, so `Version` rises.
    Absent marker or `locked: false`: nothing. `aliases` stay in the marker for `EmbeddingsAccess` to read.
  *Why carry the default and BYOK:* the vaults that followed the old default, and those on their owners' keys, would
  otherwise be embedded anew on the internal model and then again once the admin set the page up, spending the owners'
  tokens for a move only the admin made. *Why no connection is created:* keys and the Ollama token live in files `.env`
  named, which are gone after the move, and the page needs the sealing key to hold them.
- `EmbeddingsAccess` reads `aliases` from the marker into `EmbeddingsPage.Aliases` and `cap:embeddings.legacyDefault` into
  `LegacyDefault`, but only while a sealing key is present (without one nothing can serve the legacy default, so those
  vaults run on `internal`).

- [ ] **Step 1: Write the failing tests**: `Locked_records_the_aliases_default_and_byok` (providers `tensorx` with the
  README's settings and `eu-embed` at another host; default `tensorx`: aliases `{tensorx: tensorx}`, default `tensorx`);
  `The_ollama_mode_records_ollama_as_alias_and_default`; `Unlocking_carries_the_default_once_and_opens_tensorx_own_keys_after_byok`;
  `A_default_connection_already_set_is_kept`; `A_second_server_unlocking_at_once_moves_nothing_twice`;
  `Without_a_marker_unlocking_moves_nothing`; `Without_a_sealing_key_the_legacy_default_is_not_used` (Review Focus 1).
- [ ] **Step 2: Run** `-class "Kumbu.Server.Tests.Search.EmbeddingsCarryOverTests"`; expect failures.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** it and `"Kumbu.Server.Tests.Search.EmbeddingsAccessTests"`; expect PASS.
- [ ] **Step 5: Commit** "Carry the default and own keys of search by meaning from .env to the page".

### Task 4: Drivers for the page's connections, and the tokens they report

**Files:**
- Create: `src/Kumbu.Server/Search/PageEmbeddingDrivers.cs`
- Modify: `src/Kumbu.Server/Search/IEmbeddingDriver.cs`, `src/Kumbu.Server/Search/OpenAiCompatibleDriver.cs`, `src/Kumbu.Server/Search/OllamaKeepAlive.cs`, `src/Kumbu.Server/Program.cs`
- Test: `tests/Kumbu.Server.Tests/Search/OpenAiCompatibleDriverTests.cs`, `tests/Kumbu.Server.Tests/Search/PageEmbeddingDriversTests.cs`, `tests/Kumbu.Server.Tests/Search/OllamaKeepAliveTests.cs`

**Interfaces:**
- Produces: `public sealed record Embedded(float[][] Vectors, long Tokens)`; `IEmbeddingDriver` gains
  `Task<Embedded> EmbedCountedAsync(IReadOnlyList<string> texts, bool query, CancellationToken ct)` as a default
  interface method (`new(await EmbedAsync(…), 0)`), so `OnnxEmbedder` and the test fakes need nothing.
- `OpenAiCompatibleDriver` implements it: reads `usage.total_tokens`, else `usage.prompt_tokens`; with neither, estimates
  `ceil(characters / 4)` of what was sent (query prompt included). `EmbedAsync` returns `EmbedCountedAsync(…).Vectors`.
  `OllamaKeepAlive.Driver` forwards it (touching as `EmbedAsync` does).
- Produces: `public static class EmbeddingPresets` with `EmbeddingProviderOptions For(EmbeddingConnection c)` and
  `bool Matches(string type, EmbeddingProviderOptions o)`: `tensorx` = `Byok.Preset` with `Label = c.Connection.Label`;
  `mistral` = `BaseUrl` `https://api.mistral.ai/v1`, `Model "mistral-embed"`, no dimensions, no query prompt, `MaxBatch 16`,
  `Description` per Mistral's own terms (check them; none if unclear); `ollama` = `OllamaOptions { Url = endpoint, Model = c.Connection.OllamaModel ?? "8b" }.ToProvider()`
  with `Label = c.Connection.Label`. Check Mistral's current embeddings docs (model, batch limits, `encoding_format`)
  before writing its preset.
- Produces: `public sealed class PageEmbeddingDrivers(IHttpClientFactory http, ILoggerFactory logs, TimeProvider time)` with
  - `static string Route(EmbeddingConnection c)`: `{type}#{connection id}#{first 16 hex of SHA-256 over key, endpoint, model}`;
  - `IEmbeddingDriver For(EmbeddingConnection c)`: one driver per route, kept; the driver's name is the type id, so its
    `ModelKey` is the one Global Constraints name; client `EmbeddingDrivers.HttpClientName(c.Connection.Id)`; an Ollama
    driver wrapped in `OllamaKeepAlive.Driver`;
  - `Task<KeyCheck> CheckAsync(EmbeddingConnection c, string key, CancellationToken ct)` (`Search.KeyCheck`): one query
    embedding of "Kumbu²" with a throwaway driver, as `ByokDrivers.CheckAsync`;
  - `IReadOnlyList<(OllamaKeepAlive.Driver Driver, TimeSpan Every)> KeptAlive` for the kept Ollama drivers with
    `KeepAliveMinutes` above 0.
- `OllamaKeepAlive`: locked, as today (its test unchanged); unlocked, a loop that every 30 seconds embeds "keep-alive"
  through each of `KeptAlive` whose last request is older than its interval (the last-request time moves into
  `OllamaKeepAlive.Driver`); failures logged as today, never thrown.

- [ ] **Step 1: Write the failing tests**: `OpenAiCompatibleDriverTests`: `The_tokens_come_from_usage_total_tokens`,
  `Prompt_tokens_count_without_a_total`, `Without_usage_the_tokens_are_estimated_from_the_characters`.
  `PageEmbeddingDriversTests`: `The_model_keys_match_todays_drivers` (`tensorx:qwen/qwen3-embedding-8b@1024`,
  `ollama:qwen3-embedding:4b@1024`, `mistral:mistral-embed`); `One_driver_per_route_and_a_new_key_makes_a_new_one`;
  `The_client_follows_no_redirect` (a 302 fails the call); `A_refused_key_checks_refused_and_an_unreachable_host_unreachable`;
  `Presets_match_the_readmes_tensorx_and_not_another_host`. `OllamaKeepAliveTests`: `A_page_ollama_driver_is_kept_alive_when_quiet`.
- [ ] **Step 2: Run** each class with `-class "Kumbu.Server.Tests.Search.<Class>"`; expect failures.
- [ ] **Step 3: Implement**; register `PageEmbeddingDrivers` as a singleton.
- [ ] **Step 4: Run** the three classes and `"Kumbu.Server.Tests.Search.ByokDriversTests"`; expect PASS.
- [ ] **Step 5: Commit** "Embed with the page's connections and count the tokens they report".

### Task 5: Which provider embeds a vault

**Files:**
- Modify: `src/Kumbu.Server/Search/IEmbeddingDriver.cs` (`EmbeddingProviders`), `src/Kumbu.Server/Vaults/VaultCatalog.cs`, `src/Kumbu.Server/Search/SearchIndex.cs`, `src/Kumbu.Server/Program.cs:107-113`
- Test: `tests/Kumbu.Server.Tests/Search/PageEmbeddingsIndexTests.cs` (new; hosts with their own database and a sealing key, embedding HTTP faked per client name as `ByokIndexTests` does)

**Interfaces:**
- Consumes: `EmbeddingsAccess`, `EmbeddingsPage` (Task 2), `PageEmbeddingDrivers` (Task 4).
- `EmbeddingProvider` gains `bool Charged = false` (a page server key: its tokens are counted).
- Produces: `public static EmbeddingProviders FromPage(IEmbeddingDriver internalDriver, EmbeddingsAccess page, PageEmbeddingDrivers drivers, ByokDrivers byok)`;
  `Program.cs` calls it when `page.Locked` is false, `FromOptions` otherwise. Unlocked:
  - `All` is the internal provider alone; `Byok` is `byok`, used only through `Resolve` (gated by `Current.OwnKeys`);
  - `Resolve(vault)`: `internal` → internal; `tensorx-byok` → as today, gated by `Current.OwnKeys` instead of the options;
    a type name → `Current.For(type, vault.Owner)` → `new EmbeddingProvider(PageEmbeddingDrivers.Route(c), c.Connection.Label, preset description, drivers.For(c), Encrypted, Charged: true)`,
    `Encrypted` false only for an `http` Ollama address that isn't loopback; otherwise null (not indexed, found by words
    with today's "isn't configured on this server any more" reason);
  - `bool Known(string name)`: locked → `Get(name) is not null || (name == Byok.Provider && Byok is not null)`; unlocked
    → `Current.Offers(name)`. `SharingApi.ProviderSeenAsync` and `NoteApi.ChosenKeyAsync` (Task 7) use it.
- `VaultCatalog`: `Provider(VaultMeta meta, string? ownerKeyId, string? owner, EmbeddingsPage page)`; the locked branch is
  today's body word for word. Unlocked: `name = page.Name(meta.Embeddings ?? page.DefaultFor(owner))`; `tensorx-byok`
  follows today's rule with `page.OwnKeys` for `ByokOffered`; any other name is kept as it is (Resolve decides).
  `DefaultEmbeddingProvider` becomes `Task<string> DefaultEmbeddingProviderAsync(string? owner, CancellationToken ct)`;
  the open path, `ChangeEmbeddingsAsync` and both creates take `await embeddings.PageAsync(ct)` (one read each), so no vault
  resolves against a page not yet loaded (Review Focus 2). `VaultCatalog` gets `EmbeddingsAccess? embeddings = null` as
  its last constructor parameter (null: the locked rules, so the tests that build a catalog by hand stay as they are).
- `SearchIndex` takes `EmbeddingsAccess? page = null` (last optional parameter): on `page.Changed` it calls `CatchUp` for
  each of `catalog.OpenVaults`, so a connection that starts serving indexes its vaults without an unlock.

- [ ] **Step 1: Write the failing tests**: `Without_any_variable_and_an_untouched_page_vaults_run_on_internal`;
  `A_vault_choosing_tensorx_is_embedded_with_the_connections_key_and_its_model_key`; `Two_tensorx_connections_route_by_the_default_then_the_order`;
  `An_owner_not_picked_keeps_her_choice_unindexed_and_her_unchosen_vault_on_internal` (Review Focus 4);
  `A_vault_named_ollama_in_env_keeps_its_vectors_on_an_ollama_connection_of_the_same_model` (embeddings stored under
  `ollama:qwen3-embedding:8b@1024` first, then unlocked with the connection: no embedding request for notes unchanged;
  Review Focus 1); `Before_the_matching_connection_exists_the_vault_is_found_by_words_and_nothing_is_re_embedded`
  (Review Focus 1); `A_never_chosen_vault_follows_the_carried_default_and_keeps_its_vectors`;
  `A_byok_vault_runs_on_the_owners_key_once_tensorx_allows_own_keys`; `A_connection_that_starts_serving_indexes_open_vaults_without_an_unlock`;
  `The_first_unlock_after_start_reads_the_page_before_choosing_the_default` (Review Focus 2: the access's `Current` still
  `Empty`, the vault never chose, the page's default is TensorX: it resolves to `tensorx`).
- [ ] **Step 2: Run** `-class "Kumbu.Server.Tests.Search.PageEmbeddingsIndexTests"`; expect failures.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** it, then `"Kumbu.Server.Tests.Api.ByokApiTests"`, `"Kumbu.Server.Tests.Api.EmbeddingApiTests"`,
  `"Kumbu.Server.Tests.Search.ByokIndexTests"`, `"Kumbu.Server.Tests.Search.SearchIndexTests"` unchanged; expect PASS.
- [ ] **Step 5: Commit** "Embed vaults with the connections the page sets up".

### Task 6: Counting the tokens of the server's keys

**Files:**
- Modify: `src/Kumbu.Server/Providers/ProviderUsage.cs`, `src/Kumbu.Server/Search/SearchIndex.cs`, `src/Kumbu.Server/Vaults/EncryptedNoteStore.cs`
- Test: `tests/Kumbu.Server.Tests/Providers/ProviderUsageTests.cs`, `tests/Kumbu.Server.Tests/Search/PageEmbeddingsIndexTests.cs`

**Interfaces:**
- Consumes: `EmbeddingProvider.Charged` (Task 5), `Embedded.Tokens` (Task 4).
- `ProviderUsage.AddAsync(string? userId, …)`: null adds to everyone's only.
- Produces: `public sealed record BudgetWarning(string? UserId, long Used, long Threshold)`; `ProviderUsage.WarningsAsync(string capability, ProvidersView page, CancellationToken ct)`:
  everyone's use against `PoolBudget`, and each person's this month (`<id>:<capability>:<yyyy-MM>`) against her own
  budget (−1: none), else `PersonBudget`; only those at or past it, everyone first. Never used to refuse.
- `SearchIndex` takes `ProviderUsage? usage = null`; produces `internal Task ChargeAsync(EmbeddingProvider provider, string? owner, long tokens, CancellationToken ct)`:
  nothing unless `provider.Charged`; a failure is logged (no text, no key) and swallowed, so counting never stops
  embedding. `EmbedAsync` calls `driver.EmbedCountedAsync` and charges `vault.Owner` per batch.
- `EncryptedNoteStore.EmbedQueryAsync` gains `string? chargeTo`: `SearchAsync` passes the owner when every vault of the
  group has the same one, else null (everyone's only: a member's search is never charged to her, and the query is
  embedded once for all the group's vaults); the property search passes its vault's owner.

- [ ] **Step 1: Write the failing tests**: `ProviderUsageTests`: `An_add_without_a_person_counts_for_everyone_only`;
  `Warnings_name_each_person_past_her_threshold_and_everyone`; `A_persons_own_minus_one_means_no_warning`.
  `PageEmbeddingsIndexTests`: `Indexing_on_a_server_key_charges_the_vaults_owner_what_the_provider_reported`;
  `An_own_tensorx_key_is_never_charged`; `A_members_search_of_a_shared_vault_is_charged_to_the_owner` (Review Focus 3);
  `Past_both_thresholds_the_next_note_is_still_embedded_and_charged` (Review Focus 5); `A_failing_count_never_stops_indexing`.
- [ ] **Step 2: Run** `-class "Kumbu.Server.Tests.Providers.ProviderUsageTests"` and `"Kumbu.Server.Tests.Search.PageEmbeddingsIndexTests"`; expect failures.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** both, and `"Kumbu.Server.Tests.Voice.VoiceMeterTests"`, `"Kumbu.Server.Tests.Api.AiApiTests"` (their `AddAsync` calls still compile and count); expect PASS.
- [ ] **Step 5: Commit** "Count what the server's keys spend on search by meaning".

### Task 7: What owners and members are offered

**Files:**
- Modify: `src/Kumbu.Server/Api/NoteApi.cs` (`ListEmbeddingProviders`, `ChosenKeyAsync`, `CreateVaultAsync`), `src/Kumbu.Server/Api/EmbeddingsKeyApi.cs`, `src/Kumbu.Server/Sharing/SharingApi.cs:302`, `src/Kumbu.Server/Api/AccountApi.cs:802` (`ReceiptView`), `src/Kumbu.Server/Legal/LegalTexts.cs`
- Test: `tests/Kumbu.Server.Tests/Api/EmbeddingsPageApiTests.cs` (new)

**Interfaces:**
- Consumes: `EmbeddingsAccess`, `EmbeddingProviders.Known`, `PageEmbeddingDrivers`, `ProviderUsage.ViewAsync`.
- `GET /api/embeddings`, unlocked, from one `PageAsync`: `internal`; per type (`tensorx`, `mistral`, `ollama`) whose
  `For(type, caller)` is a connection: `Name` the type, `Label` the connection's, `Description` the preset's, `Available`
  and `Reason` from its driver, `Default` when it is `DefaultFor(caller)`, `Encrypted` as in Task 5; `tensorx-byok` as
  today when `OwnKeys`. Locked: unchanged.
- `ChosenKeyAsync` and `CreateVaultAsync`: a provider is accepted when `Known` and, for a type, served to the caller;
  `tensorx-byok` needs `OwnKeys` (unlocked) where it needed `Providers.Byok` (locked). `SharingApi.ProviderSeenAsync` uses `Known`.
- `ByokView` gains, appended, `EmbeddingsPageView? Page` (null locked): `public sealed record EmbeddingsPageView(IReadOnlyList<string> Server, bool Own, long Used)`:
  the labels of the connections serving the caller (one per type), whether she may bring a TensorX key, her tokens this
  month (as owner). `Offered` is `OwnKeys` unlocked; `PUT`/`DELETE` follow it.
- `ReceiptView` unlocked: the labels of every connection in `Current.Serving`, and TensorX's as today when `OwnKeys` or
  `HadOwnEmbeddingsKey`.
- `LegalTexts`: `["embeddings"]` unlocked is `page.Serving.Count > 0 || page.OwnKeys` (read per response through
  `PageAsync`, as voice's setup is); locked as today.

- [ ] **Step 1: Write the failing tests**: `The_starting_state_offers_internal_only_and_no_own_key` (also with no
  variables but a sealing key); `A_serving_tensorx_connection_is_listed_by_type_with_its_label_and_marked_default`;
  `A_pick_row_is_listed_only_to_people_picked`; `Choosing_a_type_that_doesnt_serve_the_owner_is_400`;
  `Own_tensorx_keys_follow_the_page_and_a_legacy_key_works_as_one` (saved under the locked switch first, then unlocked);
  `The_key_view_tells_the_server_labels_and_the_tokens_used`; `A_member_oks_the_type_name_of_a_shared_vault`;
  `The_privacy_statement_names_external_embeddings_once_the_page_serves_them`; `The_deletion_receipt_names_the_page_connections`;
  `An_http_ollama_on_another_host_is_listed_unencrypted`.
- [ ] **Step 2: Run** `-class "Kumbu.Server.Tests.Api.EmbeddingsPageApiTests"`; expect failures.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** it, `"Kumbu.Server.Tests.Api.ByokApiTests"`, `"Kumbu.Server.Tests.Api.EmbeddingApiTests"`, `"Kumbu.Server.Tests.Api.LegalApiTests"` unchanged; expect PASS.
- [ ] **Step 5: Commit** "Offer owners the search-by-meaning connections that serve them".

### Task 8: The admin API, Admin › Server's warning, and `sh ai providers`

**Files:**
- Modify: `src/Kumbu.Server/Providers/ProvidersAdminApi.cs`, `src/Kumbu.Server/Providers/ShellAiProviders.cs`, `src/Kumbu.Server/Api/AccountApi.cs` (`AdminServerView`, `ServerAsync`)
- Test: `tests/Kumbu.Server.Tests/Api/ProvidersAdminApiTests.cs`, `tests/Kumbu.Server.Tests/Providers/ShellAiProvidersTests.cs`, `tests/Kumbu.Server.Tests/Api/AdminServerApiTests.cs` (or the class that covers `/api/admin/server` today; find it with `rg -l "admin/server" tests`)

**Interfaces:**
- Consumes: `PageEmbeddingDrivers.CheckAsync` (Task 4), `ProviderUsage.WarningsAsync` (Task 6), `EmbeddingsAccess`.
- `CheckCapability` drops the "later version" line; the lock's 409 stays. `ChangeAsync`: `own: true` where the type's
  `OwnKeys` lacks the capability → 400 "People can bring their own key for search by meaning only to TensorX in this
  version." (endpoint types keep their sentence). `ChangeConnectionRequest` gains `string? OllamaModel = null, int? KeepAliveMinutes = null`:
  `ollama` connections only (400 otherwise), model one of `OllamaOptions.Models`, minutes 0–60; refused with the lock's
  409 while embeddings are locked; logged as the other changes.
- `SetKeyAsync` with `cap == "embeddings"` on `tensorx` or `mistral` checks with `PageEmbeddingDrivers.CheckAsync`
  (`Refused` → 400 "{Type} refused this key.", `Unreachable` → 502); the connection key stays checked as today.
- `SetCapabilityAsync("embeddings")` also clears `LegacyDefault` (the admin has decided). Budgets keep their range;
  `maxGroup` stays llm-only.
- `SetUserAsync` calls `store.Touched()` after a write, so the picked set is read anew.
- `ConnectionView` gains `OllamaSettingsView? Ollama` (`record OllamaSettingsView(string Model, int KeepAliveMinutes)`,
  the effective values) for `ollama` connections; `ProviderTypeView` gains `IReadOnlyList<string> OwnKeys`.
- `AdminServerView` gains, last, `IReadOnlyList<BudgetWarningView>? EmbeddingsWarnings = null` (`record BudgetWarningView(string? Username, string? Display, long Used, long Threshold)`;
  null `Username`: everyone): null when embeddings are locked or neither threshold nor any person's own is set, else the
  warnings (possibly empty).
- `ShellAiProviders` takes `EmbeddingsAccess embeddings`; the embeddings line: locked as now; unlocked with nothing for the
  caller, "the internal model" as now; else `ServerNames` the type names of `For(type, caller)` (TensorX, Mistral, Ollama),
  `Used` her tokens this month, `Allowed` null (so "no limit"), `OwnKeyTypes ["TensorX"]` when `OwnKeys`; unit "tokens".

- [ ] **Step 1: Write the failing tests**: `ProvidersAdminApiTests`: replace the embeddings half of
  `Voice_rows_can_be_changed_once_KUMBU_VOICE_is_unset` (the "later version" assertion) with the 204 and the stored
  budget; new `Embeddings_rows_and_budgets_can_be_changed_once_no_variable_is_set`; `Own_keys_for_search_by_meaning_are_refused_on_mistral`;
  `A_tensorx_embeddings_key_is_checked_with_one_query_embedding`; `Ollama_model_and_keep_alive_are_saved_and_shown`;
  `Saving_the_embeddings_block_drops_the_carried_default`; `Each_embeddings_variable_keeps_every_write_409` (theory over
  the four; beside the existing `Embeddings_show_locked_when_KUMBU_OLLAMA_URL_is_set`). `ShellAiProvidersTests`:
  `Embeddings_on_the_page_show_the_server_and_no_limit` (`server: TensorX, no limit`); `Own_tensorx_keys_are_named`.
  Admin server: `Past_a_threshold_the_server_view_names_the_person_and_everyone`; `Locked_embeddings_have_no_warnings`.
- [ ] **Step 2: Run** the three classes; expect failures.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** them, then the whole server suite once: `dotnet test --solution Kumbu.slnx`; expect PASS.
- [ ] **Step 5: Commit** "Let the admin set up search by meaning, and tell agents and Admin › Server about it".

### Task 9: The admin tab, Admin › Users and Admin › Server

**Files:**
- Modify: `web/src/providers/api.ts`, `web/src/routes/admin/Providers.tsx` (+ test), `web/src/routes/admin/Users.tsx` (+ test), `web/src/routes/admin/Server.tsx` (+ test), `web/src/i18n/locales/*/admin.ts`

**Interfaces:**
- Consumes: Task 8's views and routes.
- `providers/api.ts`: `ProviderType.ownKeys: Capability[]`; `ProviderConnection.ollama: { model: string; keepAliveMinutes: number } | null`;
  `ollamaModels = ["0.6b", "4b", "8b"] as const`; `useChangeConnection` accepts `ollamaModel` and `keepAliveMinutes`;
  every providers mutation also invalidates `["embeddings"]` and `["byok"]`.
- `Providers.tsx`: `useNotHere` keeps only the lock. The embeddings block's budget labels say they warn:
  "Warn above, per person a month (tokens)", "Warn above, everyone together a month (tokens)", and the line "Search by
  meaning is never stopped: past a threshold, Admin › Server shows a warning." The "people's own keys" checkbox shows
  only where `type.ownKeys` has the capability. An Ollama connection with an embeddings row shows its model (the three
  sizes) and keep-alive in minutes (0 = off), saved by the connection's PATCH.
- `Users.tsx`: `ProvidersDialog` adds `embeddings` (pick and budget, labelled "Warn above (tokens a month)") where not locked.
- `Server.tsx`: with `embeddingsWarnings` not null, a `Check` "Search by meaning budgets": ok when empty ("No one is past
  a threshold this month."), else "{who} used {used} of {threshold} tokens this month." per warning, `who` the display
  name or "Everyone together"; its link the README's External providers section. The view type is extended by hand there.

- [ ] **Step 1: Write the failing tests**: `Providers.test.tsx`: `shows the search by meaning block with warning thresholds`,
  `offers own keys for search by meaning on tensorx only`, `saves an ollama connections model and keep-alive`; the
  existing `shows embeddings locked with the sentence` stays. `Users.test.tsx`: `sets a person's search by meaning
  threshold without dropping her other picks`. `Server.test.tsx`: `warns about people past their search by meaning threshold`,
  `shows no budget row while embeddings are locked`.
- [ ] **Step 2: Run** `pnpm -C web test --run src/routes/admin`; expect failures.
- [ ] **Step 3: Implement**; every new key in all 12 locales.
- [ ] **Step 4: Run** `pnpm -C web test --run` and `pnpm -C web build`; expect PASS.
- [ ] **Step 5: Commit** "Set up search by meaning in the admin tab".

### Task 10: Settings › External › Semantic search on the page

**Files:**
- Modify: `web/src/api/notes.ts` (`ByokView` extended by hand), `web/src/routes/settings/External.tsx`, `web/src/routes/settings/ByokSection.tsx` (+ test), `web/src/i18n/locales/*/settings.ts`

**Interfaces:**
- Consumes: Task 7's `ByokView.page`.
- `External.tsx`: the semantic-search tab shows when `byok.offered || (byok.page?.server.length ?? 0) > 0`.
- `ByokSection`: `page` null → today's component unchanged. Otherwise, above the key: per label "Provided by your server
  ({label}): {used} tokens used this month." (one line, labels joined, when `server` isn't empty); the key group only when
  `offered`; the vault list as today (it already reads `/api/embeddings`).

- [ ] **Step 1: Write the failing tests**: `ByokSection.test.tsx`: `shows what the server provides and the tokens used`,
  `hides the key where the page allows no own keys`; the existing tests stay unchanged. `External` (in
  `SettingsWindow.test.tsx` or its own): `shows the semantic search tab where only the server provides it`.
- [ ] **Step 2: Run** `pnpm -C web test --run src/routes/settings`; expect failures.
- [ ] **Step 3: Implement**; every new key in all 12 locales.
- [ ] **Step 4: Run** `pnpm -C web test --run` and `pnpm -C web build`; expect PASS.
- [ ] **Step 5: Commit** "Show each person what their server provides for search by meaning".

### Task 11: Documentation and the decision record

**Files:**
- Create: `docs/adr/0204-a-vault-names-its-embeddings-provider-by-type-and-the-page-picks-the-connection.md` (the next
  free number when written), listed in `docs/adr/README.md`
- Modify: `README.md` ("External providers" at :728 ff.: search by meaning on the page, what is locked, the warning
  thresholds, own keys TensorX only, the Ollama connection's model and keep-alive, and **how to move**: set the sealing
  key, upgrade, remove the variables and restart, then add the connections (same Ollama address and model, a TensorX key)
  and let them serve: vaults keep their vectors and are found by words meanwhile; the "External embedding providers"
  section at :784 ff. gains one line that the page replaces it once no variable is set), `docs/security-architecture.md`
  (`providers` holds embeddings rows, the Ollama settings and the `embeddings-lock` marker with names and types only;
  `providerUsage` counts `embeddings` in tokens; a connection's text goes only to its fixed base URL or the admin's address),
  the spec's §4 vault-migration line (what Task 3 and Task 5 do instead of "falls back to `internal`", with the reason:
  vectors are kept and nothing is paid twice), and §9's example if Task 8's wording differs.
- ADR 0204: Context (vault metas name providers; the page has connections; members consent to a name); Decision (a vault
  names a type, or `tensorx-byok`; the page resolves the connection per owner: default, then order; a name the page
  doesn't serve leaves the vault to words, keeping its vectors); Why (no meta rewrite, which needs the vault key; members'
  consent survives the move; vectors kept); Consequences (two connections of one type are one choice for owners; a vault
  of an `.env` provider with another name re-embeds once and its members OK it again).

- [ ] **Step 1: Write** the sections and the record.
- [ ] **Step 2: Check** that every variable and route named exists: `rg -n "KeepAliveMinutes|OllamaModel|embeddings-lock" src/Kumbu.Server`.
- [ ] **Step 3: Commit** "Document search by meaning on the External providers page".

## Self-review

- Spec coverage: §2.2 TensorX, Mistral, Ollama deliver embeddings (Tasks 1, 4); §2.3 matrix rows and own-key switch
  (1, 8, 9); §2.4 default connection, Ollama model and keep-alive on the connection (2, 4, 8, 9); §2.5 own key first, then
  default, then order, owner's budget (2, 5, 6); §3 nothing serves without a sealing key, own keys without one (2, 7, 8);
  §4 lock table, unchanged screens and behaviour, legacy own keys, vault migration (2, 3, 5, 7, 10, 11); §6 warning
  thresholds, default no limit, charged to the owner (6, 8, 9); §8 (10); §9 (8); §10 (8, 9); §12 fixed base URLs, no
  redirects, discreet vaults never on an own key (4, 5).
- Types: `EmbeddingConnection`, `EmbeddingsPage` (`For`, `DefaultFor`, `Name`, `Offers`), `EmbeddingsAccess` (`Locked`,
  `Current`, `PageAsync`, `Changed`, `RunsOnItsOwn`), `EmbeddingsCarryOver` (`RecordAsync`, `MoveAsync`), `Embedded`,
  `EmbedCountedAsync`, `EmbeddingPresets` (`For`, `Matches`), `PageEmbeddingDrivers` (`Route`, `For`, `CheckAsync`,
  `KeptAlive`), `EmbeddingProvider.Charged`, `EmbeddingProviders.FromPage`/`Known`, `ProviderUsage.WarningsAsync`/`BudgetWarning`,
  `SearchIndex.ChargeAsync`, `EmbeddingsPageView`, `OllamaSettingsView`, `BudgetWarningView` are named the same in every task.
