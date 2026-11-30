# Named sources and `sh curl` (preview) Implementation Plan

> **For agentic workers:** execute subagent-driven, task by task, in this session. Steps use checkbox (`- [ ]`) syntax for tracking. Every task: a failing test first, then the code, a review, and the evidence (test output) before it counts as done.

**Goal:** Agents fetch data into the vault with `sh curl`, from sites a person allowed, with that person's keys injected by the server, without the body passing through the model; named sources as notes, with parameters; a fetch log per vault.

**Architecture:** `Kumbu.Core` gets the `curl` command, the source-note reader (placeholders, parameters) and a port `IFetcher`; it has no network. `Kumbu.Server` implements the port: the person's sites (sealed under the curl key, outside MongoDB), the per-app permission, a hand-driven redirect loop on an `HttpClient` whose connections go through `Net/PublicAddresses.cs`, limits, the fetch log. The web app gets Settings → "Fetching from the web", the deep link, the switch per app in Access, and the vault's "Fetch log…".

**Tech Stack:** ASP.NET (.NET 10), MongoDB, xUnit; React 19, TanStack Query, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-30-named-sources-and-curl-design.md` (ADR 0060).

## Global Constraints

- British English everywhere in code, UI and docs; `// SPDX-License-Identifier: AGPL-3.0-or-later` atop new source files.
- Switches: `Kumbu:Curl:Enabled` (`KUMBU_CURL`, default `false`), `Kumbu:Curl:AnyHost` (`KUMBU_CURL_ANY_HOST`, default `false`), `Kumbu:Curl:Key` (`KUMBU_CURL_KEY`), `Kumbu:Curl:KeyFile` (`KUMBU_CURL_KEY_FILE`), limits `Kumbu:Curl:PerHour` (120), `:PerUser` (4), `:Server` (16).
- Bounds, verbatim: HTTPS and GET only; 15 MB after decompression; 30 s per fetch; 64 KB of response headers; 5 redirects; 8 headers per site, 4 KB per value; 500 characters of a non-2xx body in the error; 90 days of log; `curl log --list` at most 200.
- **A header value never appears** in an answer, an error, a command's output, the fetch log or the server's log. Every server test class that touches keys has a test asserting it (as `ByokApiTests.The_key_never_appears_in_answers_or_the_log`).
- Copy, verbatim (§5, §3.4): `curl: <host> isn't among the sites you let your agents fetch from. Allow it: <link>`; `curl is switched off on this server`; `This app may not fetch from the web. Allow it: <link>`; `Your saved sites can't be opened on this server any more; add them again`; section "Fetching from the web", list "Sites your agents may fetch from", field "Key or token (optional)", disclosure "Change how it's sent", switch "Let my agents fetch from any public site (without a key)", window "Fetch log…", preview line "**Preview.** Tell us what you use it for" linking `https://github.com/SCAI-NGO/kumbukumbu/issues`.
- Accessibility is an acceptance criterion (spec §6.4).
- `dotnet test --solution Kumbu.slnx` and `pnpm -C web test --run` stay green after every task.

## Review Focus

- **SSRF:** a private address after DNS, an IPv4-in-IPv6 form, a redirect to `http://` or to `169.254.169.254`, a redirect to a host with another site's key: each must be refused or sent the right headers only (Task 5).
- **A placeholder value with `/`, `?`, `#`, `@`, `%2F`** must never change host or path (Task 2).
- **A shared vault:** a member's agent runs the owner's source with the member's own sites; another member sees only their own log entries (Tasks 3, 7).
- **Remote content as instructions:** `-o` to a `.md` or into a skill folder is refused (Task 3).
- **The curl key changes** (new container without the volume): the sites don't open, the settings say so, nothing is fetched with half-opened data (Task 4).

---

### Task 1: Options and the curl key

**Files:**
- Modify: `src/Kumbu.Server/KumbuOptions.cs` (`CurlOptions`, bound as `Kumbu:Curl`), `src/Kumbu.Server/KumbuOptionsValidator.cs` (limits > 0; `Key` 32 bytes base64 if given; not both `Key` and `KeyFile`), README configuration list.
- Create: `src/Kumbu.Server/Curl/CurlKey.cs` — loads the key from `Key`, else `KeyFile`, else makes `/data/curl.key` (0600) once and logs it; `Derive(userId, label)`.
- Test: `tests/Kumbu.Server.Tests/Curl/CurlKeyTests.cs`

- [ ] **Step 1: Failing tests:** `Key_from_option`, `Key_from_file`, `Made_once_and_kept` (second start reads the same bytes; mode 0600 on Linux), `Validator_refuses_short_key_and_both_sources`, `Per_user_keys_differ`.
- [ ] **Step 2:** `dotnet test --solution Kumbu.slnx --filter CurlKeyTests` fails.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass, full suite green.
- [ ] **Step 5:** Commit "Add the curl switches and the server's curl key".

### Task 2: Source notes and placeholders (Core)

**Files:**
- Create: `src/Kumbu.Core/Curl/SourceNote.cs` (parse `type: source`, `url`, `target`, `format`, `params:` with the queries' parameter parser), `src/Kumbu.Core/Curl/UrlTemplate.cs` (placeholders only as a whole query value or a whole path segment; bind values with `Uri.EscapeDataString`), `src/Kumbu.Core/Curl/Sources.cs` (list `type: source` notes; resolve by path or unique file name, ignoring case, as `QueryCommand` does).
- Test: `tests/Kumbu.Core.Tests/Curl/UrlTemplateTests.cs`, `SourceNoteTests.cs`

- [ ] **Step 1: Failing tests:** placeholders in host, scheme, port, user info, query key or half a segment refused; undeclared and unused parameters reported; `{from}` bound with `a/b?c#d@e%2F` stays one encoded value; types checked as for queries (number, date, options); a default used; `http://` refused; resolution by unique name, ambiguity and absence reported.
- [ ] **Step 2:** Fails. **Step 3:** Implement, reusing the queries' `params:` code rather than copying it. **Step 4:** Pass.
- [ ] **Step 5:** Commit "Read named sources and bind their parameters safely".

### Task 3: `curl` in sh, against a fake fetcher

**Files:**
- Create: `src/Kumbu.Core/Curl/IFetcher.cs` (`FetchAsync(FetchRequest(url, sourcePath?, vault?, target?), ct)` → `FetchResult` with status, bytes or a refusal code and its message), `src/Kumbu.Core/Sh/Commands/CurlCommand.cs` (`ls`, `inspect`, fetch with `--param`, `-o`, `-o -`, `log` delegated to `IFetchLog`), `src/Kumbu.Core/Curl/IFetchLog.cs`.
- Modify: `src/Kumbu.Core/Sh/Shell.cs` (register beside the writing commands with an optional `IFetcher`; without one, `curl is switched off on this server`; refused by name on a checkpoint), `src/Kumbu.Core/Sh/Manual.cs` (help).
- Test: `tests/Kumbu.Core.Tests/Sh/CurlCommandTests.cs` with `FakeFetcher`.

- [ ] **Step 1: Failing tests:** `-o` writes an attachment and prints one line (path, status, size, type, version) with no body; alone with a `target` writes there; in a pipeline writes nothing and passes the body; binary body without `-o` refused; `.md` target and skill folder (`SkillPaths.IsInSkillFolder`) refused; no write right refused; identical bytes → "unchanged", no version; existing target overwritten at its current version, one retry on conflict; non-2xx writes nothing and shows at most 500 characters; the refusal messages with their links pass through; `help curl` names the preview and least privilege.
- [ ] **Step 2–4:** Fail, implement (writes through `AttachmentWriter`, format by file name as uploads), pass.
- [ ] **Step 5:** Commit "Add sh curl, which fetches into the vault without the model".

### Task 4: Sites, sealed, and the API

**Files:**
- Create: `src/Kumbu.Server/Curl/FetchSites.cs` (the sites document on `UserDocument`, sealed with `CurlKey` per user, AD `fetch-sites:{userId}`; matching: exact before wildcard, longer suffix, longest prefix; host and header validation of spec §3.1), `src/Kumbu.Server/Api/FetchSitesApi.cs` (`GET/POST/PUT/DELETE /api/account/fetch-sites`, session only; answers names, prefixes, last four; the any-host flag where allowed).
- Modify: `src/Kumbu.Server/Accounts/UserDocuments.cs` (field), `web/src/api/schema.d.ts`.
- Test: `tests/Kumbu.Server.Tests/Curl/FetchSitesTests.cs`, `tests/Kumbu.Server.Tests/Api/FetchSitesApiTests.cs`

- [ ] **Step 1: Failing tests:** matching table (apex vs wildcard, depth, ports, prefixes, most specific wins); host rules (IP literal, `*`, middle wildcard, punycode); header rules (forbidden names, CR/LF, 8 and 4 KB); write-only (`The_values_never_appear_in_answers_or_the_log`); a different curl key → the settings' message and no sites; API refused for API keys and connections; only with `KUMBU_CURL`.
- [ ] **Step 2–4.** **Step 5:** Commit "Keep a person's fetch sites, sealed under the curl key".

### Task 5: The fetcher

**Files:**
- Create: `src/Kumbu.Server/Curl/Fetcher.cs` (implements `IFetcher`: switch, per-app permission, sites, own `HttpClient` "curl" with `AllowAutoRedirect = false`, `UseCookies = false`, `UseProxy = false`, `ConnectCallback` via `PublicAddresses`; redirect loop, each hop a new decision with its own site's headers; streaming with the 15 MB cap after decompression; 30 s; rate limits per person and server; content sniffing; refusal codes).
- Modify: `src/Kumbu.Server/Net/PublicAddresses.cs` (try every public address in order before giving up), `Program.cs` (registration; `IFetcher` into the MCP shell only when the switch is on).
- Test: `tests/Kumbu.Server.Tests/Curl/FetcherTests.cs` with a local TLS test server and a test resolver behind `PublicAddresses`.

- [ ] **Step 1: Failing tests:** host not allowed → refusal with the pre-filled link; private and IPv4-mapped addresses after DNS refused; `http` and other methods impossible; redirect: to `http`, to a private address, to a host not allowed, 6th hop: refused and logged; to another allowed site: that site's headers only, the first site's never; key in headers only, URL with user info refused; 15 MB and a gzip bomb cut; 30 s; rate limit; app without the permission → its message and link; any-host only with both switches, without keys; `PublicAddresses` falls through to the next public address.
- [ ] **Step 2–4.** **Step 5:** Commit "Fetch through the server, only where a person allowed".

### Task 6: "May fetch from the web" per app

**Files:**
- Modify: `src/Kumbu.Server/Accounts/ApiKeys.cs`, `src/Kumbu.Server/Accounts/Connections.cs` (a plain `MayFetch` flag on the record, default false; never for devices or WebDAV), the Access API (toggle), `web/src/routes/Keys.tsx`, `web/src/routes/Connections.tsx`, `web/src/routes/Consent.tsx` (the switch, off), `web/src/routes/NewKeyDialog.tsx`.
- Test: server `Api/MayFetchTests.cs`; web `Keys.test.tsx`, `Connections.test.tsx`, `Consent.test.tsx`.

- [ ] **Step 1: Failing tests:** off by default; toggled without reconnecting; a device key can't get it; the session may always fetch; the Access row is the refusal's link target (anchor per row).
- [ ] **Step 2–4.** **Step 5:** Commit "Let a person choose which apps may fetch from the web".

### Task 7: The fetch log

**Files:**
- Create: `src/Kumbu.Server/Curl/FetchLog.cs` (collection `fetches`, clear fields and sealed details per spec §7, TTL index 90 days, summary and list, visibility by role), `src/Kumbu.Server/Api/FetchLogApi.cs` (`GET /api/vaults/{id}/fetches`; usage per site in the sites' answer).
- Modify: `src/Kumbu.Server/Accounts/Deletion.cs` (redact in the deletion's transaction; a deleted vault's entries go with it), `Fetcher.cs` (log every attempt, refusals included).
- Test: `tests/Kumbu.Server.Tests/Curl/FetchLogTests.cs`, an added case in the deletion tests.

- [ ] **Step 1: Failing tests:** an entry per attempt with its code; no query string stored; owner and maintainer see all, member own; usage counts over vaults; TTL index exists; account deletion → `redacted`, no user id, counts unchanged; `curl log` summary and `--list` (via `IFetchLog`).
- [ ] **Step 2–4.** **Step 5:** Commit "Log every fetch for audit, and redact deleted people".

### Task 8: Settings → "Fetching from the web"

**Files:**
- Create: `web/src/routes/settings/Fetching.tsx` (+ test), route `/settings/fetching` in `web/src/router.tsx`, entry in `SettingsWindow.tsx` (only with the switch), `web/src/api/fetchSites.ts`.
- Test: `web/src/routes/settings/Fetching.test.tsx`

- [ ] **Step 1: Failing tests:** list with masked keys and usage lines; add form (hosts, prefixes, label, token as Bearer); "Change how it's sent" with several headers; resolved example masked; wildcard hint; `?add=&path=` pre-fills and saves nothing by itself, bad values ignored; remove asks once; any-host switch only when offered; the unopenable-sites message; queries by role and label.
- [ ] **Step 2–4.** **Step 5:** Commit "Let people choose the sites their agents may fetch from".

### Task 9: The vault's "Fetch log…"

**Files:**
- Modify: the vault's ⋯ menu (`web/src/shell/TreeDrawer.tsx` and its desktop sibling, where "Search by meaning…" is), create `web/src/windows/FetchLogWindow.tsx` (+ test).

- [ ] **Step 1: Failing tests:** summary over 1, 7, 90 days as a radio group; list as a real table; a member sees only their own; "deleted user".
- [ ] **Step 2–4.** **Step 5:** Commit "Show a vault's fetch log".

### Task 10: Docs

- [ ] `docs/security-architecture.md`: a section for `curl` (where the server connects, redirects, limits, what the agent controls, the curl key and **that the operator with database and key can read the keys, fixed in 1.0.0**, the log and redaction); the threat table's rows (stolen API key with "May fetch"; operator).
- [ ] README: the feature as a preview, its switches, the curl key and its volume, the honest sentence on the operator.
- [ ] Commit "Document sh curl and what it trusts".

### Task 11: Hand test and changelog

- [ ] A hand-test list in Kumbu² (`/SWE/Kumbu/Tests/`): numbered steps for the deep link from a refusal, a Grafana-like source with `from`/`to`, a shared vault with two members, the log.
- [ ] After the merge: the entry in `/SWE/Kumbu/Versions/0.8.0.md` under New, with the operator sentence and the 1.0.0 promise.
