# External providers, step 2: reading aloud and dictation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reading aloud (`read`, characters) and dictation (`dictate`, minutes) on Admin › External providers through an
ElevenLabs provider type, with budgets on the server's keys, the voice settings in the capability blocks, the person's and
the agent's view. With `KUMBU_VOICE=true` both capabilities are locked and everything behaves exactly as in 1.0.x.

**Architecture:** ElevenLabs becomes a provider type in `Providers/ProviderTypes.cs`, seeded closed. A new
`Voice/VoiceAccess.cs` decides, per person and capability, which key and which settings a call uses: on the locked path
today's `Kumbu:Voice` logic word for word, otherwise the page (spec §2.5). A new `Voice/VoiceMeter.cs` charges the locked
path through `VoiceUsage` as today and the page's server keys through step 1's `ProviderUsage`. `VoiceApi` keeps its
endpoints and asks these two; the Content Security Policy and the privacy statement ask `VoiceAccess` per response.

**Tech Stack:** .NET 11 minimal APIs, MongoDB driver, xUnit with `KumbuAppFactory` and `MongoFixture`; React, TanStack
Query, Vitest, i18next (12 locales).

**Spec:** `docs/superpowers/specs/2026-12-13-external-providers-admin-design.md` (§2.1, §2.4, §2.5, §3, §4, §6, §8, §9, §10;
ADRs 0195–0199). Step 1's plan, `docs/superpowers/plans/2026-12-13-external-providers-llm.md`, built what this one extends.

## Global Constraints

- **1:1 for existing installations is the review criterion.** With `KUMBU_VOICE=true` every voice request, response,
  header, privacy text, allowance and screen is as today; `tests/Kumbu.Server.Tests/Api/VoiceApiTests.cs` and
  `web/src/routes/settings/VoiceSection.test.tsx` pass **without a changed assertion** (fixtures may gain fields).
- Today, without `KUMBU_VOICE`, nothing of voice exists (`VoiceOptions.Offered` needs `Enabled`; `ByokOffered` too), not
  even with `KUMBU_VOICE_BYOK` or an operator key set. So the starting state is **one keyless ElevenLabs connection, `read`
  and `dictate` rows with server key off and own keys off**: voice stays absent, the policy and the privacy statement stay
  as they are, until the admin opens it.
- Locked (`KUMBU_VOICE=true`): `VoiceAccess` never reads the page for keys or settings; budgets come from `VoiceUsage` and
  `Kumbu:Voice:*`; Admin › Users keeps the legacy allowance dialog; Settings › External keeps today's `VoiceSection`.
- Unlocked: only the page decides. Leftover `KUMBU_VOICE_*` variables are ignored (ADR 0197: one source per capability),
  except `KUMBU_VOICE_MAX_DICTATION_SECONDS`, a session bound and no provider choice, which applies on both paths.
- Without a sealing key: own keys only; no server key, "server key serves", budgets or default connection. The voice
  settings (region, zero retention, models, default voice) are shown and saved without one: own keys use them too.
- ElevenLabs hosts stay fixed in code (`VoiceOptions.Hosts`, chosen by region); no person or admin names a host.
- Budgets: `read` in characters (what ElevenLabs bills, its `Character-Cost`, else the text's length), `dictate` in
  minutes (seconds granted, charged when the token is minted); per person and everyone together, calendar month UTC;
  server keys only, never own keys. One counter: step 1's `providerUsage` collection.
- The juvenile-voice rule (`JuvenileVoices`) holds on every key, own or server, locked or not.
- Every record carries `scope: "instance"`. Fixed `FakeTimeProvider`s in tests that write to MongoDB start in 2037.
- British English; SPDX header on new source files; every new English i18n key in all 12 locales, translated (German
  with "du").
- Commits: imperative, free-form, with the session's Co-Authored-By and Claude-Session lines.

Build and test commands used below: `dotnet build Kumbu.slnx -v q` (host build, first); server tests
`bash .superpowers/sdd/run-server-tests.sh Server -class "<FQN>"` (Docker and the `mongo` container); Core tests the same
with `Core`; web `pnpm -C web test --run <path>` and `pnpm -C web build`.

## Review Focus

- An admin removes `KUMBU_VOICE` but leaves `KUMBU_VOICE_ELEVENLABS_KEY` (and `_BYOK=true`) in `.env`: nothing of voice
  appears, ElevenLabs is never called, the policy has no ElevenLabs host. Pinned in Tasks 2 and 4.
- `KUMBU_VOICE=true` on a database whose page has an ElevenLabs row serving everyone (set while it was unlocked): the
  operator key and `.env` rules win, nothing is charged to `providerUsage`. Pinned in Tasks 2 and 4.
- A person with an own key saved under the legacy BYOK switch, the page allowing own keys for `read` only: reading uses
  it, uncharged; dictation is refused (or served by a server key where one serves them). Pinned in Tasks 2 and 4.
- Two dictations started at once near the end of a person's minutes: the person's budget is never overdrawn (the pool may
  go over by one session, as "a call that has started finishes"). Pinned in Task 3.
- The admin switches voice on or off on the page: the next response's `connect-src` and the privacy statement follow,
  without a restart (within 30 seconds on another server of the same database). Pinned in Task 5.

---

### Task 1: ElevenLabs as a provider type, seeded closed

**Files:**
- Modify: `src/Kumbu.Server/Providers/ProviderTypes.cs`, `src/Kumbu.Server/Providers/ProviderStore.cs`
- Test: `tests/Kumbu.Server.Tests/Providers/ProviderStoreTests.cs`

**Interfaces:**
- Produces: type `new("elevenlabs", "ElevenLabs", "https://elevenlabs.io/app/settings/api-keys", null, [Capabilities.Read, Capabilities.Dictate])`,
  placed before `ollama` in `ProviderTypes.All`. `BaseUrl` is null: the host comes from the region (`VoiceOptions.Hosts`).
  Check the `KeyUrl` against ElevenLabs' current docs before writing it.
- Produces: `CapabilityDocument` gains `string? Region` (`region`), `bool? ZeroRetention` (`zeroRetention`), `string? Model`
  (`model`: the TTS model on `cap:read`, the STT model on `cap:dictate`), `string? DefaultVoice` (`defaultVoice`, `cap:read`
  only), all `BsonIgnoreIfNull`.
- Produces: `ProviderStore.Version` (`long`, read with `Interlocked.Read`), raised by every write method (`AddAsync`,
  `ChangeAsync`, `RemoveAsync`, `SetKeyAsync`, `SetCapabilityAsync`); Task 2 caches on it.
- `ProviderStore.New` makes one row per capability of the type except `embeddings` (step 3), each with `RowDocument`'s
  defaults: a new ElevenLabs connection gets `read` and `dictate`, a new TensorX one still only `llm`.
- Seeding: a second marker `seeded:elevenlabs` (step 1's `seeded` is already set on staging and development databases),
  inserting `c_seed_elevenlabs` labelled "ElevenLabs", `Order` after the last connection, rows `read` and `dictate` each
  `{Serves: "off", Own: false}`, with the same duplicate-key tolerance as step 1's seed. *Why `Own: false`:* own voice
  keys work today only under `KUMBU_VOICE=true` and `KUMBU_VOICE_BYOK=true`, so anything else would open voice on upgrade.

- [ ] **Step 1: Write the failing tests**: rename and extend step 1's first test to
  `First_read_seeds_the_llm_connections_and_a_closed_elevenlabs_connection` (types `anthropic, tensorx, ollama-cloud,
  mistral, nano-gpt, openrouter, elevenlabs`, orders 0–6; the llm ones as before; `elevenlabs` without key, rows exactly
  `read` and `dictate`, each `Serves == "off"` and `Own == false`); `Seeding_twice_concurrently_leaves_one_set` and
  `A_partial_seed_without_marker_is_completed` expect 7; new: `A_database_seeded_before_voice_gets_the_elevenlabs_connection_once`
  (insert the `seeded` marker and one llm seed by hand, read twice: exactly one `elevenlabs`);
  `A_new_elevenlabs_connection_has_read_and_dictate_rows_with_the_defaults`; `A_new_tensorx_connection_still_has_only_its_llm_row`;
  `Every_write_raises_the_version`; `Voice_settings_on_a_capability_round_trip` (Region, ZeroRetention, Model, DefaultVoice).
- [ ] **Step 2: Run** `dotnet build Kumbu.slnx -v q && bash .superpowers/sdd/run-server-tests.sh Server -class "Kumbu.Server.Tests.Providers.ProviderStoreTests"`; expect failures.
- [ ] **Step 3: Implement** as above.
- [ ] **Step 4: Run** the same, then `-class "Kumbu.Server.Tests.Api.ProvidersAdminApiTests"` and `-class "Kumbu.Server.Tests.Ai.AiUpstreamsTests"` (llm untouched); expect PASS.
- [ ] **Step 5: Commit** "Add ElevenLabs as a provider type, closed until the admin opens it".

### Task 2: Which key and which settings a voice call uses

**Files:**
- Create: `src/Kumbu.Server/Voice/VoiceAccess.cs`
- Modify: `src/Kumbu.Server/Voice/ElevenLabs.cs`, `src/Kumbu.Server/Voice/VoiceApi.cs` (callers only: pass `VoiceSetup.Of(options.Value.Voice)` for now), `src/Kumbu.Server/Program.cs` (register `VoiceAccess` singleton)
- Test: `tests/Kumbu.Server.Tests/Voice/VoiceAccessTests.cs`

**Interfaces:**
- Consumes: `ProviderStore` (with `Version`), `SealingKey`, `VoiceKeys`, `User.ProviderPicks` (step 1).
- Produces: `public sealed record VoiceSetup(string Region, bool ZeroRetention, string TtsModel, string SttModel, string? DefaultVoice)`
  with `string Host => VoiceOptions.Hosts[Region]` and `static VoiceSetup Of(VoiceOptions o)`.
- Produces: `public sealed record VoiceKey(string Key, bool Own, bool Page, bool OwnAllowed)`: `Page` when the page resolved it
  (charged through `ProviderUsage` unless `Own`); `OwnAllowed`, whether a row lets people bring a key for this capability
  (the refusal sentence of Task 3 says so only then). `public sealed record VoiceOffer(bool Server, bool Own)`.
- Produces: `public sealed class VoiceAccess(ProviderStore store, SealingKey sealing, VoiceKeys keys, IOptions<KumbuOptions> options, TimeProvider time, ILogger<VoiceAccess> log)` with
  - `bool Locked` (`options.Value.Voice.Enabled`);
  - `Task<bool> OfferedAsync(CancellationToken ct)`: locked → `Voice.Offered`; else any `elevenlabs` row for `read` or
    `dictate` with `Own`, or (sealing key present) `Serves != "off"` with a key that opens;
  - `Task<VoiceSetup> SetupAsync(CancellationToken ct)`: locked → `VoiceSetup.Of(Voice)`; else `cap:read`/`cap:dictate`
    fields, each unset one taken from `new VoiceOptions()`'s code defaults (`default`, false, `eleven_v4_turbo`,
    `scribe_v3_live`, none), never from `Kumbu:Voice`;
  - `Task<VoiceSetup?> ShownAsync(CancellationToken ct)`: the setup while voice is offered, else null; locked computed from
    options without the database; unlocked cached until `store.Version` changes or 30 seconds pass;
  - `Task<bool> OwnKeysAsync(CancellationToken ct)`: locked → `Voice.ByokOffered`; else any `elevenlabs` row with `Own`;
  - `Task<VoiceOffer> OfferAsync(User user, string capability, CancellationToken ct)` (unlocked only);
  - `Task<VoiceKey?> KeyForAsync(User user, byte[] userKey, string capability, CancellationToken ct)`: locked → today's
    `VoiceApi.KeyAsync` (operator key, else own key under BYOK; `Page: false`); unlocked → spec §2.5: the person's own
    key (`VoiceKeys`, the legacy BYOK store, nothing moved) if an `elevenlabs` row for `capability` has `Own`; else the
    capability's default connection if its server key serves the person, else the first serving by `Order`; serving =
    sealing key present, `Serves == "all"` or `"pick"` with `user.ProviderPicks` containing `capability`, and
    `store.OpenKey(c, capability)` not null (log an unopenable key once per connection, as `AiUpstreams`); else null.
- `ElevenLabs` methods take the setup: `MintAsync(string key, VoiceSetup setup, int seconds, CancellationToken ct)`,
  `VoicesAsync(string key, VoiceSetup setup, CancellationToken ct)`, `SpeakAsync(string key, VoiceSetup setup, string voice, string text, string? language, CancellationToken ct)`;
  requests go to `https://{setup.Host}/v1/…` as absolute URIs; `Register` drops the `BaseAddress` and keeps no redirects.

- [ ] **Step 1: Write the failing tests** (`MongoFixture`, a fresh database each): `Locked_resolves_the_operator_key_and_ignores_a_serving_page_connection`
  (Review Focus 2); `Locked_with_byok_resolves_the_persons_own_key`; `Unlocked_starting_state_offers_voice_to_nobody_even_with_a_leftover_operator_key`
  (options `ElevenLabsKey` and `Byok` set, `Enabled` false: `OfferedAsync` false, `KeyForAsync` null for both, `ShownAsync` null; Review Focus 1);
  `An_own_key_is_used_only_for_a_capability_whose_row_allows_it` (Review Focus 3); `An_all_row_serves_everyone_and_a_pick_row_only_picked_people`;
  `The_default_connection_wins_among_two_serving`; `An_own_key_wins_over_the_server_key`;
  `Without_a_sealing_key_no_server_key_serves_but_own_keys_do`; `The_setup_comes_from_the_page_and_code_defaults_never_from_leftover_variables`
  (options `Region = "eu"` unlocked: setup `Region == "default"`; page `Region = "sg"`: `Host == "api.sg.residency.elevenlabs.io"`);
  `Shown_follows_a_page_change_without_a_restart` (open a row, `ShownAsync` not null at once through `Version`).
- [ ] **Step 2: Run** `dotnet build Kumbu.slnx -v q && bash .superpowers/sdd/run-server-tests.sh Server -class "Kumbu.Server.Tests.Voice.VoiceAccessTests"`; expect failures.
- [ ] **Step 3: Implement**; thread `VoiceSetup.Of(options.Value.Voice)` through `VoiceApi`'s existing calls so behaviour is unchanged.
- [ ] **Step 4: Run** it, then `-class "Kumbu.Server.Tests.Api.VoiceApiTests"` unchanged; expect PASS.
- [ ] **Step 5: Commit** "Resolve voice keys and settings from the environment or the page".

### Task 3: Voice budgets on the server's keys, and the allowances carried over

**Files:**
- Modify: `src/Kumbu.Server/Providers/ProviderUsage.cs`
- Create: `src/Kumbu.Server/Voice/VoiceMeter.cs`, `src/Kumbu.Server/Voice/VoiceCarryOver.cs`
- Modify: `src/Kumbu.Server/Program.cs` (`VoiceMeter` singleton; `VoiceCarryOver` as hosted service)
- Test: `tests/Kumbu.Server.Tests/Providers/ProviderUsageTests.cs`, `tests/Kumbu.Server.Tests/Voice/VoiceMeterTests.cs`, `tests/Kumbu.Server.Tests/Voice/VoiceCarryOverTests.cs`

**Interfaces:**
- Consumes: `VoiceKey` (Task 2), `VoiceUsage` unchanged, step 1's `ProviderUsage`, `ProviderBudgetSpentException`.
- Produces in `ProviderUsage`: `public static long PerUnit(string capability)` (60 for `dictate`, else 1): `dictate` is
  stored in seconds and budgeted in minutes; `ViewAsync` returns `Allowed` and `PoolAllowed` multiplied by it, so used and
  allowed compare in seconds; whoever shows them divides by it (minutes rounded down). `public Task<long> GrantAsync(User user, string capability, long most, long least, CancellationToken ct)`:
  grants `min(most, person left, pool left)` (`most` with no limit), refuses below `least` with
  `ProviderBudgetSpentException(everyone, renews)`, charges the person by compare-and-set on its document (as
  `VoiceUsage.GrantSecondsAsync`, three attempts, duplicate key read again), then increments the pool.
- Produces: `public sealed class VoiceMeter(VoiceUsage legacy, ProviderUsage usage, IOptions<KumbuOptions> options, TimeProvider time)`:
  `Task CheckReadAsync(User user, VoiceKey key, CancellationToken ct)`, `Task AddReadAsync(User user, VoiceKey key, long characters, CancellationToken ct)`,
  `Task<int> GrantDictationAsync(User user, VoiceKey key, CancellationToken ct)`. `!key.Page` → `VoiceUsage` exactly as
  `VoiceApi` calls it today; `Page && Own` → nothing counted, dictation `Voice.MaxDictationSeconds`; `Page && !Own` →
  `ProviderUsage` (`read`: check, then add; `dictate`: `GrantAsync(user, "dictate", VoiceUsage.QuotaSessionSeconds, 10)`
  with or without a limit, *so the count means the same whether or not a limit is set*). A
  `ProviderBudgetSpentException` becomes `VoiceQuotaSpentException` with: "Your reading-aloud budget on this server is
  used up until {d MMMM}." / "The reading-aloud budget for everyone on this server is used up until {d MMMM}." (likewise
  "dictation"), plus " You can add your own key in Settings › External." only when `key.OwnAllowed`; the date as
  `AiApi`'s budget sentence (`"d MMMM"`, invariant culture). `VoiceApi` keeps mapping it to 429 `voice-quota`.
- Produces: `public sealed class VoiceCarryOver(IMongoDatabase db, IOptions<KumbuOptions> options, ILogger<VoiceCarryOver> log) : IHostedService`
  with `Task RunAsync(CancellationToken ct)` (what `StartAsync` runs). A marker `{_id: "voice-lock", kind: "marker", locked}`
  in `providers`: locked → set `locked: true`; unlocked and the marker absent or `locked: true` → copy each user's
  `voiceCharacters` to `budgets.read` and `voiceMinutes` to `budgets.dictate` (−1 stays −1) where that budget is absent,
  then set `locked: false`. The legacy fields stay, for the locked path. *Why at every unlock, not once:* an admin who
  goes back to `.env` and sets allowances there expects them on the page when she leaves it again. The server defaults
  `KUMBU_VOICE_TTS_CHARACTERS` / `_STT_MINUTES` are not carried: they belong to the locked family (ADR 0197), and the
  spec carries over the per-person allowances only.

- [ ] **Step 1: Write the failing tests** (clock in 2037): `ProviderUsageTests`: `Dictation_minutes_compare_in_seconds`
  (budget 3, used 179 s → allowed; 180 s → refused); `A_grant_takes_what_is_left_and_charges_person_and_pool`;
  `A_grant_below_the_least_is_refused`; `Two_grants_at_once_never_overdraw_the_persons_budget` (budget 3 minutes, two
  parallel `GrantAsync(…, 120, 10)` → total charged to the person ≤ 180; Review Focus 4);
  `A_pool_left_short_refuses_with_everyone`. `VoiceMeterTests`: `The_locked_path_charges_voiceUsage_and_never_providerUsage`;
  `A_page_server_key_charges_characters_to_the_person_and_the_pool`; `An_own_key_on_the_page_is_never_charged_and_gets_the_long_session`;
  `A_page_server_session_is_two_minutes_charged_whole_with_or_without_a_limit`;
  `The_refusal_names_the_renewal_and_points_to_own_keys_only_where_allowed`. `VoiceCarryOverTests`:
  `Unlocking_copies_allowances_into_budgets_once`; `A_budget_already_set_is_not_overwritten`;
  `Locking_again_then_unlocking_copies_anew`; `The_legacy_allowances_stay_where_they_were`.
- [ ] **Step 2: Run** `dotnet build Kumbu.slnx -v q`, then each class with `run-server-tests.sh Server -class "Kumbu.Server.Tests.Providers.ProviderUsageTests"`, `"Kumbu.Server.Tests.Voice.VoiceMeterTests"`, `"Kumbu.Server.Tests.Voice.VoiceCarryOverTests"`; expect failures.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** the same three, and `"Kumbu.Server.Tests.Api.AiApiTests"` (llm budgets untouched); expect PASS.
- [ ] **Step 5: Commit** "Count reading aloud and dictation on the server's keys against budgets".

### Task 4: The voice API on the page

**Files:**
- Modify: `src/Kumbu.Server/Voice/VoiceApi.cs`
- Test: `tests/Kumbu.Server.Tests/Api/VoicePageApiTests.cs` (new; `VoiceApiTests.cs` stays unchanged)

**Interfaces:**
- Consumes: `VoiceAccess`, `VoiceSetup`, `VoiceKey`, `VoiceOffer` (Task 2), `VoiceMeter` (Task 3).
- `VoiceInfo` gains, appended so the locked answer only grows: `bool Read`, `bool Dictate` (a key is usable for it; locked:
  both equal `Ready`), `VoicePageView? Page` (null when locked). `public sealed record VoicePageView(VoiceCapabilityView Read, VoiceCapabilityView Dictate)`;
  `public sealed record VoiceCapabilityView(bool Server, bool Own, long? Used, long? Allowed)`: `Server` with this month's
  use in characters / minutes (divided by `PerUnit`), `Allowed` null for no limit; `Own`, a key of their own is allowed.
  Unlocked: `Ready = Read || Dictate`, `Byok = OwnKeysAsync`, `Usage` null, host, models, region, retention and default
  voice from `SetupAsync`.
- The `/api/voice` group's filter answers 404 unless `access.OfferedAsync`; the `/api/admin/voice` group keeps
  `options.Voice.Offered` (the legacy allowances exist only on the locked path).
- `token` resolves `dictate`; `speech`, `sample` and `voices` resolve `read` (the voice list serves reading). No key: on the
  locked path, and unlocked where own keys are allowed for it, today's 409 `NoKeySentence`; unlocked otherwise 409 "Your
  server doesn't offer reading aloud to you; ask its admin." / "… dictation …".
- `PUT /api/voice/key` is allowed when `OwnKeysAsync`; the key is checked by minting with `SetupAsync`'s region. The sample
  cache name uses the setup's TTS model. Charging goes through `VoiceMeter` only; rate limits stay as they are.

- [ ] **Step 1: Write the failing tests** (a derived host with `Kumbu:Providers:SealingKey`, the fake ElevenLabs handler
  of `VoiceApiTests`, connections set through `ProviderStore`): `Without_KUMBU_VOICE_and_the_starting_state_every_voice_endpoint_is_404_and_elevenlabs_is_never_called`
  (also with `Kumbu:Voice:ElevenLabsKey` and `Byok` set; Review Focus 1); `Locked_voice_ignores_a_page_connection_that_serves`
  (operator key used, `providerUsage` empty; Review Focus 2); `A_page_server_key_mints_in_the_page_region_and_charges_two_minutes`
  (region `eu`: URL starts `https://api.eu.residency.elevenlabs.io/`, token `seconds == 120`); `Reading_on_a_page_server_key_charges_what_elevenlabs_says`;
  `Past_the_persons_budget_reading_is_429_voice_quota_with_the_renewal`; `A_legacy_byok_key_works_as_an_own_key_once_the_page_allows_own_keys`
  (key sealed with `VoiceKeys` first; reading uses it, nothing charged); `Own_keys_for_reading_only_leave_dictation_409`
  (Review Focus 3); `Info_tells_per_capability_server_own_and_budget`; `A_person_not_picked_gets_read_false_on_a_pick_row`;
  `The_juvenile_rule_holds_on_a_page_server_key` (the juvenile voices absent from `/voices`, reading with one 400).
- [ ] **Step 2: Run** `dotnet build Kumbu.slnx -v q && bash .superpowers/sdd/run-server-tests.sh Server -class "Kumbu.Server.Tests.Api.VoicePageApiTests"`; expect failures.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** it and `-class "Kumbu.Server.Tests.Api.VoiceApiTests"` (unchanged); expect PASS.
- [ ] **Step 5: Commit** "Serve reading aloud and dictation from the admin's connections".

### Task 5: The policy and the privacy statement follow the page

**Files:**
- Modify: `src/Kumbu.Server/Api/Security.cs` (`UseSecurityHeaders`), `src/Kumbu.Server/Program.cs:402-404`, `src/Kumbu.Server/Legal/LegalTexts.cs`
- Test: `tests/Kumbu.Server.Tests/Api/VoicePageApiTests.cs`

**Interfaces:**
- Consumes: `VoiceAccess.ShownAsync` (Task 2).
- Produces: `UseSecurityHeaders(this IApplicationBuilder app, string? publicUrl, Func<CancellationToken, Task<string?>>? voiceHost = null)`:
  the app and same-origin-frames policies get `WithVoice(…, await voiceHost(ct))` per response, in `OnStarting`; the
  policies without a host stay precomputed. Program passes `async ct => (await access.ShownAsync(ct))?.Host`.
- Produces: `LegalTexts(IOptions<KumbuOptions> options, VoiceAccess voice)`; `internal static string Render(string template, KumbuOptions options, VoiceSetup? voice)`
  sets the `voice*` features from `voice` (null: `novoice`); the existing `Render(template, options)` stays as
  `Render(template, options, options.Voice.Offered ? VoiceSetup.Of(options.Voice) : null)`, so its test is unchanged.

- [ ] **Step 1: Write the failing tests**: `The_policy_gains_the_host_once_the_page_offers_voice_and_loses_it_when_switched_off`
  (starting state: `Security.ContentSecurityPolicy`; open the `read` row's own keys: `WithVoice(…, "api.elevenlabs.io")`
  on the next response; close it: back; Review Focus 5); `The_privacy_statement_follows_the_page_region_and_retention`
  (`GET /api/legal` names the EU section after the page's region is set to `eu`); `Without_voice_anywhere_the_privacy_statement_is_todays`.
- [ ] **Step 2: Run** `-class "Kumbu.Server.Tests.Api.VoicePageApiTests"`; expect failures.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** it, `-class "Kumbu.Server.Tests.Api.VoiceApiTests"` and `-class "Kumbu.Server.Tests.Api.LegalApiTests"`; expect PASS.
- [ ] **Step 5: Commit** "Let the policy and the privacy statement follow the voice on the page".

### Task 6: The admin API for voice, and `sh ai providers`

**Files:**
- Modify: `src/Kumbu.Server/Providers/ProvidersAdminApi.cs`, `src/Kumbu.Server/Providers/ShellAiProviders.cs`, `tests/Kumbu.Server.Tests/Api/PasswordWindowTests.cs` (inventory)
- Test: `tests/Kumbu.Server.Tests/Api/ProvidersAdminApiTests.cs`, `tests/Kumbu.Server.Tests/Providers/ShellAiProvidersTests.cs`

**Interfaces:**
- Consumes: `VoiceAccess`, `VoiceSetup`, `ElevenLabs.MintAsync` (Task 2), `ProviderUsage.PerUnit` (Task 3).
- `CheckCapability` lets `read` and `dictate` through (only `embeddings` keeps the "later version" sentence); the lock
  check and its 409 sentence stay. `SetCapabilityAsync` refuses `maxGroup` on any capability but `llm` (400 "Only AI
  actions have a price group.").
- `SetKeyAsync` on an `elevenlabs` connection checks the key with `MintAsync(key, await access.SetupAsync(ct), 10, ct)`
  (as today's own-key check: free, and something the key must be able to do); `VoiceKeyRefusedException` → 400
  "ElevenLabs refused this key.", `VoiceUnavailableException` → 502.
- New `PUT /api/admin/providers/capabilities/{cap}/voice` (password window: the region decides where text and audio go),
  body `public sealed record SetVoiceSettingsRequest(string? Region = null, bool ZeroRetention = false, string? Model = null, string? DefaultVoice = null)`:
  `cap` is `read` or `dictate`; locked → 409; no sealing key needed; `Region` null or a key of `VoiceOptions.Hosts`;
  `Model` and `DefaultVoice` null or `KumbuOptionsValidator.IsVoiceName`; `DefaultVoice` only on `read` (400 otherwise).
  `Region` and `ZeroRetention` are written to **both** `cap:read` and `cap:dictate`, `Model`/`DefaultVoice` to `cap` only.
  *Why both:* an ElevenLabs key belongs to one region, and one connection serves both capabilities; two regions would make
  the key fail for one of them. Logged as the other changes, never a key.
- `CapabilityView` gains `VoiceSettingsView? Voice` (`record VoiceSettingsView(string Region, bool ZeroRetention, string Model, string? DefaultVoice)`,
  the effective values of `SetupAsync`) for `read` and `dictate` whether or not there is a sealing key; `PoolUsed` is in
  the capability's unit (`dictate` divided by `PerUnit`). Every voice write goes through `ProviderStore`, so `Version` rises.
- `ShellAiProviders(RequestCaller caller, AiUpstreams upstreams, ProviderUsage usage, VoiceAccess voice, IOptions<KumbuOptions> options)`:
  `read` and `dictate` locked → as now; else from `OfferAsync(user, cap)`: `ServerNames ["ElevenLabs"]` when `Server`,
  `Used`/`Allowed` in characters / minutes, `OwnKeyTypes ["ElevenLabs"]` when `Own`, units "characters" and "minutes".
  `AiCommand` in Core needs no change.

- [ ] **Step 1: Write the failing tests**: `ProvidersAdminApiTests`: `Voice_rows_can_be_changed_once_KUMBU_VOICE_is_unset`;
  `An_elevenlabs_key_is_checked_with_a_dictation_token_in_the_page_region`; `A_refused_elevenlabs_key_is_400`;
  `Voice_settings_are_saved_without_a_sealing_key_and_the_region_applies_to_both`; `A_region_not_in_the_list_is_refused`;
  `A_default_voice_on_dictation_is_refused`; `A_price_group_on_reading_is_refused`; `Dictation_pool_use_shows_in_minutes`;
  `Voice_writes_stay_409_while_KUMBU_VOICE_is_on` (beside the existing `Voice_shows_locked_when_voice_is_on`). Add the
  new endpoint to `PasswordWindowTests`. `ShellAiProvidersTests`: `Read_and_dictate_on_the_page_show_server_use_and_own_keys`
  (`41,200 of 90,000 characters`, `2 of 60 minutes` shapes); `Locked_voice_is_by_the_server`; `Voice_in_the_starting_state_is_not_offered`.
- [ ] **Step 2: Run** `-class "Kumbu.Server.Tests.Api.ProvidersAdminApiTests"`, `"Kumbu.Server.Tests.Api.PasswordWindowTests"`, `"Kumbu.Server.Tests.Providers.ShellAiProvidersTests"`; expect failures.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** the same, then the whole server suite once: `dotnet test --solution Kumbu.slnx`; expect PASS.
- [ ] **Step 5: Commit** "Let the admin set up reading aloud and dictation, and tell agents about them".

### Task 7: The admin tab and Admin › Users

**Files:**
- Modify: `web/src/providers/api.ts`, `web/src/routes/admin/Providers.tsx` (+ test), `web/src/routes/admin/Users.tsx` (+ test), `web/src/i18n/locales/*/admin.ts`

**Interfaces:**
- Consumes: Task 6's routes and view.
- `providers/api.ts`: `VoiceSettings { region: string; zeroRetention: boolean; model: string; defaultVoice: string | null }`,
  `CapabilitySettings.voice: VoiceSettings | null`, `useSaveVoiceSettings()` (PUT `/capabilities/{cap}/voice`); every
  providers mutation also invalidates `["voice"]`, so the admin's own buttons follow.
- `Providers.tsx`: `useNotHere` returns the "later" sentence for `embeddings` only. The capabilities section shows
  without a sealing key too, then with the `read` and `dictate` blocks only. A voice block: (sealing) default connection,
  person and pool budgets labelled in characters (`read`) or minutes (`dictate`), use of the pool; (always) region (the
  five regions, labelled with `voice.settings.regions.*`), zero retention, model, and for `read` the default voice, with
  the line "Region and zero retention apply to reading aloud and dictation." Two forms: the server-key settings
  (`PUT /capabilities/{cap}`) and the voice settings (`…/voice`).
- `Users.tsx`: `ProvidersDialog` shows, per capability among `llm`, `read`, `dictate` whose `locked` is null, the pick
  checkbox and the budget (tokens / characters / minutes). A pick change sends the stored list with that capability
  added or removed, never `["llm"]` alone. The legacy `VoiceAllowanceDialog` and column stay, shown as now when
  `/api/admin/voice` answers.

- [ ] **Step 1: Write the failing tests**: `Providers.test.tsx`: change `shows embeddings locked with the sentence`'s
  reading assertion (`:117`) to the voice block's controls; new `shows reading aloud and dictation settings without a sealing key`,
  `saves the region for both voice capabilities`, `sets the dictation budget in minutes`, `shows voice locked with the sentence when KUMBU_VOICE is on`.
  `Users.test.tsx`: `picks a person for dictation without dropping their AI pick`, `sets a reading budget in characters`,
  `offers no voice budgets where voice is locked, and keeps the legacy allowances`.
- [ ] **Step 2: Run** `pnpm -C web test --run src/routes/admin/Providers.test.tsx src/routes/admin/Users.test.tsx`; expect failures.
- [ ] **Step 3: Implement**; every new key in all 12 locales.
- [ ] **Step 4: Run** `pnpm -C web test --run` and `pnpm -C web build`; expect PASS.
- [ ] **Step 5: Commit** "Set up reading aloud and dictation in the admin tab".

### Task 8: Settings › External › Voice and the buttons, per capability

**Files:**
- Modify: `web/src/voice/api.ts`, `web/src/routes/settings/VoiceSection.tsx` (+ test), `web/src/voice/ReadAloud.tsx`, `web/src/shell/Pane.tsx`, `web/src/note/MarkdownEditor.tsx`, `web/src/shortcuts/ShortcutsPage.tsx`, `web/src/test/microphone.ts` (fixture gains `read: true, dictate: true, page: null`), `web/src/i18n/locales/*/voice.ts`

**Interfaces:**
- Consumes: Task 4's `VoiceInfo` fields.
- `voice/api.ts`: `VoiceInfo = components["schemas"]["VoiceInfo"] & { read: boolean; dictate: boolean; page: VoicePage | null }`
  with `VoicePage` and `VoiceCapability { server: boolean; own: boolean; used: number | null; allowed: number | null }`
  written by hand (as step 1's types: `schema.d.ts` isn't regenerated). `useVoiceReady(capability: "read" | "dictate")`
  returns the info when `data[capability]`. Read aloud (`ReadAloud`, `Pane`) asks `read`, dictation (`MarkdownEditor`)
  `dictate`, `ShortcutsPage` either.
- `VoiceSection`: when `info.page` is null, today's component unchanged. Otherwise `VoicePageSection`: the same privacy
  note; per capability "Provided by your server (ElevenLabs): {used} of {allowed} characters used this month" (minutes for
  dictation) or "… no limit"; "You may add your own ElevenLabs key." with today's key group, `KeyDialog` and `RemoveDialog`
  when `own`; "Your server doesn't offer reading aloud to you." where neither; `VoicePicker` when `info.read`.

- [ ] **Step 1: Write the failing tests**: `VoiceSection.test.tsx`: `shows the server's reading budget and dictation minutes on the page`,
  `offers a key of one's own only where the page allows it`, `says the server doesn't offer dictation to them`; the
  existing tests stay unchanged. `ReadAloud.test.tsx`: `offers read aloud where only reading is offered`; a
  MarkdownEditor or dictation test: `shows no microphone where only reading is offered`.
- [ ] **Step 2: Run** `pnpm -C web test --run src/routes/settings/VoiceSection.test.tsx src/voice`; expect failures.
- [ ] **Step 3: Implement**; every new key in all 12 locales.
- [ ] **Step 4: Run** `pnpm -C web test --run` and `pnpm -C web build`; expect PASS.
- [ ] **Step 5: Commit** "Show each person what their server provides for voice".

### Task 9: Documentation

**Files:**
- Modify: `README.md` ("Voice: dictation and reading aloud" at :708 gains a paragraph on the page and the lock;
  "External providers" at :728 loses "embeddings, reading aloud and dictation show as locked or coming" for voice and
  names ElevenLabs, the voice settings, the budgets in characters and minutes, and what carries over),
  `docs/security-architecture.md` (`providers` holds the ElevenLabs connection and voice settings, the `voice-lock` marker;
  `providerUsage` counts `read` in characters and `dictate` in seconds; `connect-src` per response),
  the spec's §9 example if Task 6's wording differs.

- [ ] **Step 1: Write** the sections.
- [ ] **Step 2: Check** that every variable named exists: `rg -n "MaxDictationSeconds|ZeroRetention|Region" src/Kumbu.Server/KumbuOptions.cs`.
- [ ] **Step 3: Commit** "Document voice on the External providers page".

## Self-review

- Spec coverage: §2.1 units (Tasks 3, 6, 8); §2.2 ElevenLabs type (1); §2.3 matrix rows (1, 6, 7); §2.4 default connection
  and voice settings (2, 6, 7); §2.5 key choice (2); §3 own keys only without a sealing key (2, 6, 7); §4 lock, unchanged
  screens, own keys and allowances carried over, policy and privacy per response (2–5, 7, 8); §6 budgets (3); §8 (8); §9 (6);
  §10 (7); §12 juvenile rule and fixed hosts (2, 4). Embeddings (§4 first row) are step 3.
- Types: `VoiceSetup`, `VoiceKey`, `VoiceOffer`, `VoiceAccess` methods, `ProviderUsage.PerUnit`/`GrantAsync`,
  `VoiceMeter` methods and `SetVoiceSettingsRequest` are named the same in every task that uses them.
