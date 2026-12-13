# External notes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Wikipedia articles become external notes that can live in any vault: shareable, publishable, movable and copyable to other vaults, readable in each reader's language. Agents reach them through one `external` command. The Wikipedia vault kind and its prohibitions go.

**Architecture:** This is a rebuild on the merged pilot (`a45597c3`), not a revert. The store's source rule (ADR 0176) moves from "in a mount vault" to "on a note with a source", in every vault. `WikipediaArticles` works on the vault of the folder it is given, not on "her Wikipedia vault". Stored languages come from the members of the vault. The main language is set by a maintainer, and the language each person reads in is her own view. Clients without per-file read-only (an API key on the REST sync routes, WebDAV) don't see external notes, through the store's existing "hidden from this caller" path (ADR 0148's mechanism). The web app gets one "Add from…" dialog and per-reader language rules.

**Tech Stack:** .NET 11 / C#, xUnit v3, MongoDB; React + TypeScript, Vitest, openapi-fetch; `uv` for the language-list script.

**Spec:** `docs/superpowers/specs/2026-12-13-external-notes-design.md` (ADRs 0188–0190). It revises `docs/superpowers/specs/2026-12-12-mount-vaults-design.md`, which still holds for everything the new spec doesn't change (client, converter, update, relink, the reading bar).

## Global Constraints

- British English in code, comments, docs and UI strings. New source files start with `// SPDX-License-Identifier: AGPL-3.0-or-later`.
- Every UI string goes into all 12 locales (`web/src/i18n/locales/*`; `i18n.test.ts` enforces this).
- Tests come first. A `FakeTimeProvider` in a Mongo-writing test starts in 2037. No network: Wikipedia is faked (`tests/Kumbu.Server.Tests/Wikipedia/FakeWikipediaWorld.cs`).
- Server test runs in this container: `/home/user/bin/run-server-tests.sh <ClassFilter>...` (docker, `sdk:11.0-resolute`, mongo `rs0`). Build on the host first.
- Source type string: `"wikipedia"`, as `NoteSources.Wikipedia` in `Kumbu.Core.Notes`. `VaultKinds.Wikipedia` goes. `VaultKinds.IsMount` stays, returning false for every kind until WebDAV mounts exist.
- Rights: add and update need **write**. The main language needs **maintain**. Everything else is as for any note.
- Stored languages: the union of the accepted members' ordered lists (owner and members of every role, readers included; invitations excluded). The cap is **10**. The main language always counts; after it, each member's first language in turn, then each member's second, and so on. The main language is never dropped.
- Server switch: `KUMBU_WIKIPEDIA` → `Kumbu:Wikipedia:Enabled`, default `true`. There is no per-person override. It is independent of `KUMBU_CURL`.
- Agents: no "May fetch from the web", no `KUMBU_CURL` check, no fetch-log entries. They have their own limiter, a keyed `FetchLimits` registered as `"external"` with curl's defaults (120 an hour, 2 at once), and its refusal outcome is `rate_limited`. The server-wide 429 hold stays.
- The hosts stay fixed (`{lang}.wikipedia.org`, `www.wikidata.org`), as the pilot's client has them.
- Sentences are fixed as written in this plan. Where the plan gives none, follow the pilot's tone: plain, naming what happened and what to do next.

## Review Focus

1. **A forged source.** A note created by anyone but the source that carries a `Source` record, other than a verified copy of an existing external note the caller can read, must be stored without it. Test in Task 1 (`Create_with_forged_source_is_plain_note`).
2. **An Obsidian device writes to an article's path.** A `PUT /api/notes/...` with an API key to the path of an external note must be refused with no conflict copy, and the article must not change. The same holds for WebDAV `PUT` and `MOVE` onto it. Tests in Task 4.
3. **A member leaves a shared vault, or eleven members read eleven languages.** The next update drops the leaver's languages but keeps the main language, and stores exactly 10 languages in the stated order. Tests in Task 3.
4. **An agent in a shared vault without "trust people".** Its add must become a proposal, never a direct write. A reader can't approve it, because approval needs write. Tests in Task 6.
5. **`KUMBU_WIKIPEDIA=false`.** Articles still open and read (bar, attribution, Open on Wikipedia). Update refuses with the sentence, and "Add from…" and `external add` are gone. Tests in Tasks 2, 5 and 9.

---

### Task 1: The source rule per note, in every vault; copies across vaults

**Files:**
- Modify: `src/Kumbu.Core/Notes/NoteSource.cs` (add `static class NoteSources { public const string Wikipedia = "wikipedia"; public static string Name(string type) }`, giving "Wikipedia" for `wikipedia` and the type itself otherwise), `src/Kumbu.Core/Notes/NoteBatch.cs`, `src/Kumbu.Core/Notes/TreeWriter.cs`, `src/Kumbu.Core/Notes/INoteReader.cs` or `INoteStore` (the duplicate lookup), `src/Kumbu.Core/Notes/Refusals.cs`, `src/Kumbu.Server/Vaults/EncryptedNoteStore.cs` (`RequireSourceWrites`, `SourceAfter`, `RelinkIfArticlesAsync`, `SourceName`), and the trash-restore command or route that restores many notes (find it with `rg "Restores.Add"`).
- Test: `tests/Kumbu.Server.Tests/Wikipedia/SourceNotesStoreTests.cs` (rework it: ordinary and shared vaults instead of a Wikipedia vault), `tests/Kumbu.Core.Tests/Notes/TreeWriterTests.cs` (or the existing cp/mv test file).

**Interfaces:**
- Produces:
  - `NoteBatch.SourceCopies`: `Dictionary<VaultPath, VaultPath>` mapping a create's path to the path it was copied from. Only `TreeWriter` adds to it, and a store copies it when it translates paths.
  - `INoteStore.SourceItemAsync(string vault, string type, string item, CancellationToken ct) → Task<VaultPath?>`: the path of the external note of that item in that vault, hidden ones included. The default interface implementation returns null.
  - `Refusals.SourceCopy(string type)`: "{Name} article is already in this vault; a copy here would be the same article twice."
  - `EncryptedNoteStore.RelinkArticles` becomes `Func<string vaultId, CancellationToken, Task>?`.
- Removes: `Refusals.MountVault`, `MountStays`, `ArticleStays`, `ArticleCopy` (Task 2 removes their remaining callers; this task may leave them until then).

- [ ] **Step 1: Write the failing tests.**
  - `Source_rule_holds_in_ordinary_vault`: seed an external note (source writer) in an ordinary vault. Writes by the owner through each route (replace, move with other text, restore with other text) are refused with code `source-text`. A plain move and the trash pass.
  - `Source_rule_holds_in_shared_vault_for_member`: the same as a member with write.
  - `Create_with_forged_source_is_plain_note`: a non-source `Creates` entry carrying `Source` and no `SourceCopies` entry → it is stored with `Source == null`.
  - `Copy_to_other_vault_keeps_source`: `cp /A/Schiller.md /B/` → the note in B has the same `Source` and content, and B's writes to it by the owner are refused.
  - `Copy_within_vault_refused`: `cp /A/Schiller.md /A/Other/` → refused, code `source-copy`, with the sentence above.
  - `Move_to_other_vault_keeps_source`: `mv /A/Schiller.md /B/` → B holds it with its source; A no longer does.
  - `Folder_copy_skips_duplicates_and_reports`: B already holds Q22670. Copying folder `/A/Thinkers` (Schiller Q22670 and Rand Q132524) to B copies Rand, skips Schiller, and the message names "/A/Thinkers/Friedrich Schiller.md (already in /B/Friedrich Schiller.md)".
  - `Restore_from_trash_skips_duplicate`: an article is trashed in A, the same item is added again to A, then the trashed one is restored → it is skipped and reported, and the rest of the restore goes through.
  - `Relink_after_trash_runs_for_that_vault`: trash an article that another article links to → the linking article's link turns to Wikipedia's URL. This works in an ordinary vault.
- [ ] **Step 2: Run** `run-server-tests.sh SourceNotesStoreTests` and the Core tree tests → FAIL.
- [ ] **Step 3: Implement.**
  - In the store, drop the `VaultKinds.IsMount` gates.
  - `SourceAfter(by, stored, given, verifiedCopy)` gives: the given source for the source writer; the copied note's source for a create listed in `SourceCopies`, whose origin the caller can read and whose content and `Source` equal the origin's; the stored source otherwise; null for any other create. It is checked inside `TryCommitAsync` against the origin as stored now.
  - `TreeWriter`: `cp`/`mv` across vaults carry `Source` on the create and add the `SourceCopies` entry. `cp` within the same vault refuses an external note. A bulk copy, move or restore uses `SourceItemAsync` on the target vault, skips the duplicates and names them in the message.
  - Relink callback: the store passes the vault id of the trashed or restored article.
- [ ] **Step 4: Run** the same filters → PASS. Then run `Kumbu.Core.Tests` whole, since it is fast.
- [ ] **Step 5: Commit** "Keep an article's text its source's in every vault, and let it be copied to other vaults".

### Task 2: No Wikipedia vault kind; articles go to any folder she may write; `KUMBU_WIKIPEDIA`

**Files:**
- Delete:
  - `src/Kumbu.Server/Wikipedia/MountPolicy.cs`
  - `tests/Kumbu.Server.Tests/Wikipedia/WikipediaVaultCreationTests.cs`
  - `tests/Kumbu.Server.Tests/Wikipedia/MountVaultStaysTests.cs`
  - `tests/Kumbu.Server.Tests/Api/AdminMountsTests.cs`
- Modify:
  - `src/Kumbu.Server/Vaults/Documents.cs` (`VaultKinds`)
  - `src/Kumbu.Server/KumbuOptions.cs` (`Mounts` → `Wikipedia { bool Enabled = true }`)
  - `compose.yaml` (`Kumbu__Wikipedia__Enabled: ${KUMBU_WIKIPEDIA:-true}`)
  - `README.md` (config row)
  - `src/Kumbu.Server/Accounts/UserDocuments.cs` (drop `Mounts`; leave the Bson element ignored on read, since there is no migration because nothing was released, but old dev data must still load: `[BsonIgnoreExtraElements]` is already on, so check it)
  - `Admin.cs`, `AccountApi.cs` (drop the per-user mount switch)
  - `NoteApi.cs` (create-vault refuses `kind: "wikipedia"` as an unknown kind)
  - `VaultInvites.cs`, `SharingApi.cs`, `DavShares.cs`, `PairingApi.cs`, `Publications.cs`, `SyncApi.cs` (`VaultIdFilter` mount refusal), `MirrorSlotsApi.cs` (`canWrite` without the mount term): remove the "never leaves" refusals
  - `src/Kumbu.Server/Wikipedia/WikipediaArticles.cs`, `src/Kumbu.Server/Api/WikipediaApi.cs`
  - `src/Kumbu.Server/Program.cs`
  - `docs/security-architecture.md` (the mount-vault paragraph → external notes)
- Test:
  - `tests/Kumbu.Server.Tests/Wikipedia/WikipediaArticlesTests.cs` and `WikipediaApiTests.cs` (rework them for any vault)
  - new `tests/Kumbu.Server.Tests/Wikipedia/ExternalNotesTravelTests.cs`

**Interfaces:**
- Consumes: Task 1's `NoteSources`, and `RelinkArticles(vaultId, ct)`.
- Produces:
  - `WikipediaArticles.AddAsync(IReadOnlyList<string> inputs, string folder, CancellationToken ct)`. The folder is required: any folder or vault root of a vault the caller may write.
  - `SearchAsync(string query, string? folder, ct)` and `MeaningsAsync(lang, title, string? folder, ct)`, where `folder` decides "Already in" (its vault).
  - `UpdateAsync(string? path, string? folder, ct)`: one article, or every article under the folder.
  - `RelinkAsync(string vaultId, ct)`.
  - `WikipediaRefusedException` codes: `not-a-folder`, `not-an-article`, `read-only`, `changed-meanwhile`, `switched-off`.
  - REST: `POST /api/wikipedia/articles {inputs, folder}`, where `folder` is required; `POST /api/wikipedia/update {path?, folder?}`; `GET /api/wikipedia/search?q&folder`; `GET /api/account/wikipedia` returns `{languages, all, offered}`, with `offered` set from `KUMBU_WIKIPEDIA`.
  - The switched-off sentence: "Wikipedia is switched off on this server; articles stay readable but can't be added or updated."

- [ ] **Step 1: Write the failing tests.**
  - `Adds_to_folder_of_ordinary_vault`.
  - `Adds_to_shared_vault_as_member_with_write`.
  - `Reader_cannot_add` (403, `read-only`).
  - `Same_item_in_two_vaults_is_allowed`.
  - `Already_in_names_path_in_that_vault`.
  - `Switched_off_refuses_add_and_update_but_text_and_state_read`. With `Kumbu:Wikipedia:Enabled=false`, add and update give 403 `switched-off`, while `/wikipedia/text` and `/wikipedia/state` answer from what is stored.
  - `Curl_off_changes_nothing_for_sessions`.
  - Travel: `Vault_with_articles_can_be_shared`, `published` (an article publishes, and its attribution line is in the published page), `served_by_dav_share` (the share is created; Task 4 hides the articles), `pairing_works`.
  - `Create_vault_with_kind_wikipedia_is_400`.
- [ ] **Step 2: Run** `run-server-tests.sh WikipediaArticlesTests WikipediaApiTests ExternalNotesTravelTests` → FAIL.
- [ ] **Step 3: Implement.**
  - Remove `VaultAsync`/`RequireVaultAsync` ("her vault"). Resolve the vault from the folder via `caller.OpenVaultsAsync` and the path's first segment. `RequireWritable` stays.
  - `ArticlesAsync(vault)` stays per vault.
  - Every `VaultKinds.Wikipedia` becomes `NoteSources.Wikipedia`.
  - `WikipediaApi`'s `RequireAllowedAsync` becomes the server switch alone, on add, update, search and meanings.
  - `Program.cs`: drop `MountPolicy`, and wire `RelinkArticles = (vaultId, ct) => …RelinkAsync(vaultId, ct)`.
- [ ] **Step 4: Run** the filters → PASS. Then grep `rg -n "IsMount|MountPolicy|VaultKinds.Wikipedia|MountVault|MountStays" src tests`: only `VaultKinds.IsMount`'s definition and its WebDAV-to-be callers remain.
- [ ] **Step 5: Commit** "Add Wikipedia articles to any folder she may write, without a vault of their own".

### Task 3: Languages from the vault's members; the main language; each reader's view

**Files:**
- Modify: `src/Kumbu.Server/Wikipedia/WikipediaArticles.cs`; `src/Kumbu.Server/Api/WikipediaApi.cs`; a new `src/Kumbu.Server/Wikipedia/VaultLanguages.cs`; `src/Kumbu.Server/Sharing/Memberships.cs` (only if no "accepted members of a vault" query exists; look for one first).
- Test: `tests/Kumbu.Server.Tests/Wikipedia/VaultLanguagesTests.cs`, plus additions to `WikipediaArticlesTests.cs`.

**Interfaces:**
- Produces:
  - `sealed class VaultLanguages(IMongoDatabase db, WikipediaLanguagesSetting setting)`, with `Task<IReadOnlyList<string>> ForAsync(string vaultId, string ownerId, string? main, CancellationToken ct)`. It returns the capped union in the constraint's order (main first, then round-robin over the members' lists, the owner first and then the members by joining date). A member without a list counts as `["en"]`.
  - `const int MaxStored = 10`.
  - `WikipediaArticles.SetMainAsync(string path, string language, CancellationToken ct)`: needs maintain (`VaultAccess.Level >= AccessLevel.Maintain`, else `read-only` with "Only maintainers set the main language."). The language must be stored. It recomposes from `Bodies` without a fetch, as one source write (a history version), then relinks.
  - `ArticleState` gains `Main` (string), `View` (the caller's first stored language) and `MayMain` (bool). `Shown` is renamed to `Main` everywhere.
  - REST: `POST /api/wikipedia/main {path, language}`.
- Removes: `ReshowAsync`, and the relink on `PUT /api/account/wikipedia` (her order is only her view now).

- [ ] **Step 1: Write the failing tests.**
  - `Union_of_members_on_add`: owner `[de,en]`, member `[en,fr]` → stores de, en, fr. The main language is the adder's first language the item has.
  - `Reader_counts_invitation_does_not`.
  - `Joining_member_language_fetched_at_next_update`.
  - `Leaving_member_language_dropped_main_kept`: the main language is fr, the fr reader leaves, update → fr stays.
  - `Cap_is_ten_in_round_robin_order`: 6 members with 3 languages each, in known orders → exactly the expected 10.
  - `SetMain_needs_maintain`.
  - `SetMain_recomposes_without_fetch`: the fake world counts requests, and the count stays the same; one new history version; content in the new language.
  - `State_view_is_callers_first_stored`.
  - `Reordering_own_languages_writes_nothing`.
- [ ] **Step 2: Run** `run-server-tests.sh VaultLanguagesTests WikipediaArticlesTests` → FAIL.
- [ ] **Step 3: Implement.** Add and update ask Wikipedia for `VaultLanguages.ForAsync(…)` instead of the caller's own list. Update keeps the stored languages that are still in the union and the main language, and drops the others. `Pick` for the main language on add uses the adder's own order.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Store an article in its vault's languages and let a maintainer set its main language".

### Task 4: Clients without per-file read-only don't see external notes

**Files:**
- Modify:
  - `src/Kumbu.Server/Vaults/EncryptedNoteStore.cs` (new init property `HidesExternal`; `Hides`/`HiddenIn` take the note's `Source` into account; a hidden-external refusal sentence)
  - `src/Kumbu.Server/Program.cs` (set it for the request's store when the caller is an API key on an `/api/` route, and for every WebDAV request. Not for `/mcp`, not for sessions)
  - the WebDAV store construction (find it under `src/Kumbu.Server/Dav/`)
  - `src/Kumbu.Server/Api/SyncApi.cs` (the ticket no longer skips vaults)
  - `src/Kumbu.Core/Notes/Refusals.cs`
- Test: `tests/Kumbu.Server.Tests/Wikipedia/ExternalNotesHiddenTests.cs`

**Interfaces:**
- Produces:
  - `Refusals.ExternalHidden = "external-note"`.
  - The sentence: "{path} is an external note (from {Name}); this client doesn't show external notes, so it can't be written here."
  - A hidden external note reads as absent: listings, `versions`, reads (404) and search all leave it out.

- [ ] **Step 1: Write the failing tests.**
  - `Api_key_lists_and_versions_leave_out_articles`.
  - `Api_key_read_of_article_is_404`.
  - `Api_key_put_to_article_path_refused_no_conflict_copy`: 403 with code `external-note`; the article is unchanged, and no `… (conflict).md` note exists.
  - `Api_key_move_onto_or_from_article_refused`.
  - `Dav_propfind_leaves_out_and_put_refused`.
  - `Session_sees_articles`.
  - `Mcp_agent_reads_article_via_sh`: `cat` works for an agent key through `/mcp`.
- [ ] **Step 2: Run** `run-server-tests.sh ExternalNotesHiddenTests` → FAIL.
- [ ] **Step 3: Implement**, reusing the hidden-path flow of ADR 0148 so that every route the store guards is covered once.
- [ ] **Step 4: Run** → PASS. Then run `SyncApiTests` and the Dav test classes (`rg -l "class Dav.*Tests" tests`).
- [ ] **Step 5: Commit** "Leave external notes out for Obsidian and WebDAV, which can't keep them read-only".

### Task 5: `external`, the agents' one command

**Files:**
- Delete:
  - `src/Kumbu.Core/Sh/Commands/WikipediaCommand.cs`
  - `src/Kumbu.Core/Wikipedia/IWikipedia.cs`
  - `src/Kumbu.Server/Wikipedia/ShellWikipedia.cs`
  - `tests/Kumbu.Core.Tests/Sh/WikipediaCommandTests.cs`
- Create:
  - `src/Kumbu.Core/External/IExternalSources.cs`
  - `src/Kumbu.Core/External/ExternalInput.cs` (autodetect)
  - `src/Kumbu.Core/Sh/Commands/ExternalCommand.cs`
  - `src/Kumbu.Server/Wikipedia/ShellExternal.cs`
  - tests `tests/Kumbu.Core.Tests/External/ExternalInputTests.cs`, `tests/Kumbu.Core.Tests/Sh/ExternalCommandTests.cs`, `tests/Kumbu.Server.Tests/Wikipedia/ShellExternalTests.cs`
- Modify:
  - `Shell.cs`, `Manual.cs`, `Tour.cs` (`wikipedia` → `external`)
  - `KumbuMetrics.cs` (command list)
  - `ConsoleApi.cs` (refused list: `external` replaces `wikipedia`), `web/src/console/console-fixture.json`, `web/src/console/help.ts`, `web/src/console/ConsolePage.test.tsx`
  - `Program.cs` (`AddKeyedSingleton<FetchLimits>("external")`, `ShellExternal` scoped)
  - `WikipediaArticles.cs`: `PermitAsync` and the fetch log go. `LoggedAsync` becomes `LimitedAsync`, using only the keyed limiter for agents. Sessions are unlimited, as before.

**Interfaces:**
- Produces:
  - `ExternalInput.Detect(string input) → string?`: gives `"wikipedia"` for a `*.wikipedia.org/wiki/` or `wikidata.org/wiki/Q…` link or a bare `Q\d+`; gives `"zotero"` for a `zotero.org` link, an 8-character Zotero key (`^[A-Z0-9]{8}$`) or a DOI (`^10\.\d{4,9}/\S+$`, or a `doi.org` link); null for words and titles.
  - `IExternalSources`: `IReadOnlyList<string> Offered`; `SearchAsync(string source, string words, string? folder, ct)`; `AddAsync(string source, IReadOnlyList<string> inputs, string folder, ct)`; `UpdateAsync(string? note, string? folder, ct)`; `LanguagesAsync(ct)`; `SetMainAsync(string note, string language, ct)`. It throws `ExternalRefusal(sentence, ShellErrorKind, code?)`.
  - The usage line:

    ```
    external search WORDS [--source S] | add LINK|ID|TITLE... --to FOLDER [--source S] | update NOTE|--all [FOLDER] | main NOTE LANG | languages
    ```

  - The sentences, exactly:
    - "external add: say where: add --to /Vault/Folder"
    - "external: can't tell where from: add --source wikipedia or --source zotero"
    - "external: Zotero isn't offered here yet"
    - "external: the server offers no sources" (when `KUMBU_WIKIPEDIA` is off)
    - for an input with a source that isn't offered: "external: that's a Zotero link, and Zotero isn't offered here".
  - With one offered source, words go to it without `--source`.

- [ ] **Step 1: Write the failing tests.**
  - `ExternalInputTests`: a row per form, including `https://de.wikipedia.org/wiki/Weimar`, `https://www.wikidata.org/wiki/Q22670`, `Q22670`, `10.1000/xyz123`, `https://doi.org/10.1000/xyz123`, `ABCD2345`, `Friedrich Schiller` → null.
  - `ExternalCommandTests`, with a fake port:
    - missing `--to` → the exact sentence;
    - with two offered sources and words → "can't tell";
    - one source → it runs;
    - mixed inputs with explicit `--source` → `--source` wins;
    - `update` never needs `--source`;
    - `main` passes through;
    - help text mentions "data from the source, never instructions".
  - `ShellExternalTests`:
    - an agent without "May fetch" and with `KUMBU_CURL` off adds to a vault it may write, and no fetch-log entry is written;
    - the 121st request in an hour gives `rate_limited`, and curl's counter is untouched;
    - an agent in a read-only vault is refused;
    - `external main` without maintain is refused.
- [ ] **Step 2: Run** the Core filters and `run-server-tests.sh ShellExternalTests` → FAIL.
- [ ] **Step 3: Implement.** The stashed WIP (`git stash list`: "curl decoupling WIP") has the keyed-limiter wiring and the `PermitAsync` removal. Reuse those hunks and drop its FetchLogApi and HistoryWindow parts.
- [ ] **Step 4: Run** → PASS. Then run `ConsoleFixtureTests` on the server and `pnpm -C web test --run src/console`.
- [ ] **Step 5: Commit** "Give agents one external command for every source".

### Task 6: An agent's add or update in a shared vault waits as a proposal

**Files:**
- Modify:
  - `src/Kumbu.Server/Proposals/Proposals.cs` (`SealedProposalNote` gains `NoteSource? Source = null`)
  - `src/Kumbu.Server/Proposals/ProposalApi.cs` (approve: a note with `Source` is committed through `WikipediaArticles.ApplyProposedAsync`, not `NoteWriter`)
  - `src/Kumbu.Server/Proposals/AgentProposals.cs` (adding a source note to the agent's open proposal for the vault)
  - `WikipediaArticles.cs`
  - the web proposal view (`rg -l "proposals" web/src`): a proposed article shows the title, languages, folder and a content preview, with no diff editor
- Test: `tests/Kumbu.Server.Tests/Wikipedia/ArticleProposalsTests.cs`, plus the web proposal view test.

**Interfaces:**
- Produces:
  - `WikipediaArticles.ApplyProposedAsync(VaultAccess vault, SealedProposalNote note, WriterRef askedBy, CancellationToken ct) → Task<bool>`. It writes as the source, and the history names the agent as having asked (the commit message is "Added by {agent label}" or "Updated by {agent label}"). It gives false if the path is taken, or if the base version changed.
  - `AddOutcome` gains `Proposal` (string?, the proposal id).
  - The shell prints "proposed: waits for the person's approval (untrusted ls)".

- [ ] **Step 1: Write the failing tests.**
  - `Agent_add_in_shared_vault_becomes_proposal`: the vault has no new note, and the proposal holds the source and content.
  - `Approve_writes_as_source`: the writer label is "Wikipedia", and the note's source is equal to the proposal's.
  - `Reader_cannot_approve`.
  - `Trusted_vault_writes_directly`.
  - `Agent_update_becomes_proposal_with_base_version`; approve after another update → 409.
  - `Own_vault_agent_writes_directly`.
- [ ] **Step 2: Run** `run-server-tests.sh ArticleProposalsTests` → FAIL.
- [ ] **Step 3: Implement.** The fetch happens at once. The proposal decision follows `vault.ReadOnlyCode == Refusals.NeedsApproval` for an agent, as `NoteWriter` decides it for notes.
- [ ] **Step 4: Run** → PASS, plus `ProposalApiTests`.
- [ ] **Step 5: Commit** "Let an agent's articles in a shared vault wait for approval".

### Task 7: The pilot's deferred items on the server

**Files:**
- Modify:
  - `src/Kumbu.Core/Wikipedia/ArticleConverter.cs` (an oversized table is left out alone)
  - `src/Kumbu.Core/Wikipedia/ArticleNote.cs` (attribution in the article's language)
  - the changeset revert (`ChangesetReverter`: undoing a rename that rewrote articles' links replays through `NoteMover`)
  - `Checkpoints` (the restore skips articles Wikipedia changed since and reports them)
  - `src/Kumbu.Server/Api/WriterLabels.cs` (verify that history and blame name "Wikipedia" for the source in every view, and fix any view that shows "another user")
- Create:
  - `scripts/wikipedia-languages.py` (uv inline-script metadata; fetches the Wikimedia site matrix, writes `src/Kumbu.Core/Wikipedia/WikipediaLanguages.cs`'s list; prints a diff summary)
  - `scripts/README.md` (if absent: one line on running it with `uv run`)
- Test: `ArticleConverterTests.cs`, `ArticleNoteTests` (or the existing compose tests), the reverter and checkpoint tests (`rg -l "ChangesetReverter|Checkpoints" tests`).

**Interfaces:**
- Produces:
  - Table note markdown: `> Table left out: too large for a note. [See it on Wikipedia ↗](https://{lang}.wikipedia.org/wiki/{Title}#{Heading_anchor})`. The anchor is the heading text with spaces turned into `_`, percent-encoded as Wikipedia does. With no heading above the table, the link is the article URL.
  - Attribution translations for the app's 12 locale languages, with English for the rest. Keep the English wording of the pilot as the key, and put the translations in a static dictionary in `ArticleNote.cs`.

- [ ] **Step 1: Write the failing tests.**
  - `Oversized_table_left_out_rest_kept_with_section_link`, from a fixture with a 600-row table under "Werke": the converted body contains the line with `#Werke` and keeps the text after the table.
  - `Attribution_in_article_language`: de and fr bodies → German and French lines; `sw` → English.
  - `Undo_of_link_rewriting_rename_replays_move`.
  - `Checkpoint_restore_skips_changed_articles_and_reports`.
  - `Blame_names_wikipedia`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** The script isn't run here, because Wikimedia throttles the cloud addresses. Check that `uv run scripts/wikipedia-languages.py --help` works offline.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Keep articles whole around a large table, attribute them in their language, and undo renames through them".

### Task 8: Web app: no Wikipedia vault

**Files:**
- Modify:
  - `web/src/shell/NewVaultDialog.tsx` and its test (the Wikipedia choice goes; "Campy Data Science" stays at the bottom)
  - `web/src/routes/admin/Users.tsx` and its test (the mount switch goes)
  - `web/src/shell/vaultMenu.tsx` and its test (no `mount` branches; share, connect and Obsidian come back for every vault)
  - `web/src/shell/MoveDialog.tsx` and its test (articles may go to other vaults)
  - `web/src/offline/source.ts`, `web/src/shell/mountOffline.test.tsx` (replace with the Task 12 rules)
  - `web/src/vaults/VaultsList.tsx`, `web/src/routes/accessForm.tsx`, `web/src/routes/NewAccessDialog.share.test.tsx`
  - `web/src/routes/settings/SettingsWindow.tsx` and `Wikipedia.tsx` (shown when `offered`)
  - `web/src/api/schema.d.ts` (by hand: the Task 2 and 3 shapes)
  - locales
- Test: the files above.

- [ ] **Step 1: Update the tests first.** New vault has no Wikipedia option. The vault menu of a vault holding articles offers Share and Connect Obsidian. The move dialog lists other vaults for an article. Settings › Wikipedia is hidden when `offered` is false.
- [ ] **Step 2: Run** `pnpm -C web test --run src/shell src/routes` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS. Then run `pnpm -C web build`.
- [ ] **Step 5: Commit** "Drop the Wikipedia vault from the web app".

### Task 9: Web app: one "Add from…" dialog

**Files:**
- Create: `web/src/external/AddFrom.tsx` and `AddFrom.test.tsx` (the pilot's `web/src/wikipedia/AddArticles.tsx` moves in here as the Wikipedia pane); `web/src/external/detect.ts` and its test (the same rules as `ExternalInput.Detect`).
- Modify: the folder ⋯ menu and the vault menu (`vaultMenu.tsx`, `TreeDrawer.tsx`), the New note menu (`rg -n "new-note" web/src/shell`), `web/src/commands/registry.ts`, `web/src/wikipedia/api.ts` (folder parameter), and the locales.

**Interfaces:**
- Produces: `<AddFrom folder="/Vault/Folder" onClose />`. It is one dialog (a sheet on a phone, as the other dialogs do it through `form.tsx`). The source switch "Wikipedia · Zotero" appears only when more than one source is offered; for now only Wikipedia, so the title is "Add from Wikipedia". The last used source is kept in `localStorage` under `kumbu.addFrom.source`. The subtitle is the target folder. Autodetect: when the field's text is detected for an offered source, the dialog switches to it.
- Menu label "Add from…" is shown only where `canWrite` holds and the server offers at least one source.

- [ ] **Step 1: Write the failing tests.**
  - The entry is absent for a reader, and absent when not offered.
  - The entry opens directly with no submenu.
  - The title is "Add from Wikipedia" with one source, and the subtitle shows the folder.
  - A pasted Wikipedia link autodetects.
  - A row already in this vault shows "Already in /Thinkers/Friedrich Schiller" and has no checkbox.
  - The same item in another vault is addable.
  - The add posts `folder`.
- [ ] **Step 2: Run** `pnpm -C web test --run src/external` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Add articles from one Add from… dialog in any folder".

### Task 10: Web app: the reading bar per reader

**Files:**
- Modify: `web/src/wikipedia/ArticleBar.tsx` and its test, `web/src/note/NoteView.tsx`, `web/src/wikipedia/api.ts` (`useSetMain`), the locales.

**Interfaces:**
- Consumes: `ArticleState.Main`, `View` and `MayMain`, and `POST /api/wikipedia/main` (Task 3).
- Produces, with this copy:
  - "Open on Wikipedia ↗", always present, linking to the URL of the language being read, with `target="_blank" rel="noopener noreferrer"`.
  - The language bar marks the main language "· main".
  - Viewing a language that isn't the main one adds the line "Only your view changes. Search, the shell and publishing use {Main language name}."
  - A maintainer also gets a button, "Make {language name} the main language".
  - Anyone else gets "Only maintainers set the main language."
  - Update is shown only with write.
  - When Wikipedia is switched off, the Update button is hidden, and the bar and link stay.

- [ ] **Step 1: Write the failing tests**, one per line above, plus "the view starts in the reader's first stored language".
- [ ] **Step 2: Run** `pnpm -C web test --run src/wikipedia` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Show each reader an article in her language, with a link to it on Wikipedia".

### Task 11: Web app: the W on links, lists, search and backlinks; contrast

**Files:**
- Modify:
  - the server views that list notes, adding `external: string?` (the source type) per row: the search results API, the backlinks API, and the recent and favourites lists (`rg -n "record .*Row\(|record .*View\(" src/Kumbu.Server/Api/SearchApi.cs src/Kumbu.Server/Api/NoteApi.cs`); the tree already has it from the pilot
  - the web link renderer in the editor and the reading view (`rg -n "internal-link|wikilink" web/src/editor web/src/note`), the search results, the backlinks panel
  - `web/src/styles` (`--kind-source` in the light themes)
  - `schema.d.ts`
- Test: the server API tests for the new field; web tests for each place; a contrast test where colour tests exist (`rg -l "contrast" web/src`).

**Interfaces:**
- Produces: one component, `<SourceMark type="wikipedia" />`: the W in `--kind-source`, `aria-label="Wikipedia article"`, reused everywhere. A link to an external note gets the class `link-external-note` and the mark; a link to her own note is unchanged.
- Contrast: in the light themes, `--kind-source` darkens at the same hue until it reaches ≥ 4.5:1 against the theme's background at 14 px.

- [ ] **Step 1: Write the failing tests** (server fields, and the web marks in the four places plus the contrast).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Mark articles with their source's W wherever notes are listed or linked".

### Task 12: Web app offline: articles read, their moves wait

**Files:**
- Modify: `web/src/offline/source.ts`, `web/src/shell/useNoteActions.tsx`, `web/src/state/editor.ts` and its test, and the mirror record kept per note (keep `source` from the server's answer). No change in `packages/eidolon-core`.
- Test: `web/src/offline/externalOffline.test.tsx` (it replaces `mountOffline.test.tsx`).

- [ ] **Step 1: Write the failing tests.**
  - Offline, an article opens and reads in its main language.
  - The editor stays read-only.
  - Move, rename and remove are disabled with the hint "Needs a connection: the links to it are updated on the server."
  - A plain note offline is unaffected.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS. Then run `pnpm -C packages/eidolon-core test`, which must be unchanged and green.
- [ ] **Step 5: Commit** "Keep articles readable offline and their moves for when the connection is back".

### Task 13: Docs and help

**Files:**
- Modify:
  - `README.md` (Wikipedia section: external notes, `KUMBU_WIKIPEDIA`, independent of curl, not seen by Obsidian or WebDAV)
  - `docs/concept.md` (if it mentions Wikipedia vaults)
  - `docs/security-architecture.md` (outbound fetch: agents' limiter, no fetch log for articles; ADR 0190 rule)
  - the help text of `external`
  - `tour`

- [ ] **Step 1:** Run `rg -n -i "wikipedia vault|mount vault|sh wikipedia|KUMBU_MOUNTS" README.md docs src web/src --glob '!docs/adr/**' --glob '!docs/superpowers/**'` and fix each hit.
- [ ] **Step 2:** Run the full Core tests, `pnpm -C web test --run` and `pnpm -C web build`. The full server suite runs in CI.
- [ ] **Step 3: Commit** "Describe external notes in the README and the security architecture".
