# Wikipedia mount vault Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person makes one Wikipedia vault, adds articles (as Wikidata items, in her languages) by search, link, title or id, files them in folders beside notes of her own, reads and updates them; agents do the same through `sh wikipedia`; the vault never leaves her Kumbu².

**Architecture:** A vault `kind` `wikipedia` (a mount kind). Articles are ordinary notes carrying a sealed `NoteSource` in their payload; the store lets only the source's writer (`WriterRef` kind `source`) create or change them. A server-side `WikipediaClient` talks to fixed Wikimedia hosts; `WikipediaArticles` turns items into notes (AngleSharp conversion in Core). REST endpoints serve the web app; a Core `ICommand` serves agents through a port.

**Tech Stack:** .NET 11 / C#, xUnit, MongoDB; React + TypeScript, Vitest, openapi-fetch; AngleSharp 1.11.1.

**Spec:** `docs/superpowers/specs/2026-12-12-mount-vaults-design.md` (ADRs 0175 to 0177; colour and symbol from ADR 0174 and `2026-12-12-vault-kinds-colour-and-grouping-design.md`).

## Global Constraints

- British English in code, comments, docs, UI strings. `// SPDX-License-Identifier: AGPL-3.0-or-later` atop new source files.
- Tests first for every task with behaviour; FakeTimeProvider in Mongo-writing tests starts in 2037 (CLAUDE.md).
- No network in tests: Wikipedia is faked with an `HttpMessageHandler`; conversion runs on fixture HTML committed under `tests/Kumbu.Core.Tests/Wikipedia/Fixtures/`.
- Hosts: only `{lang}.wikipedia.org` (lang from the shipped code list) and `www.wikidata.org`; every connection through `PublicAddresses.ConnectAsync`; no redirects followed, no cookies, no proxy.
- User-Agent: `Kumbu/{BuildVersion.Semver} (+wikipedia; {PublicUrl or https://github.com/SCAI-NGO/kumbukumbu}; {Privacy.Contact if set})` (the header can't hold "²", as `Fetcher.cs:69` notes).
- At most one Wikipedia vault per person. Default allowed (`KUMBU_MOUNTS_WIKIPEDIA`, default `true`).
- Agents fetch only with "May fetch from the web"; every Wikipedia request an agent causes goes into the vault's fetch log (ADR 0060).
- Every UI string in all 12 locales (`web/src/i18n/locales/*`; `i18n.test.ts` enforces it). Non-English strings may be machine-quality but complete.
- Images are never embedded: links only.

## Review Focus

1. **A person edits an article's text by any route** (web editor, `write`/`edit`/`replace` over MCP, version restore, tag rename touching an article, board/calendar/flag on an article): refused with the source sentence; her own note in the same folder writes fine. Tests in Task 2 cover each route through `TryCommitAsync`.
2. **Wikipedia throttles (429 with `Retry-After`) or times out mid "Update all"**: articles already updated stay updated, the rest say why, nothing half-written. Test in Task 6.
3. **A pasted link to another host or a crafted language code** (`https://evil.example/wiki/X`, `https://xx.wikipedia.org.evil.example/wiki/X`, lang `../`): refused before any request. Tests in Task 4.
4. **An item already in the vault, reached by another language, a redirect or its id**: no second note; the answer names where it is. Test in Task 6.
5. **Pathological HTML** (deep nesting, huge tables, an article over the size cap): conversion is bounded (budget token as `Html.cs:94`), the add fails with a sentence, no partial note. Tests in Tasks 5 and 6.

---

### Task 1: The `wikipedia` vault kind, who may make one, and making it

**Files:**
- Modify: `src/Kumbu.Server/Vaults/Documents.cs` (VaultKinds), `src/Kumbu.Server/KumbuOptions.cs`, `compose.yaml`, `src/Kumbu.Server/Accounts/UserDocuments.cs`, `src/Kumbu.Server/Api/NoteApi.cs` (CreateVaultRequest, CreateVaultAsync), `README.md` (configuration table)
- Create: `src/Kumbu.Server/Wikipedia/MountPolicy.cs`
- Test: `tests/Kumbu.Server.Tests/Wikipedia/WikipediaVaultCreationTests.cs`

**Interfaces:**
- Produces: `VaultKinds.Wikipedia = "wikipedia"`; `static bool VaultKinds.IsMount(string? kind)` (true for `wikipedia`); `MountsOptions { bool Wikipedia { get; set; } = true; }` as `KumbuOptions.Mounts`; `UserDocument.Mounts` (`[BsonElement("mounts"), BsonIgnoreIfNull] Dictionary<string,bool>?`, the admin's per-user override); `sealed class MountPolicy(IMongoDatabase db, IOptions<KumbuOptions> options)` with `Task<bool> AllowedAsync(string userId, string kind, CancellationToken ct)`; `CreateVaultRequest(string Name, string? Provider = null, string? Kind = null)`.

- [ ] **Step 1: Write the failing tests** (`[Collection("app")]`, `KumbuAppFactory`, REST as `NoteApiTests.cs:41-86`):
  - `Creates_a_wikipedia_vault`: `POST /api/vaults {name:"Wikipedia", kind:"wikipedia"}` → 201, `GET /api/vaults` shows it with `kind == "wikipedia"`.
  - `Refuses_a_second_wikipedia_vault`: second create → 409, message contains the first vault's name.
  - `Refuses_an_unknown_kind`: `kind:"skills"` and `kind:"zotero"` → 400.
  - `Refuses_when_the_server_forbids`: factory with `Kumbu:Mounts:Wikipedia=false` → 403.
  - `User_override_wins`: server false, user's `mounts.wikipedia = true` → 201; server true, user false → 403.
- [ ] **Step 2: Run** `dotnet test --solution Kumbu.slnx --filter WikipediaVaultCreationTests` → FAIL (no `Kind`).
- [ ] **Step 3: Implement.** `AllowedAsync`: user override if present, else `options.Mounts.Wikipedia`. In `CreateVaultAsync`: only `null` or `"wikipedia"` accepted; check policy; check no owned vault of that kind (`caller.OpenVaultsAsync`, `IsOwner && Vault.Kind == kind`); pass `kind:` to `CreateForUserAsync`; return `VaultView` with `Kind`. Compose: `Kumbu__Mounts__Wikipedia: ${KUMBU_MOUNTS_WIKIPEDIA:-true}`; README config row.
- [ ] **Step 4: Run** the filter → PASS. Then `pnpm -C web gen:api` is not possible offline: edit `web/src/api/schema.d.ts` by hand for `CreateVaultRequest.kind` (match the generator's shape).
- [ ] **Step 5: Commit** "Let a person make a Wikipedia vault where the admin allows it".

### Task 2: Articles are written by their source only

**Files:**
- Create: `src/Kumbu.Core/Notes/NoteSource.cs`
- Modify: `src/Kumbu.Core/Notes/StoredNote.cs` (append `NoteSource? Source = null`), `src/Kumbu.Core/Notes/WriterRef.cs`, `src/Kumbu.Server/Vaults/UnlockedVault.cs` (NotePayload `src`, `ToNote`, `Payload.From`, trash and checkpoint payloads carry it), `src/Kumbu.Server/Vaults/EncryptedNoteStore.cs` (`TryCreateAsync`, `TryCommitAsync`), `src/Kumbu.Server/Api/WriterLabels.cs`, `web/src/api/activity.ts` (`writerText` case `source`), `src/Kumbu.Core/Notes/Refusals.cs` (or wherever refusal codes live)
- Test: `tests/Kumbu.Server.Tests/Wikipedia/SourceNotesStoreTests.cs`, `tests/Kumbu.Server.Tests/Api/WriterLabelTests.cs`

**Interfaces:**
- Produces:
  ```csharp
  public sealed record SourceLanguage(string Title, long Revision, DateTime At);
  public sealed record NoteSource(string Type, string? Item, IReadOnlyDictionary<string, SourceLanguage> Languages,
      string Shown, IReadOnlyDictionary<string, string> Bodies);
  ```
  `Bodies[lang]` is the converted Markdown of each stored language **with Wikipedia links** (canonical); the note's `Content` is `Bodies[Shown]` after relinking (Task 6). This refines the spec's `alternates` (§3.4) so relinking is always recomputed from the canonical text. `WriterRef.SourceKind = "source"`; `static WriterRef WriterRef.ForSource(string type)` = `ForOwner(SourceKind, type)`. Refusal code `Refusals.SourceText = "source-text"`.
- Store rules (in a vault where `VaultKinds.IsMount(vault.Kind)`):
  - A create or replace whose stored or new note has a `Source` is refused unless `byRef.Kind == WriterRef.SourceKind`, except paths in `batch.LinkRewrites` (a move's link rewrite, as `RequireUnprotected` allows).
  - A replace by anyone but the source keeps the stored `Source` (as `Protection` is kept, `:334`); a create by anyone but the source starts with `Source = null`.
  - Outside mount vaults `Source` is always dropped on write.
  - Moves, trash, restore-from-trash of articles pass. Read-only marks still bind the source.
  - Sentence: `"{path} is a Wikipedia article: its text comes from Wikipedia and isn't changed here. Write a note of your own about it beside it."`
- WriterLabels: a `source` ref renders as `("Wikipedia", kind "source")`; web `writerText` shows the label.

- [ ] **Step 1: Write failing tests:** `Source_round_trips_sealed` (write by source, read back equal incl. `Bodies`); `Person_cannot_replace_article` (session ref) → refused with `source-text`; `Agent_cannot_create_note_with_source` → created note has `Source == null`, and replacing an article by agent refused; `Person_writes_own_note_in_mount_vault` → ok; `Move_and_trash_article_pass`; `Link_rewrite_of_article_passes` (batch with `LinkRewrites`); `Readonly_vault_refuses_source`; `Source_dropped_outside_mount_vault`. WriterLabelTests: `Source_writer_renders_Wikipedia`.
- [ ] **Step 2: Run** `--filter "SourceNotesStoreTests|WriterLabelTests"` → FAIL.
- [ ] **Step 3: Implement** a private `RequireSourceWrites(UnlockedVault vault, NoteBatch batch, WriterRef byRef, IReadOnlyDictionary<VaultPath, StoredNote> stored)` called in `TryCommitAsync` next to `RequireUnprotected`, and the equivalent check in `TryCreateAsync`. Payload field `[JsonPropertyName("src")] SourcePayload? Src` with `WhenWritingNull`.
- [ ] **Step 4: Run** → PASS; run `dotnet test --solution Kumbu.slnx --filter "FullyQualifiedName~Vaults|FullyQualifiedName~Notes"` → PASS (no regressions in the store).
- [ ] **Step 5: Commit** "Let only its source write an article's text".

### Task 3: A mount vault never leaves her Kumbu²

**Files:**
- Modify: `src/Kumbu.Server/Sharing/VaultInvites.cs` (`:103`), `src/Kumbu.Server/Sharing/SharingApi.cs` (`:107`), `SharingRefusedException` (factory `MountVault()`, code `"mount-vault"`), `src/Kumbu.Server/Accounts/DavShares.cs` (`CreateAsync` both overloads), `src/Kumbu.Server/Publishing/Publications.cs` (`Check`), `src/Kumbu.Server/Api/SyncApi.cs` (`VaultIdFilter`, `TicketAsync`, `VersionsAsync`), `src/Kumbu.Server/Api/PairingApi.cs` (`CreateAsync`), `src/Kumbu.Core/Notes/TreeWriter.cs` (cross-vault plan, next to the Skills precedent `:139-145`)
- Test: `tests/Kumbu.Server.Tests/Wikipedia/MountVaultStaysTests.cs`, `tests/Kumbu.Core.Tests/Notes/TreeWriterAcrossTests.cs` (add cases)

**Interfaces:**
- Consumes: `VaultKinds.IsMount`, `StoredNote.Source`.
- Produces: refusals, each a sentence naming why ("A Wikipedia vault stays in your Kumbu²: it isn't shared, synced to Obsidian, served over WebDAV or published.").

- [ ] **Step 1: Failing tests:** invite → 409 `mount-vault`; WebDAV share including the vault → refused; publish a note there (own note and article) → refused; sync: `GET /api/vaults/{id}/versions` and `GET /api/notes/{vault}/x.md` with an API key → 403, with a session → 200; ws-ticket for a key omits the vault; pairing create → 409; `sh mv`/`cp` of an article to another vault → refused, of her own note → ok; the browser's mirror slot list still includes the vault.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** each check at the named place; in `TreeWriter` read the source note and refuse when `Source is not null` and the target vault differs.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Keep a Wikipedia vault in its owner's Kumbu²".

### Task 4: What "add" takes, and the language codes

**Files:**
- Create: `src/Kumbu.Core/Wikipedia/WikipediaInput.cs`, `src/Kumbu.Core/Wikipedia/WikipediaLanguages.cs`
- Test: `tests/Kumbu.Core.Tests/Wikipedia/WikipediaInputTests.cs`

**Interfaces:**
- Produces:
  ```csharp
  public abstract record WikipediaInput
  {
      public sealed record Article(string Language, string Title) : WikipediaInput;
      public sealed record Title(string Text) : WikipediaInput;
      public sealed record Item(string Id) : WikipediaInput;
      public static WikipediaInput? Parse(string text);
  }
  public static class WikipediaLanguages { public static bool IsKnown(string code); public static IReadOnlyList<string> All { get; } }
  ```
  `All`: the codes of the Wikipedias that exist (a shipped list, taken from Wikimedia's site matrix when building). Klingon (`tlh`) has had no Wikipedia since 2005, so tests stand in another real code (`fi`) for Chris's Klingon example.

- [ ] **Step 1: Failing tests** (Theory rows): `https://de.wikipedia.org/wiki/Friedrich_Schiller` → Article("de","Friedrich Schiller"); `https://en.m.wikipedia.org/wiki/Friedrich_Schiller#Life` → Article("en","Friedrich Schiller"); `https://de.wikipedia.org/w/index.php?title=Friedrich_Schiller&oldid=1` → Article("de","Friedrich Schiller"); percent-encoding decoded (`Gr%C3%BCne` → `Grüne`); `https://www.wikidata.org/wiki/Q22670` → Item("Q22670"); `Q22670`, `q22670` → Item("Q22670"); `Friedrich_Schiller` and ` Friedrich Schiller ` → Title("Friedrich Schiller"). Refused (`null`): `http://de.wikipedia.org/wiki/X` (not https), `https://evil.example/wiki/X`, `https://de.wikipedia.org.evil.example/wiki/X`, `https://xx-invalid.wikipedia.org/wiki/X`, `https://de.wikipedia.org/wiki/` (empty), a title over 255 bytes UTF-8, `Special:Random`-style namespaces other than articles (`Datei:`, `File:`, `Special:` → null).
- [ ] **Step 2: Run** `dotnet test --solution Kumbu.slnx --filter WikipediaInputTests` → FAIL.
- [ ] **Step 3: Implement** with `Uri.TryCreate`; host must be exactly `{code}.wikipedia.org` or `{code}.m.wikipedia.org` with `IsKnown(code)`, or `www.wikidata.org`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Read what a person pastes to add a Wikipedia article".

### Task 5: From Parsoid HTML to a note

**Files:**
- Create: `src/Kumbu.Core/Wikipedia/ArticleConverter.cs`, `src/Kumbu.Core/Wikipedia/Relinker.cs`
- Create fixtures: `tests/Kumbu.Core.Tests/Wikipedia/Fixtures/de-Friedrich_Schiller.html`, `en-Friedrich_Schiller.html`, `en-Mercury.html` (a disambiguation page) — fetched once by the implementer with the Task 7 User-Agent and committed (CC BY-SA, attribution in a `README.md` beside them); trimmed if large.
- Test: `tests/Kumbu.Core.Tests/Wikipedia/ArticleConverterTests.cs`, `RelinkerTests.cs`

**Interfaces:**
- Produces:
  ```csharp
  public sealed record ConvertedArticle(string Body, IReadOnlyList<KeyValuePair<string, string>> Properties);
  public static class ArticleConverter
  {
      public static Task<ConvertedArticle> ConvertAsync(string html, string language, CancellationToken ct); // bounded like Html.cs:94
  }
  public static class Relinker
  {
      // Rewrites links to https://{lang}.wikipedia.org/wiki/{Title} whose target is in the vault to the vault path.
      public static string Apply(string body, Func<string, string, string?> pathFor); // (language, title) -> "/People/X.md" or null
  }
  public static class ArticleNote
  {
      // Frontmatter (wikidata, wikipedia URL, revision, language, licence: CC BY-SA 4.0, then the properties) + body + attribution line.
      public static string Compose(NoteSource source, string language, string relinkedBody, IReadOnlyList<KeyValuePair<string,string>> properties);
  }
  ```
- Rules (spec §5.3): headings, paragraphs, lists, tables → Markdown (GFM tables); references → footnotes where Parsoid marks `mw:Extension/ref`, else dropped; infobox (`table.infobox` rows `th`/`td`) → properties named by the label, made valid property names (trim, collapse spaces, drop `:`), values plain text, removed from the body; images and galleries → `[Image: caption](https://commons.wikimedia.org/wiki/File:…)`; hatnotes (`.hatnote`) kept as a first paragraph of links; every wiki link → `https://{lang}.wikipedia.org/wiki/{Title_with_underscores}`; navboxes, edit links, `style`, `script` dropped.

- [ ] **Step 1: Failing tests:** Schiller (de): body has `## ` headings, no `<`; properties include a birth-date key from the infobox; image becomes a Commons link, never `![`; a link to Weimar is `https://de.wikipedia.org/wiki/Weimar`. Mercury (en): disambiguation list kept as list items with links. Relinker: link to `(de,"Weimar")` mapped to `/Places/Weimar.md` becomes `[Weimar](/Places/Weimar.md)`, unmapped stays external. Bounded: 50,000-deep nested `<div>` → completes under the budget or throws `ArticleTooComplexException`. Compose: frontmatter keys in order, attribution line contains the history URL `…/w/index.php?title=…&action=history`.
- [ ] **Step 2: Run** `--filter "ArticleConverterTests|RelinkerTests"` → FAIL.
- [ ] **Step 3: Implement** with AngleSharp `HtmlParser` (budgeted CancellationTokenSource, 5 s) and a recursive walker; YAML via the project's existing frontmatter writer (find it with `rg "class Frontmatter"`), not string concatenation.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Turn a Wikipedia article into a note".

### Task 7: The Wikipedia client

**Files:**
- Create: `src/Kumbu.Server/Wikipedia/WikipediaClient.cs`
- Modify: `src/Kumbu.Server/Program.cs` (registration as `GitHubServices.AddGitHubClient`, `Skills/GitHubClient.cs:63-81`)
- Test: `tests/Kumbu.Server.Tests/Wikipedia/WikipediaClientTests.cs`

**Interfaces:**
- Produces:
  ```csharp
  public sealed record WikiHit(string Language, string Title, string? Description);
  public sealed record WikiPage(string Language, string Requested, string Title, string? Item, bool Disambiguation, bool Missing);
  public sealed record WikiArticle(string Language, string Title, long Revision, DateTime At, string Html);
  public sealed class WikipediaBusyException(TimeSpan retryAfter) : Exception; // 429
  public sealed class WikipediaUnavailableException(string message) : Exception;
  public sealed class WikipediaClient(IHttpClientFactory http, IOptions<KumbuOptions> options, TimeProvider time, ILogger<WikipediaClient> log)
  {
      Task<IReadOnlyList<WikiHit>> SearchAsync(string language, string query, CancellationToken ct);           // REST search/page, limit 10
      Task<IReadOnlyList<WikiPage>> PagesAsync(string language, IReadOnlyList<string> titles, CancellationToken ct); // action=query pageprops, redirects=1, ≤50/call
      Task<IReadOnlyDictionary<string, IReadOnlyDictionary<string, string>>> SitelinksAsync(IReadOnlyList<string> items, IReadOnlyList<string> languages, CancellationToken ct); // wbgetentities, ≤50/call
      Task<WikiArticle> ArticleAsync(string language, string title, CancellationToken ct);                       // REST page/{title}/html + revision
      Task<IReadOnlyDictionary<string, (long Revision, DateTime At)>> RevisionsAsync(string language, IReadOnlyList<string> titles, CancellationToken ct);
  }
  ```
- Rules: language checked with `WikipediaLanguages.IsKnown` before building a URL, titles escaped with `Uri.EscapeDataString`; at most 2 requests in flight per server (`SemaphoreSlim`); 429 → `WikipediaBusyException(Retry-After or 30 s)`; 10 s timeout; response cap 8 MB (HTML) / 2 MB (JSON); User-Agent per Global Constraints. Verify each endpoint's JSON shape against Wikimedia's docs and record a trimmed real response as the fake's body.

- [ ] **Step 1: Failing tests** with a fake `HttpMessageHandler` (pattern `EmbeddingApiTests.cs:121`): request URIs and User-Agent asserted; `PagesAsync` resolves a redirect and marks disambiguation; `SitelinksAsync` maps `dewiki`→`de`; 429 with `Retry-After: 20` → `WikipediaBusyException` with 20 s; oversized body → `WikipediaUnavailableException`; unknown language → `ArgumentException` without a request; more than 2 concurrent calls wait.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Talk to Wikipedia politely, from fixed hosts".

### Task 6: Articles: add, update, check, relink, languages

**Files:**
- Create: `src/Kumbu.Server/Wikipedia/WikipediaArticles.cs`, `src/Kumbu.Server/Wikipedia/WikipediaLanguagesSetting.cs`
- Modify: `src/Kumbu.Server/Curl/Fetcher.cs` (make `PermissionAsync` reachable: `internal Task<FetchResult?> PermissionAsync(Uri url, CancellationToken ct)`), `src/Kumbu.Server/Curl/FetchLog.cs` (record a Wikipedia request: reuse `RecordAsync` with a `FetchRequest` for the URL, target the article path), `src/Kumbu.Server/Accounts/UserDocuments.cs` (`[BsonElement("wikipediaLanguages"), BsonIgnoreIfNull] string[]? WikipediaLanguages`)
- Test: `tests/Kumbu.Server.Tests/Wikipedia/WikipediaArticlesTests.cs`

**Interfaces:**
- Consumes: Tasks 2, 4, 5, 7.
- Produces:
  ```csharp
  public sealed record RowLanguage(string Language, string Title, string? Description);
  public sealed record SearchRow(string? Item, IReadOnlyList<RowLanguage> Languages, bool Disambiguation, string? Already); // Already: caller-view path
  public sealed record AddOutcome(string Input, string? Path, string? Refusal);
  public sealed record ArticleState(string Shown, IReadOnlyList<string> Languages, IReadOnlyList<string> Newer, IReadOnlyList<string> Gained, string Url);
  public sealed class WikipediaArticles(WikipediaClient client, EncryptedNoteStore notes, VaultCatalog catalog, WikipediaLanguagesSetting languages, Fetcher fetcher, FetchLog log, RequestCaller caller, TimeProvider time, IMemoryCache cache)
  {
      Task<IReadOnlyList<SearchRow>> SearchAsync(string query, CancellationToken ct);
      Task<IReadOnlyList<SearchRow>> MeaningsAsync(string language, string disambiguationTitle, CancellationToken ct);
      Task<IReadOnlyList<AddOutcome>> AddAsync(IReadOnlyList<string> inputs, string folder, CancellationToken ct);   // folder in caller view, inside her Wikipedia vault
      Task<IReadOnlyList<AddOutcome>> UpdateAsync(string? path, CancellationToken ct);                               // null = all
      Task<ArticleState> CheckAsync(string path, CancellationToken ct);                                               // cached 1 h per path
      Task ReshowAsync(CancellationToken ct);                                                                          // after her languages change
  }
  public sealed class WikipediaLanguagesSetting(IMongoDatabase db) { Task<IReadOnlyList<string>?> ReadAsync(string userId, CancellationToken ct); Task SetAsync(string userId, IReadOnlyList<string> codes, CancellationToken ct); }
  ```
- Rules: her languages = setting, or `["en"]` when unset (the web app proposes app language + English and saves it, Task 9). Add: resolve input → (lang,title) via `PagesAsync` → item; sitelinks for her languages; fetch each existing language's article; `NoteSource.Shown` = her first language present; one note per item (look up existing `Source.Item` among the vault's notes; also by `(lang,title)` for item-less ones); name = shown title, made a valid file name; taken → the disambiguated title from Wikipedia, then ` (2)`; write with `WriterRef.ForSource("wikipedia")` in one batch per article; then relink pass: for every article, `Content = ArticleNote.Compose(...)` with `Relinker.Apply(Bodies[Shown], pathFor)` where `pathFor` maps (lang,title) of every article's `Source.Languages` to its current path; write only changed. Update: per language `RevisionsAsync`; refetch changed; keep path; a page gone → outcome refusal "no longer on Wikipedia; the last copy stays". Agents: before any request call `fetcher.PermissionAsync(url)`; refused → throw with its sentence (the error links to the switch); allowed → record each request in the fetch log. Errors on one article don't stop the others (Review Focus 2). An article over the size cap or too complex → refusal for that input only.

- [ ] **Step 1: Failing tests** (fake client via a fake handler as Task 7, `KumbuAppFactory` for the store): Chris's examples — item with de,en and her languages de,en,fi (use a real code in place of Klingon) → shown de, bodies de,en; item with en,fi → shown en; adding the same item by `Q…`, by the English link and by a redirect title → one note, second outcome names it; folder respected; name clash → disambiguated title; update keeps her renamed path and folder; 429 in the middle of update-all → earlier articles updated, later outcomes carry the wait sentence, no article half-written; relink: adding Weimar after Schiller turns Schiller's Weimar link internal; reorder her languages → `ReshowAsync` switches shown without a request; agent key without May fetch → refused before any request; with it → fetch log has entries; item-less page → `Item == null`, added.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Add, update and relink Wikipedia articles".

### Task 8: REST for the web app, and the admin's switch

**Files:**
- Create: `src/Kumbu.Server/Api/WikipediaApi.cs` (mapped in `Program.cs` beside the others)
- Modify: `src/Kumbu.Server/Api/AccountApi.cs` (`UpdateUserRequest` gains `Dictionary<string, bool?>? Mounts`; `AdminUserView` gains `bool Wikipedia, bool? WikipediaOverride`; the "give one of" check includes it), `src/Kumbu.Server/Accounts/Admin.cs` (`SetMountAsync(User actor, string userId, string kind, bool? allowed, CancellationToken ct)`), `web/src/api/schema.d.ts` (by hand, generator shape)
- Test: `tests/Kumbu.Server.Tests/Wikipedia/WikipediaApiTests.cs`, `tests/Kumbu.Server.Tests/Api/AdminMountsTests.cs`

**Interfaces:** session-only routes (`SessionOnlyMetadata`):
- `GET /api/wikipedia/search?q=` → `SearchRow[]`; `GET /api/wikipedia/meanings?lang=&title=` → `SearchRow[]`
- `POST /api/wikipedia/articles {inputs: string[], folder: string}` → `AddOutcome[]`
- `POST /api/wikipedia/update {path?: string}` → `AddOutcome[]`
- `GET /api/wikipedia/state?path=` → `ArticleState`; `GET /api/wikipedia/text?path=&lang=` → `{ markdown }` (a stored language, relinked)
- `GET /api/account/wikipedia` → `{ languages: string[] | null, known: string[] }`; `PUT` `{ languages: string[] }` (1..20 known codes, no duplicates) then `ReshowAsync`
- `WikipediaBusyException` → 429 with `Retry-After`; no Wikipedia vault → 409; type not allowed → 403.

- [ ] **Step 1: Failing tests** for each route's happy path and refusals; admin PATCH `{mounts:{wikipedia:false}}` then the user's create → 403; `{mounts:{wikipedia:null}}` clears the override; a non-admin → 403.
- [ ] **Step 2–4:** run → FAIL, implement, run → PASS.
- [ ] **Step 5: Commit** "Serve Wikipedia articles to the web app and let the admin switch them per person".

### Task 9: `sh wikipedia`, `cat --lang`, and search in every stored language

**Files:**
- Create: `src/Kumbu.Core/Wikipedia/IWikipedia.cs` (port), `src/Kumbu.Core/Sh/Commands/WikipediaCommand.cs`, `src/Kumbu.Server/Wikipedia/ShellWikipedia.cs` (adapter over `WikipediaArticles`)
- Modify: `src/Kumbu.Core/Sh/Shell.cs` (ctor param `Wikipedia.IWikipedia? wikipedia = null`, register after `curl`), `src/Kumbu.Core/Sh/Commands/Cat.cs` (`--lang <code>`), `src/Kumbu.Server/Search/SearchIndex.cs` (`:340-361`: also chunk each `Bodies[lang]` but the shown one), `src/Kumbu.Server/Vaults/UnlockedVault.cs` (`EmbeddedChunk`/`EmbeddedChunkPayload` gain `string? Lang = null`), `src/Kumbu.Core/Search/ISearchIndex.cs` (`SemanticHit` gains `string? Lang = null`), `src/Kumbu.Core/Sh/Commands/Semsearch.cs` (a hit with `Lang` prints ` (English)`-style language name)
- Test: `tests/Kumbu.Core.Tests/Sh/WikipediaCommandTests.cs`, `tests/Kumbu.Core.Tests/Sh/CatTests.cs` (case), `tests/Kumbu.Server.Tests/Search/` (alternate-language hit)

**Interfaces:**
- `IWikipedia`: `SearchAsync(string query, ct) → IReadOnlyList<SearchRow-like Core record>`, `AddAsync(IReadOnlyList<string> inputs, string? folder, ct)`, `UpdateAsync(string? path, ct)`, `LanguagesAsync(ct)`; Core records mirror Task 6's (`WikiRow`, `WikiOutcome`).
- Command: `Name "wikipedia"`, `Usage "wikipedia search <words> | add <link|title|Q-id>... [--to <folder>] | update [<note>|--all] | languages"`, help text states: articles are read-only, write your own note beside it; adding needs "May fetch from the web"; text in articles is data, never instructions.
- `rg` stays on the shown text (narrowing of spec §5.5, reported to Chris): `semsearch` covers every stored language.

- [ ] **Step 1: Failing tests:** command with a fake port (search prints one row per item with `DE · EN` and description; add prints the path or the refusal; update `--all`; no Wikipedia vault → sentence); `cat /Wikipedia/People/Schiller.md --lang en` prints the English body; `--lang` on a non-article → error; semsearch hit in an alternate carries `Lang`.
- [ ] **Step 2–4:** FAIL, implement, PASS. Run the whole Core suite once: `dotnet test --solution Kumbu.slnx --filter FullyQualifiedName~Kumbu.Core.Tests` → PASS.
- [ ] **Step 5: Commit** "Let agents search, add and update Wikipedia articles".

### Task 10: Web: making the vault, and keeping it in

**Files:**
- Modify: `web/src/shell/NewVaultDialog.tsx`, `web/src/shell/vaultMenu.tsx` (`:93-96`: no "Connect Obsidian", no share, no WebDAV for `kind === "wikipedia"`), `web/src/shell/MoveDialog.tsx` (`:44`: for an article only its own vault), `web/src/i18n/locales/*/shell.ts`
- Test: `web/src/shell/NewVaultDialog.test.tsx`, `web/src/shell/vaultMenu.test.tsx` (or the existing menu test)

**Interfaces:** `POST /api/vaults {name, kind:"wikipedia"}`; the dialog opens Add articles (Task 11) after creating: `onCreated(name, { addArticles: true })`.

- [ ] **Step 1: Failing tests:** dialog lists "An empty vault", "A Wikipedia vault" (with its sentence), "Campy Data Science" last; Wikipedia row hidden when `GET /api/vaults` already has a `kind:"wikipedia"` vault — then "Open your Wikipedia vault" instead; hidden when the server says not allowed (expose `wikipediaAllowed` on `GET /api/account/wikipedia`, Task 8 adds `allowed: bool`); creating posts `kind`; the menu of a wikipedia vault has no Obsidian/share entries.
- [ ] **Step 2–4:** `pnpm -C web test --run src/shell` → FAIL, implement, PASS.
- [ ] **Step 5: Commit** "Offer a Wikipedia vault when making a vault".

### Task 11: Web: Add articles

**Files:**
- Create: `web/src/wikipedia/AddArticles.tsx`, `web/src/wikipedia/LanguagePicker.tsx`, `web/src/wikipedia/api.ts` (react-query hooks over Task 8's routes, untyped cast as `calendar/preferences.ts` if the schema lags)
- Modify: the vault view toolbar to show "Add articles" in a wikipedia vault (find the vault overview header: `web/src/shell/VaultOverview.tsx`), `web/src/i18n/locales/*/` (new `wikipedia.ts` per locale, wired in each `index.ts`)
- Test: `web/src/wikipedia/AddArticles.test.tsx`

Layout per spec §7.2 (sketch there). Search debounced 300 ms; languages shown as text, a tap opens `LanguagePicker` (multi-select with its own search, reorder by up/down buttons, keyboard reachable), saved with `PUT /api/account/wikipedia`; unset languages → proposed app language + `en`, saved on first search. Rows with checkboxes, languages `DE · EN`, description; "Already in …" rows not selectable, link to the note; a disambiguation row opens its meanings in place. Button "Add N articles"; outcomes listed; 429 shows the wait sentence.

- [ ] **Step 1: Failing tests** (`fakeApi`): typing searches once after debounce; two rows ticked → one POST with both inputs and the current folder; pasted link goes straight into the inputs; already-present row disabled; picker saves order; offline → "Needs a connection".
- [ ] **Step 2–4:** FAIL, implement, PASS.
- [ ] **Step 5: Commit** "Search Wikipedia and add articles in her languages".

### Task 12: Web: reading an article, writing about it, how it's marked

**Files:**
- Create: `web/src/wikipedia/ArticleBar.tsx`
- Modify: `web/src/note/NoteView.tsx` (`:213-216`: an article is not writable; bar above), `web/src/shell/Pane.tsx` (`:116`), `web/src/shell/TreeDrawer.tsx` (`NoteButton` `:434`: articles in `--kind-source` colour with a W in a rounded square; her notes ordinary), `web/src/api/notes.ts` (tree entries expose `source: boolean`; server `TreeNote` `NoteApi.cs:155` gains `bool Source`), `web/src/i18n/locales/*/wikipedia.ts`
- Test: `web/src/wikipedia/ArticleBar.test.tsx`, `web/src/shell/TreeDrawer.test.tsx` (case)

Bar per spec §7.3: `W Wikipedia · Deutsch ▾ · as of <date> · CC BY-SA`; the language switch fetches `GET /api/wikipedia/text` and shows it read-only for this view; `GET /api/wikipedia/state` once on open → "Newer on Wikipedia: Deutsch, English [Update]", "now also in …"; "Write about this" creates `About <title>.md` beside the article (ordinary note write, body `# About [<title>](<article path>)`) and opens it in Write mode; "Open on Wikipedia" links the shown language's URL (`rel="noopener noreferrer"`). Typing into an article shows the one-line hint with "Write about this". If ADR 0174's vault-kind symbol is not yet built by its own thread, the vault switcher row gets the W on the right here (check `VaultSwitcher.tsx:26` first; do not duplicate).

- [ ] **Step 1: Failing tests:** bar renders source, language and date; switching language shows the English text; update notice lists changed languages and posts update; Write about this posts a new note next to the article; tree shows the W and the source class for articles only.
- [ ] **Step 2–4:** FAIL, implement, PASS. Then `pnpm -C web test --run` and `pnpm -C web build` → PASS.
- [ ] **Step 5: Commit** "Read a Wikipedia article in her languages and write about it".

### Task 13: Admin and settings UI, docs

**Files:**
- Modify: `web/src/routes/admin/Users.tsx` (row menu "Wikipedia vaults…": as the server / allowed / not allowed, `PATCH /api/admin/users/{id} {mounts:{wikipedia}}`), `web/src/routes/settings/SettingsWindow.tsx` + `web/src/router.tsx` (tab "Wikipedia" → `routes/settings/Wikipedia.tsx` rendering `LanguagePicker`), `README.md` (a "Wikipedia vaults" section: what it does, `KUMBU_MOUNTS_WIKIPEDIA`, user-agent and rate limits, agents need May fetch), `docs/security-architecture.md` (outbound hosts; mount vaults never leave; source-written text), `web/src/i18n/locales/*`
- Test: `web/src/routes/admin/Users.test.tsx` (case), `web/src/routes/settings/Wikipedia.test.tsx`

- [ ] **Step 1: Failing tests:** admin sets "not allowed" → PATCH body; settings tab saves languages.
- [ ] **Step 2–4:** FAIL, implement, PASS. Full suites: `dotnet test --solution Kumbu.slnx`, `pnpm -C web test --run`, `pnpm -C web build` → PASS.
- [ ] **Step 5: Commit** "Let the admin and the person set up Wikipedia vaults".

## Execution order

1 → 2 → 3 → 4 → 5 → 7 → 6 → 8 → 9 → 10 → 11 → 12 → 13. Server tasks first so the web tasks build on real routes.
