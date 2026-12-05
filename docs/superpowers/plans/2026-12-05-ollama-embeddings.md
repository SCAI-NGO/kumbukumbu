# Embeddings from the operator's Ollama — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Ollama mode, switched on by `KUMBU_OLLAMA_URL`, that makes the operator's Ollama (`qwen3-embedding:{0.6b|4b|8b}`) the only external embedding provider and the default, with plain http in the LAN, a bearer token only over https, a keep-alive, and an honest "unencrypted" in the web app.

**Architecture:** The Ollama settings are turned into one `EmbeddingProviderOptions` named `ollama` (like `Byok.Preset`), and `EmbeddingsOptions` gets computed views (`OllamaMode`, `EffectiveDefault`, `Offered`) that the registry, the vault catalogue and BYOK read instead of `Default` and `Providers`. The existing `openai-compatible` driver does the talking, unchanged. A hosted service keeps the model loaded.

**Tech Stack:** C# / .NET 10, xUnit, React + Vitest.

**Spec:** `docs/superpowers/specs/2026-12-05-ollama-embeddings-design.md` (ADR `docs/adr/0076-embeddings-from-the-operators-ollama.md`)

## Global Constraints

- British English in code, comments, docs and messages. Source files start with `// SPDX-License-Identifier: AGPL-3.0-or-later`.
- **Provider settings:**
  - name `ollama`;
  - `BaseUrl` = `{Url without trailing /}/v1`;
  - `Model` = `qwen3-embedding:{Model}`;
  - `Dimensions` = `1024`;
  - `QueryPrompt` = `"Instruct: Given a search query, retrieve the note sections that answer it\nQuery: "`;
  - `Label` = `"Ollama"`, `Description` = `"Run by this server's operator"`.
- **Models:** `0.6b`, `4b`, `8b`, with `8b` as the default.
- **Keep-alive:** default `00:04:00`; `00:00:00` switches it off. The fixed text is `"keep-alive"`, sent as an indexing request (`query: false`).
- **Configuration keys:** `Kumbu:Embeddings:Ollama:{Url,Model,TokenFile,KeepAlive}`. Environment: `KUMBU_OLLAMA_URL`, `KUMBU_OLLAMA_MODEL`, `KUMBU_OLLAMA_TOKEN_FILE`, `KUMBU_OLLAMA_KEEP_ALIVE`.
- **Scope:** No change to `OpenAiCompatibleDriver` and no change to other providers' validation: https stays mandatory for them.
- **Tests:** written first. `dotnet test --solution Kumbu.slnx`, `pnpm -C web test --run`.

## Review Focus

1. **A URL with a trailing slash or `/v1` already on it** (`http://host:11434/`, `http://host:11434/v1`). Expected: both work; the `/v1` is not doubled. Test in Task 1.
2. **`KUMBU_OLLAMA_URL` set but empty or whitespace in Compose.** Expected: Compose passes `""` when unset, and that means off. A whitespace-only value counts as off too. Test in Task 1.
3. **A vault that chose BYOK or `tensorx` before the switch.** Expected: it is embedded by Ollama now, and goes back once the mode is off. Test in Task 2.
4. **The keep-alive while Ollama is down.** Expected: one warning per failure, no tight loop. The next try comes one interval later. Test in Task 3.
5. **`https://` to a relay with a token.** Expected: `encrypted: true` and no warning. Test in Task 2.

---

### Task 1: Ollama options and their startup checks

**Files:**
- Modify: `src/Kumbu.Server/KumbuOptions.cs` (`EmbeddingsOptions`, about line 239; new `OllamaOptions` beside it)
- Modify: `src/Kumbu.Server/KumbuOptionsValidator.cs` (the embeddings block, about lines 167-174; new `OllamaFailures`)
- Modify: `src/Kumbu.Server/Program.cs` (beside the BYOK log line, about line 283)
- Test: `tests/Kumbu.Server.Tests/Startup/KumbuOptionsValidatorTests.cs`, `tests/Kumbu.Server.Tests/Search/OllamaOptionsTests.cs` (new)

**Interfaces:**
- Produces:
  - `OllamaOptions`:
    - settable properties `string Url = ""`, `string Model = "8b"`, `string? TokenFile`, `TimeSpan KeepAlive = TimeSpan.FromMinutes(4)`;
    - `const string Name = "ollama"`;
    - `static IReadOnlyList<string> Models = ["0.6b", "4b", "8b"]`;
    - `bool On` (true when `Url` isn't blank);
    - `bool Encrypted` (true when the URL is https or loopback);
    - `EmbeddingProviderOptions ToProvider()`, with `ApiKeyFile = TokenFile` and the values from the Global Constraints.
  - `EmbeddingsOptions`:
    - `OllamaOptions Ollama { get; set; } = new()`;
    - `string EffectiveDefault` (`Ollama.Name` when `Ollama.On`, else `Default`);
    - `IReadOnlyDictionary<string, EmbeddingProviderOptions> Offered` (only `ollama` when on, else `Providers`);
    - `IEnumerable<string> Ignored` (the names of `Providers` while on, else empty).
  - `ByokOffered` becomes `Byok && EffectiveDefault == Internal`.

- [ ] **Step 1: Write the failing tests.**
  - `OllamaOptionsTests`:
    - `ToProvider` for `Url = "http://diimitra.local:11434"`, `Model = "4b"` gives `BaseUrl == "http://diimitra.local:11434/v1"`, `Model == "qwen3-embedding:4b"`, `Dimensions == 1024`, the query prompt, `Label == "Ollama"`.
    - Url `http://h:11434/` and `http://h:11434/v1` both give `http://h:11434/v1`.
    - `On` is false for `""` and `"  "`.
    - `Encrypted`: `https://relay.example.org` → true, `http://127.0.0.1:11434` → true, `http://diimitra.local:11434` → false.
    - With Ollama on, `EffectiveDefault == "ollama"`, `Offered.Keys` is `["ollama"]`, `ByokOffered` is false (with `Byok = true`), and `Ignored` holds `tensorx` when it is configured.
  - `KumbuOptionsValidatorTests`, each asserting the exact failure list:
    - http to a LAN host without a token passes;
    - http to a LAN host with a token file fails with `"Kumbu:Embeddings:Ollama:TokenFile (KUMBU_OLLAMA_TOKEN_FILE) needs an https URL: the token would cross the network in plain text"`;
    - https with a token file holding a token passes;
    - an empty token file fails, as `ApiKeyFile` does today;
    - `Model = "1b"` fails with `"Kumbu:Embeddings:Ollama:Model (KUMBU_OLLAMA_MODEL) must be one of: 0.6b, 4b, 8b"`;
    - a URL with a query, credentials or a path other than `/` or `/v1` fails with `"Kumbu:Embeddings:Ollama:Url (KUMBU_OLLAMA_URL) must be an absolute http or https URL without credentials, query or path, e.g. http://ollama:11434"`;
    - `KeepAlive = -1 s` fails with `"Kumbu:Embeddings:Ollama:KeepAlive (KUMBU_OLLAMA_KEEP_ALIVE) must be 00:00:00 or more"`;
    - Ollama on with `Default = "tensorx"` and a valid `tensorx` provider passes;
    - Ollama on with a provider named `ollama` under `Providers` fails with `"Kumbu:Embeddings:Providers:ollama: 'ollama' is the name of the Ollama provider (KUMBU_OLLAMA_URL)"`.
- [ ] **Step 2: Run them.** Run: `dotnet test --solution Kumbu.slnx --filter "FullyQualifiedName~Ollama|FullyQualifiedName~KumbuOptionsValidatorTests"`. Expected: they don't compile or they fail.
- [ ] **Step 3: Implement the options.** `OllamaOptions` and the `EmbeddingsOptions` members as above. Switch `ByokOffered` to `EffectiveDefault`.
- [ ] **Step 4: Implement the validator.**
  - Add `OllamaFailures(OllamaOptions)` and call it when `Ollama.On`. It reuses `FileProblem` for the token file; the http-with-token rule uses `!Encrypted`.
  - The default check: with Ollama on, `Default` may be `internal`, `ollama` or a key of `Providers`. Off, it stays as it is.
  - Configured providers are still checked by `ProviderFailures`, fail closed, even while ignored.
- [ ] **Step 5: Add the startup logs to `Program.cs`.**
  - With Ollama on and `!Encrypted`, a warning: `"Embeddings come from Ollama at {Host} over plain http: the text of notes and searches crosses the network unencrypted"`. It names the host only, never the URL with a path.
  - With `Ignored` non-empty, an information line: `"In the Ollama mode these embedding providers are not offered: {Names}"`.
  - Extend the existing BYOK line so it also fires in the Ollama mode. Its `ByokOffered` already covers that.
- [ ] **Step 6: Run the tests again.** Same command. Expected: PASS.
- [ ] **Step 7: Commit:** `Add the Ollama embedding settings and their startup checks`.

### Task 2: Ollama as the provider: registry, vaults, API

**Files:**
- Modify: `src/Kumbu.Server/Search/IEmbeddingDriver.cs` (`EmbeddingProvider` record about line 57, `FromOptions` about line 91)
- Modify: `src/Kumbu.Server/Vaults/VaultCatalog.cs:1295-1310` (`DefaultEmbeddingProvider`, `Provider(...)`)
- Modify: `src/Kumbu.Server/Api/NoteApi.cs:79` and `:311-321` (`EmbeddingProviderView`, `ListEmbeddingProviders`)
- Test: `tests/Kumbu.Server.Tests/Api/EmbeddingApiTests.cs`

**Interfaces:**
- Consumes: `EmbeddingsOptions.Offered`, `EffectiveDefault`, `Ollama.On`, `Ollama.Encrypted` from Task 1.
- Produces:
  - `EmbeddingProvider(string Name, string Label, string? Description, IEmbeddingDriver Driver, bool Encrypted = true)`.
  - `EmbeddingProviderView(..., bool NeedsKey, bool Encrypted)`, so the JSON gets a field `encrypted`; BYOK's entry is `true`.
  - `VaultCatalog.DefaultEmbeddingProvider` returns `EffectiveDefault`.

- [ ] **Step 1: Write the failing tests** in `EmbeddingApiTests`. Configure them with `UseSetting("Kumbu:Embeddings:Ollama:Url", ...)` and a fake handler on `EmbeddingDrivers.HttpClientName("ollama")`, as `A_search_through_a_real_driver_leaves_no_http_client_lines_in_the_log` does.
  - `Ollama_mode_offers_only_internal_and_ollama`: with a `tensorx` provider also configured, `GET /api/embeddings` lists the names `["internal", "ollama"]`. `ollama` has `default: true`, `label: "Ollama"` and `encrypted: false` for `http://ollama.lan:11434`.
  - `Ollama_over_https_is_encrypted`: for `https://relay.example.org` with a token file, `encrypted` is `true`, and requests carry `Authorization: Bearer <token>`.
  - `A_vault_that_chose_an_ignored_provider_follows_ollama`: a vault set to `tensorx` without the Ollama mode is embedded by Ollama with the mode on, so the fake handler sees its text. Its stored choice is still `tensorx` afterwards; read it through the catalogue's meta, not the API.
  - `A_byok_vault_follows_ollama`: the same for a vault on `tensorx-byok`.
  - `Choosing_an_ignored_provider_is_refused`: `PUT` with `tensorx` in the Ollama mode answers as for an unknown provider today.
- [ ] **Step 2: Run them.** Run: `dotnet test --solution Kumbu.slnx --filter FullyQualifiedName~EmbeddingApiTests`. Expected: FAIL.
- [ ] **Step 3: Implement the registry.** `FromOptions` builds from `options.Embeddings.Offered`. The `ollama` entry gets `Encrypted = options.Embeddings.Ollama.Encrypted`.
- [ ] **Step 4: Implement the vault's provider.** In `VaultCatalog.Provider(...)`, with `Ollama.On`, any provider other than `internal` and `ollama` (BYOK included) resolves to `ollama`. The meta stays as it is. The `<summary>` says why: the operator provides embeddings for everyone, ADR 0076.
- [ ] **Step 5: Fill the list's field.** `ListEmbeddingProviders` fills `Encrypted` from the provider.
- [ ] **Step 6: Run the tests again,** then the whole server suite: `dotnet test --solution Kumbu.slnx`. Expected: PASS, apart from the 4 known skips.
- [ ] **Step 7: Commit:** `Make the operator's Ollama the only external embedding provider in the Ollama mode`.

### Task 3: Keep-alive

**Files:**
- Create: `src/Kumbu.Server/Search/OllamaKeepAlive.cs`
- Modify: `src/Kumbu.Server/Program.cs` (register it after `EmbeddingProviders`)
- Test: `tests/Kumbu.Server.Tests/Search/OllamaKeepAliveTests.cs`

**Interfaces:**
- Consumes: `EmbeddingProviders.Get(OllamaOptions.Name)` and `KumbuOptions.Embeddings.Ollama.KeepAlive`.
- Produces:
  - `OllamaKeepAlive : BackgroundService`, constructed as `OllamaKeepAlive(EmbeddingProviders providers, IOptions<KumbuOptions> options, TimeProvider time, ILogger<OllamaKeepAlive> log)`;
  - `internal void Touched()`, which records the time of a request.

**Approach:** The service wraps the `ollama` provider's driver in a small decorator. The decorator calls `Touched()` on every `EmbedAsync` and forwards everything else. `FromOptions` applies it when the mode is on, so every request, search and index alike, postpones the keep-alive.

The loop:
1. Wait until `last + KeepAlive`.
2. If nothing came in between, send `EmbedAsync(["keep-alive"], query: false)` and discard the vectors.
3. On `EmbeddingUnavailableException`, log one warning with its message, then wait a full interval.

The service does nothing when the mode is off or `KeepAlive` is zero.

- [ ] **Step 1: Write the failing tests.** Use a `FakeTimeProvider` and a fake driver that counts its calls and records texts.
  - `Sends_one_request_after_a_quiet_interval`: after 4 min, exactly one call with `["keep-alive"]` and `query == false`.
  - `A_request_in_between_postpones_it`: a request at 3 min means none at 4 min and one at 7 min.
  - `Zero_switches_it_off`: no call after 1 h.
  - `A_failure_waits_a_full_interval`: the driver throws; the next try comes 4 min later, not sooner.
- [ ] **Step 2: Run them.** Run: `dotnet test --solution Kumbu.slnx --filter FullyQualifiedName~OllamaKeepAliveTests`. Expected: FAIL.
- [ ] **Step 3: Implement** `OllamaKeepAlive.cs` and the decorator in the same file, and register the service.
- [ ] **Step 4: Run the tests again.** Expected: PASS.
- [ ] **Step 5: Commit:** `Keep the Ollama model loaded between requests`.

### Task 4: The dialog says when the way is unencrypted

**Files:**
- Modify: `web/src/shell/EmbeddingsDialog.tsx:131`, and the provider type the dialog reads (find it with the LSP from `picked`)
- Test: the dialog's existing test file beside it, or `web/src/shell/EmbeddingsDialog.test.tsx` if there is none

- [ ] **Step 1: Write the failing Vitest tests.**
  - With a picked provider `{ external: true, encrypted: false, label: "Ollama" }`, the warning contains `"It is sent unencrypted over this server's network, and Ollama reads it in order to answer."` and not `"encrypted on the way"`.
  - With `encrypted: true`, the existing sentence stays.
- [ ] **Step 2: Run them.** Run: `pnpm -C web test --run EmbeddingsDialog`. Expected: FAIL.
- [ ] **Step 3: Implement.** Add `encrypted: boolean` to the provider type, and branch the one sentence on it.
- [ ] **Step 4: Run the tests and the build.** Run: `pnpm -C web test --run` and `pnpm -C web build`. Expected: PASS.
- [ ] **Step 5: Commit:** `Say in the embeddings dialog when the way to the provider is unencrypted`.

### Task 5: Documentation and configuration

**Files:**
- Modify: `README.md`
  - Under "External embedding providers", a subsection "Ollama mode": the four variables, http and token rules, the model choice (the 4B can be the better pick for the GPU), BYOK and other providers ignored, vaults that chose them follow Ollama, and the keep-alive with Ollama's `OLLAMA_KEEP_ALIVE` (e.g. Ollama at `24h`, Kumbu² at `23:30:00`).
  - The security paragraph about outside services (about line 100).
  - The configuration list (about line 690): the keys and the four variables.
- Modify: `.env.example`: the four variables, commented out, e.g. `# KUMBU_OLLAMA_URL=http://ollama.lan:11434`, `# KUMBU_OLLAMA_MODEL=4b`.
- Modify: `compose.yaml` beside line 129:
  - `Kumbu__Embeddings__Ollama__Url: ${KUMBU_OLLAMA_URL:-}`
  - `…__Model: ${KUMBU_OLLAMA_MODEL:-8b}`
  - `…__TokenFile: ${KUMBU_OLLAMA_TOKEN_FILE:-}`
  - `…__KeepAlive: ${KUMBU_OLLAMA_KEEP_ALIVE:-00:04:00}`

  An empty `TokenFile` must count as none: bind it so that `""` becomes null, and add a validator test for it in Task 1's file.
- Modify: `docs/security-architecture.md` §5.5: the Ollama mode, plain http in the operator's network, token only over https, the honest dialog. Also the limits paragraph (about line 20).
- Modify: `docs/adr/0076-…`: Status `Accepted`. Modify `docs/adr/README.md`: add the 0076 row.

- [ ] **Step 1: Write the docs and the configuration.**
- [ ] **Step 2: Check the compose file.** Run: `docker compose config >/dev/null`. Expected: no error.
- [ ] **Step 3: Run the full suites.** Run: `dotnet test --solution Kumbu.slnx`, `pnpm -C web test --run`, `pnpm -C web build`. Expected: green.
- [ ] **Step 4: Commit:** `Document the Ollama mode`.

### After the tasks (the maintainer's yes of 2026-12-05)

1. Push the branch and open a pull request.
2. Squash merge only when every check is green.
3. Tag `v1.0.0-pre.1` on the merge commit: `git tag -a v1.0.0-pre.1 -m "Kumbu² 1.0.0-pre.1"` and push it.
4. Deploy staging (`:prerelease`) once the image is built.
5. Add a changelog entry under New in `/SWE/Kumbu/Versions/1.0.0.md`.
6. The Ollama hand test runs on the maintainer's inference box.
