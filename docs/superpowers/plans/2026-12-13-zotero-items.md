# Zotero items Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Zotero items become external notes in any vault: metadata, abstract, attachments, a block of annotations and notes per contributing library item, and the PDF stored as a read-only child of the note, added and updated by each person with her own read-only Zotero key, from "Add from… › Zotero" and `external`.

**Architecture:** Built on the external notes rebuild (plan `2026-12-13-external-notes.md`, merged first): its per-note source rule, `IExternalSources`/`external`, `AddFrom`, `SourceMark`, the hidden-external path for API keys and WebDAV, and source proposals. A Zotero provider (fixed host `api.zotero.org`) sits beside the Wikipedia one; `ZoteroItems` (server) composes notes through a pure `ZoteroNote` (core). Private parts are recorded in the source payload so the server can strip them without anyone's key.

**Tech Stack:** .NET 11 / C#, xUnit v3, MongoDB; React + TypeScript, Vitest, openapi-fetch.

**Spec:** `docs/superpowers/specs/2026-12-13-zotero-items-design.md` (ADRs 0192–0194), on top of `docs/superpowers/specs/2026-12-13-external-notes-design.md`.

## Global Constraints

- Starts only after the external notes plan is merged into `development/1.1.0`; branch from there. Names this plan consumes from it are given in each task's Interfaces; if one differs in the merged code, follow the code.
- British English in code, comments, docs and UI; new source files start with `// SPDX-License-Identifier: AGPL-3.0-or-later`; every UI string in all 12 locales.
- Tests first. `FakeTimeProvider` in Mongo-writing tests starts in 2037. No network: Zotero is faked (`tests/Kumbu.Server.Tests/Zotero/FakeZoteroWorld.cs`), built from the shapes recorded on 2026-12-13 (fixtures in Task 1).
- Server tests in this container: `/home/user/bin/run-server-tests.sh <ClassFilter>...`.
- Source type string: `"zotero"`, `NoteSources.Zotero`; `NoteSources.Name("zotero")` = "Zotero".
- Host: `https://api.zotero.org` only, header `Zotero-API-Version: 3`, key in `Zotero-API-Key`. Honour `Backoff` and `Retry-After` (seconds).
- Server switch: `KUMBU_ZOTERO` → `Kumbu:Zotero:Enabled`, default `true`. Off sentence: "Zotero is switched off on this server; its items stay readable but can't be added or updated."
- Identity order: DOI (lower-cased, without `https://doi.org/`) → ISBN-13 (from ISBN-10 or -13, digits only) → `users/{id}/{key}` or `groups/{id}/{key}`. Stored as `zotero:doi:…`, `zotero:isbn:…`, `zotero:item:…`.
- Private: a tag equal to `private` ignoring case, on an annotation or a child note.
- PDF cap: `AttachmentFormat.MaxBytes` (15 MB). The first child attachment with `contentType == "application/pdf"` and `linkMode` `imported_file` or `imported_url`.
- Rights (spec §5): add/join **write** + own connection; update home part: the home's person; update a block: its person (a group's block: any member with write whose key reaches the group); remove own block **write**; remove any block **maintain**.
- Sentences fixed by the spec (§3.3, §5, §7.1, §8) are used verbatim.

## Review Focus

1. **A key reaching another person's library.** Every Zotero request is made with the acting person's own key, never the home's or another contributor's. Test in Task 5 (`Update_by_member_never_uses_home_key`: the fake world records which key each request carried).
2. **Private text surviving a share.** After an invitation, a DAV share, another person's API key, a copy into a shared vault or a publish, no stored version (current, history, trash, proposal) and no published copy contains a private annotation's text. Test in Task 6 (`No_private_text_anywhere_after_invite`: scan every readable version for the text).
3. **The PDF leaving its note.** Moving, renaming or trashing the PDF alone is refused; moving, copying (other vault), trashing and restoring the note carries it in the same changeset. Tests in Task 4.
4. **Zotero's answers are untrusted.** A title with `/`, `..`, control characters or 2,000 characters; HTML notes with `<script>` or `javascript:` links; a 3 GB `Content-Length`. Names are sanitised as article titles are, HTML is converted, never passed through, and the download is bounded before reading. Tests in Tasks 1 and 3.
5. **Rate and outage.** A 429 with `Retry-After`, a `Backoff` header, a 5xx: adds report one sentence per item and leave nothing half-written (no PDF without its note, no note without its block). Tests in Tasks 1 and 5.

---

### Task 1: The Zotero client and its fake

**Files:**
- Create: `src/Kumbu.Core/Zotero/IZotero.cs` (records and the interface), `src/Kumbu.Server/Zotero/ZoteroClient.cs`, `tests/Kumbu.Server.Tests/Zotero/FakeZoteroWorld.cs`, `tests/Kumbu.Server.Tests/Zotero/Fixtures/` (JSON from the 2026-12-13 test library: the preprint `WQVG5X4X`, its two notes, the PDF attachment `MFADRPAS`, the linked-URL attachment, two highlight annotations, one tagged `private`), `tests/Kumbu.Server.Tests/Zotero/ZoteroClientTests.cs`.
- Modify: `src/Kumbu.Server/Program.cs` (typed `HttpClient` "zotero", base address fixed).

**Interfaces:**
- Produces (in `Kumbu.Core.Zotero`):
  - `record ZoteroKey(long UserId, string Username, bool Library, bool Notes, bool Files, bool Write, IReadOnlyList<ZoteroLibrary> Groups)`
  - `record ZoteroLibrary(string Ref, string Name)` — `Ref` is `users/{id}` or `groups/{id}`.
  - `record ZoteroCollection(string Key, string Name, string? Parent)`
  - `record ZoteroHit(string Library, string Key, string Title, string Creators, string? Year, string ItemType, bool HasPdf, int Annotations, string? Doi, string? Isbn)`
  - `record ZoteroItem(string Library, string Key, int Version, IReadOnlyDictionary<string, JsonElement> Data, IReadOnlyList<ZoteroChild> Children)`; `ZoteroChild(string Key, string ItemType, string? Parent, IReadOnlyDictionary<string, JsonElement> Data)` (attachments, notes, and annotations whose `Parent` is an attachment).
  - `interface IZotero`: `KeyAsync(string apiKey, ct) → ZoteroKey`; `CollectionsAsync(apiKey, library, ct)`; `SearchAsync(apiKey, library, string? words, string? collection, bool annotatedOnly, ct) → IReadOnlyList<ZoteroHit>`; `FindAsync(apiKey, library, string doiOrIsbn, ct) → ZoteroHit?`; `ItemAsync(apiKey, library, key, ct) → ZoteroItem?`; `FileAsync(apiKey, library, attachmentKey, long maxBytes, ct) → byte[]?` (null over the cap or when Zotero has no file).
  - `ZoteroUnavailableException(string sentence, TimeSpan? retryAfter)`; `ZoteroKeyRejectedException`.
- `FindAsync` pages `items/top?limit=100&format=json` over `DOI`/`ISBN` and caches per (key hash, library) for 5 minutes; `annotatedOnly` uses `items?itemType=annotation` and walks parents. `tag=` filters of Zotero are never used (spec §6).

- [ ] **Step 1: Write the failing tests** (`ZoteroClientTests`, against a stub `HttpMessageHandler`): `Key_parses_access` (the recorded `/keys/current`); `Item_with_children_and_annotations`; `Search_annotated_only`; `Find_by_doi_pages_until_found`; `File_over_cap_is_null_without_reading_body` (handler asserts the body stream was not read past the header for `Content-Length` 3 GB); `Retry_after_429_becomes_unavailable_with_delay`; `Backoff_header_delays_next_request`; `Only_api_zotero_org` (any absolute URL the client builds starts with `https://api.zotero.org/`); `Invalid_key_403_is_key_rejected`.
- [ ] **Step 2: Run** `run-server-tests.sh ZoteroClientTests` → FAIL.
- [ ] **Step 3: Implement** `ZoteroClient : IZotero` and `FakeZoteroWorld : IZotero` (in-memory libraries per key, a request log `(apiKey, path)`, switches for 429/5xx/no-file).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Read Zotero libraries through a client bound to api.zotero.org".

### Task 2: The connection: a sealed key per person, `KUMBU_ZOTERO`

**Files:**
- Create: `src/Kumbu.Server/Zotero/ZoteroKeys.cs`, `src/Kumbu.Server/Api/ZoteroApi.cs` (account part), `tests/Kumbu.Server.Tests/Zotero/ZoteroKeysTests.cs`, `tests/Kumbu.Server.Tests/Zotero/ZoteroAccountApiTests.cs`.
- Modify: `src/Kumbu.Server/KumbuOptions.cs` (`Zotero { bool Enabled = true }`), `compose.yaml` (`Kumbu__Zotero__Enabled: ${KUMBU_ZOTERO:-true}`), `README.md` (config row), `src/Kumbu.Server/Accounts/UserDocuments.cs`, `Program.cs`, `docs/security-architecture.md` (a paragraph beside "Fetching from the web": the Zotero key, its slots, the fixed host).

**Interfaces:**
- Consumes: the wrapping of `src/Kumbu.Server/Curl/FetchKeys.cs` (user-key slot, per-app slots wrapped to the app's public key, pins, ADR 0071/0149/0155/0170). Share its wrapping helpers rather than copy them; the Zotero key is **its own** random key, never the fetch key, so an app given Zotero reaches no saved sites.
- Produces:
  - `ZoteroKeys`: `SetAsync(string userId, byte[] userKey, string apiKey, ct)` (seals, gives a slot to each of her API keys and connections), `ForSessionAsync(userId, userKey, ct) → string?`, `ForCallerAsync(RequestCaller caller, ct) → string?` (agent: opens its slot), `ClearAsync(userId, ct)`, and slot creation when she makes a new API key or connection (hook where `FetchKeys` hooks).
  - REST (session only): `GET /api/account/zotero` → `{offered, connected, username?, libraries?: [{ref,name}], notes?, write?}`; `PUT /api/account/zotero {key}` (checks with `KeyAsync`; 400 `not-a-key` with "That isn't a Zotero key, or Zotero refused it."); `DELETE /api/account/zotero`.
- [ ] **Step 1: Write the failing tests:** `Key_sealed_not_in_clear` (raw Mongo document contains no key bytes); `Agent_key_opens_its_slot`; `Agent_key_made_after_connect_gets_slot`; `Slot_gives_no_fetch_sites` (the Zotero slot doesn't open the fetch key); `Disconnect_forgets`; `Put_checks_with_zotero` (rejected key → 400, nothing stored); `Get_reports_write_and_notes` ; `Switched_off_hides` (`offered: false`, PUT 403 `switched-off`).
- [ ] **Step 2: Run** `run-server-tests.sh ZoteroKeysTests ZoteroAccountApiTests` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Let a person connect her Zotero library with a sealed, read-only key".

### Task 3: The note, composed (core, pure)

**Files:**
- Create: `src/Kumbu.Core/Zotero/ZoteroWork.cs` (identity), `src/Kumbu.Core/Zotero/ZoteroNote.cs` (compose), `src/Kumbu.Core/Zotero/ZoteroHtml.cs` (notes' HTML → Markdown), tests under `tests/Kumbu.Core.Tests/Zotero/`.
- Modify: `src/Kumbu.Core/Notes/NoteSource.cs` (`NoteSources.Zotero`; `NoteSource` gains `ZoteroSource? Zotero = null`).

**Interfaces:**
- Produces:
  - `ZoteroWork.Identity(ZoteroItem item) → string` (Global Constraints order).
  - `record ZoteroBlock(string Library, string Key, string Heading, string AddedBy, int Version, IReadOnlyList<ZoteroChild> Annotations, IReadOnlyList<ZoteroChild> Notes, IReadOnlyList<string> PrivateKeys, bool Frozen)` — `PrivateKeys` are the keys of annotations and notes tagged private; `Frozen` when its person left.
  - `record ZoteroSource(string Identity, int Home, IReadOnlyList<ZoteroBlock> Blocks, ZoteroItem HomeItem, string? PdfPath, string? PdfLine)` — `Home` indexes `Blocks`.
  - `ZoteroNote.Compose(ZoteroSource source, bool shared) → string`: frontmatter (`title`, `authors`, `date`, `item-type`, `publication`, `doi`, `isbn`, `url`, `zotero`, `tags`), heading, abstract, attachments lines, a `## Annotations · {Heading}` and `## Notes · {Heading}` per block (annotations in `annotationSortIndex` order: `> {text}` then `— p. {pageLabel} · {colour name}` then the comment; image/ink: `Area on p. {pageLabel}`), the attribution "From Zotero: {creatorSummary}, {year}. [Open in Zotero ↗]({zotero})". With `shared`, every child whose key is in its block's `PrivateKeys` is left out.
  - `ZoteroNote.Name(ZoteroItem) → string` (the title sanitised as `ArticleNote` sanitises titles).
  - `ZoteroHtml.ToMarkdown(string html) → string`: paragraphs, emphasis, lists, headings, links (`http`/`https` only; anything else becomes text), everything else dropped as text.
- [ ] **Step 1: Write the failing tests:** `Identity_doi_then_isbn_then_item` (ISBN-10 `0-486-43739-6` → its ISBN-13); `Compose_matches_fixture` (the recorded preprint → a golden Markdown file in the test folder); `Collections_become_tags`; `Reserved_keys_not_taken` (a Zotero tag `due` stays a tag, no `due:` key); `Private_left_out_when_shared_kept_when_not`; `Image_annotation_is_a_line`; `Html_script_and_javascript_links_dropped`; `Title_with_slashes_and_dots_sanitised`.
- [ ] **Step 2: Run** `dotnet test tests/Kumbu.Core.Tests --filter Zotero` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Compose a Zotero item's note: metadata, abstract and a block per library item".

### Task 4: The PDF as a read-only child of its note

**Files:**
- Modify: `src/Kumbu.Server/Vaults/EncryptedNoteStore.cs` (source rule for attachments), `src/Kumbu.Core/Notes/NoteBatch.cs` and `TreeWriter.cs` (carry the bound PDF), `src/Kumbu.Core/Attachments/StoredAttachment.cs` (`string? SourceOf = null`: the note path it belongs to), `src/Kumbu.Core/Notes/Refusals.cs`.
- Test: `tests/Kumbu.Server.Tests/Zotero/ZoteroPdfStoreTests.cs`.

**Interfaces:**
- Consumes: the per-note source rule and `SourceCopies` of the external notes plan (Task 1).
- Produces:
  - The PDF's path: `{note folder}/.zotero/{note name}/{note name}.pdf`, the shared convention `.{source}/{note name}/` agreed with the Wikipedia images spec (PR 685 §4: `.wikipedia/{note name}/`). The tree hides the dot folder; the web nests the PDF under its note by `SourceOf`. `ZoteroPaths.PdfFor(VaultPath note) → VaultPath` in `Kumbu.Core.Zotero`, on top of `SourceFolders.For(note, "zotero")` (built by Task 2 of the external note images plan, PR 685, together with `StoredAttachment.SourceOf` and the carrying along in `TreeWriter`, `TreeWriter.Across` and `NoteMover`; if that is merged first, this task only adds the Zotero path and the tests). The bound-attachment mechanism (`SourceOf`, carried along in one changeset) is shared with Wikipedia images: whichever build comes first builds it, the other reuses it.
  - `Refusals.SourceFile = "source-file"`, sentence: "{path} belongs to the Zotero item {note}; it moves with it."
- [ ] **Step 1: Write the failing tests:** `Pdf_write_by_owner_refused`; `Pdf_move_alone_refused`; `Pdf_trash_alone_refused`; `Note_move_carries_pdf_in_one_changeset`; `Note_rename_renames_pdf`; `Note_copy_to_other_vault_carries_pdf`; `Note_trash_and_restore_carry_pdf`; `Pdf_pages_indexed` (semsearch on the fixture PDF's text finds a page; skips without the model, as the existing model tests do).
- [ ] **Step 2: Run** `run-server-tests.sh ZoteroPdfStoreTests` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS, then `SourceNotesStoreTests`.
- [ ] **Step 5: Commit** "Keep a Zotero item's PDF beside its note, read-only, moving with it".

### Task 5: `ZoteroItems`: add, join, update, remove a block

**Files:**
- Create: `src/Kumbu.Server/Zotero/ZoteroItems.cs`, `src/Kumbu.Server/Api/ZoteroApi.cs` (items part), tests `ZoteroItemsTests.cs`, `ZoteroApiTests.cs`.
- Modify: `Program.cs`; the external notes' `IExternalSources` implementation (`ShellExternal` and the web search route) to route `zotero`.

**Interfaces:**
- Consumes: Tasks 1–4; `caller.OpenVaultsAsync`, `VaultAccess.Level`, the duplicate lookup `INoteStore.SourceItemAsync(vault, "zotero", identity, ct)`.
- Produces:
  - `ZoteroItems.SearchAsync(string? words, string? library, string? collection, bool annotatedOnly, string folder, ct) → IReadOnlyList<ZoteroHitView>` (`ZoteroHitView` = hit + `AlreadyIn: string?` + `Joins: bool` + `PrivateCount: int`).
  - `AddAsync(IReadOnlyList<string> inputs, string folder, ct) → IReadOnlyList<AddOutcome>` (input: DOI, zotero.org link, `zotero://select/…` link, `library/key` or a bare key in her library).
  - `UpdateAsync(string? path, string? folder, ct)`; `RemoveBlockAsync(string path, int block, ct)`.
  - Refusal codes: `not-connected` ("Connect your Zotero library first: Settings › Zotero."), `not-in-library` ("Not in your Zotero library. Add it in Zotero first; Kumbu² only reads."), `already-here`, `no-access` ("Only people with access to this work in their Zotero library can update it."), `read-only`, `switched-off`.
  - Outcome lines: "updated: metadata, PDF unchanged, your annotations 3 → 4 (2 private left out)" shape, built from what changed.
  - REST: `GET /api/zotero/search`, `GET /api/zotero/collections?library`, `POST /api/zotero/items {inputs, folder}`, `POST /api/zotero/update {path?, folder?}`, `DELETE /api/zotero/items/blocks {path, block}`, `GET /api/zotero/state?path` → `{home, blocks:[{heading, mine, frozen, mayUpdate}], mayUpdateHome, pdf}`.
- Home rule (spec §4): the earliest block whose person is a member and whose key reaches its item; recomputed on every update; a last-removed block leaves the note frozen.
- [ ] **Step 1: Write the failing tests:** `Add_makes_note_pdf_and_block`; `Second_library_same_doi_joins_with_block`; `Same_library_item_again_is_already_here`; `Group_block_updated_by_any_group_member_with_write`; `Update_by_member_never_uses_home_key`; `Member_without_access_gets_no_access`; `Reader_cannot_add`; `Home_passes_when_home_leaves`; `Leaver_block_frozen_and_kept`; `Remove_own_block_needs_write_any_block_maintain`; `Identity_fixed_on_update_new_doi_in_frontmatter`; `Deleted_item_update_says_no_longer_in_library`; `Pdf_over_cap_left_out_with_line`; `No_file_line`; `Outage_leaves_nothing_half_written`; `Switched_off_refuses_add_update_reads_stay`.
- [ ] **Step 2: Run** `run-server-tests.sh ZoteroItemsTests ZoteroApiTests` → FAIL.
- [ ] **Step 3: Implement.** One source write per note per call (note, PDF and blocks in one batch).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Add, join and update Zotero items, each person with her own key".

### Task 6: Private parts go when a vault stops being hers alone

**Files:**
- Create: `src/Kumbu.Server/Zotero/PrivateStrip.cs`, `tests/Kumbu.Server.Tests/Zotero/PrivateStripTests.cs`.
- Modify: `src/Kumbu.Server/Sharing/VaultInvites.cs` (`InviteAsync`), the DAV share creation (`DavShares`), the place an API key or connection of another person is given a vault (`Credentials`/`AccessApi`, find with `rg "GrantVault|vaults\.Add"`), the cross-vault copy path (`SourceAfter` / `TreeWriter`), `src/Kumbu.Server/Publishing/Bundles.cs`, `EncryptedNoteStore` (purge a note's history versions written by the source), the web share dialog (one line when the vault holds Zotero items with private parts).

**Interfaces:**
- Produces: `PrivateStrip.StripVaultAsync(VaultAccess vault, ct)`: recomposes every Zotero note of the vault with `shared: true` from its stored `ZoteroSource` (no fetch, no key), as one source write per note, and removes the earlier source versions of each changed note from its history. Called **before** the invitation, share or grant is committed; the copy path composes with `shared` when the target vault is shared. `Bundles` composes published Zotero notes with `shared: true`.
- [ ] **Step 1: Write the failing tests:** `Invite_strips_before_invitee_can_read`; `Dav_share_strips`; `Other_persons_key_strips`; `Own_agent_key_does_not_strip`; `Copy_into_shared_vault_strips_copy_only`; `Publish_never_carries_private`; `No_private_text_anywhere_after_invite` (scan current, history, trash and proposals of the vault for both private texts); `Unshare_does_not_bring_back`; `Next_update_by_person_in_unshared_vault_brings_back`.
- [ ] **Step 2: Run** `run-server-tests.sh PrivateStripTests` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS, then `VaultInvitesTests`, `DavShareTests`, the publishing tests (`rg -l "class .*Publish.*Tests" tests`).
- [ ] **Step 5: Commit** "Strip private Zotero annotations at once when a vault is shared, history included".

### Task 7: `external` with Zotero; proposals

**Files:**
- Modify: `src/Kumbu.Core/Sh/Commands/ExternalCommand.cs`, `src/Kumbu.Core/External/IExternalSources.cs`, `src/Kumbu.Server/Wikipedia/ShellExternal.cs` (or its successor; route `zotero` to `ZoteroItems`), `src/Kumbu.Core/Sh/Manual.cs`, `web/src/console/help.ts` and fixture, `ZoteroItems` (proposal path, `ApplyProposedAsync`).
- Test: `tests/Kumbu.Core.Tests/Sh/ExternalCommandTests.cs` (additions), `tests/Kumbu.Server.Tests/Zotero/ZoteroShellTests.cs`, `ZoteroProposalsTests.cs`.

**Interfaces:**
- Consumes: `ExternalInput.Detect` (already returns `"zotero"` for links, keys, DOIs), `SealedProposalNote.Source`, the proposal decision of the external notes plan (Task 6).
- Produces: flags `--library mine|GROUP`, `--collection NAME`, `--annotated` on `search`; `external unjoin NOTE`; the usage line extended accordingly; "external: connect Zotero in Settings › Zotero first"; "Zotero isn't offered here yet" removed.
- [ ] **Step 1: Write the failing tests:** `Doi_autodetects_zotero`; `Words_with_two_sources_cant_tell`; `Search_flags_pass_through`; `Agent_uses_its_persons_key`; `Agent_without_connection_told_to_connect`; `Agent_add_in_shared_vault_is_proposal`; `Approve_writes_as_source_with_pdf`; `Unjoin_removes_own_block_only`; `Agents_limit_applies` (the keyed `"external"` limiter).
- [ ] **Step 2: Run** the Core filter and `run-server-tests.sh ZoteroShellTests ZoteroProposalsTests` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS, plus `ConsoleFixtureTests` and `pnpm -C web test --run src/console`.
- [ ] **Step 5: Commit** "Let agents add and update Zotero items through external".

### Task 8: Obsidian and WebDAV don't see Zotero items or their PDFs

**Files:**
- Modify: `EncryptedNoteStore` hidden-external path (attachments with `SourceOf`).
- Test: `tests/Kumbu.Server.Tests/Zotero/ZoteroHiddenTests.cs`.
- [ ] **Step 1: Write the failing tests:** `Api_key_lists_leave_out_note_and_pdf`; `Dav_propfind_leaves_out_pdf_and_put_refused`; `Session_sees_both`; `Mcp_agent_reads_pdf_with_pdf_command`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Leave Zotero items and their PDFs out for Obsidian and WebDAV".

### Task 9: Web app: Settings › Zotero

**Files:**
- Create: `web/src/routes/settings/Zotero.tsx` and its test, `web/src/zotero/api.ts`.
- Modify: `web/src/routes/settings/SettingsWindow.tsx` (tab under External, shown when `offered`), `web/src/api/schema.d.ts`, locales.
- Copy (spec §5.1): the intro "Add items from your Zotero library to any vault. Kumbu² only reads: create a key at zotero.org › Settings › Security with library and notes access, without write access." with a link to `https://www.zotero.org/settings/security#applications`; connected: account, libraries, access; write key: "This key may also write. Kumbu² never writes; a read-only key is enough."; no notes access: "Without notes access, Zotero notes and annotations won't come."; "Disconnect".
- [ ] **Step 1: Write the failing tests** (one per state above, and a rejected key showing the 400 sentence).
- [ ] **Step 2: Run** `pnpm -C web test --run src/routes/settings` → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Connect Zotero in Settings".

### Task 10: Web app: Add from… › Zotero

**Files:**
- Create: `web/src/external/ZoteroPane.tsx` and its test.
- Modify: `web/src/external/AddFrom.tsx` (the source switch appears now that two sources can be offered; title "Add from"), `web/src/external/detect.ts` (zotero rules equal `ExternalInput.Detect`), locales.
- Behaviour (spec §7.1): Library, Collection (nested), Only annotated; rows with title, creators and year, type, badges "PDF" / "No PDF" / "N annotations"; "Already in …" untickable; "Already in … (Chris added it): your annotations join it" tickable; the private line when ticked items have private parts in a shared vault; the not-connected panel linking to Settings › Zotero; "Add N items".
- [ ] **Step 1: Write the failing tests**, one per behaviour, plus "a pasted DOI switches to Zotero".
- [ ] **Step 2: Run** `pnpm -C web test --run src/external` → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Add Zotero items from the Add from… dialog".

### Task 11: Web app: reading, the Z, the PDF under its note

**Files:**
- Create: `web/src/zotero/ZoteroBar.tsx` and its test.
- Modify: `web/src/note/NoteView.tsx` (the bar for `source === "zotero"`), `SourceMark` (`type="zotero"`: "Z", `aria-label="Zotero item"`), the tree (`TreeDrawer.tsx` or the tree row component: a note with a bound PDF gets a disclosure, the PDF nested under it, `.zotero` folders hidden), the PDF viewer header ("From Zotero, read-only · belongs to {note}"), the offline rules of external notes (the PDF follows its note), locales.
- Copy (spec §7.2): "Zotero item · its text is Zotero's · from {home}'s library", "Open in Zotero ↗", "Update", "Update my annotations", "Only people with access to this work in their Zotero library can update it.", "Write about this", "Remove my annotations", per frozen block "not updated since they left".
- [ ] **Step 1: Write the failing tests:** bar per `mayUpdateHome`/own block/none; Open in Zotero always present; Z on tree, search, backlinks, links; PDF nested and collapsible; `.zotero` folder never shown; Remove my annotations only on own block.
- [ ] **Step 2: Run** `pnpm -C web test --run src/zotero src/note src/shell` → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS, then `pnpm -C web build`.
- [ ] **Step 5: Commit** "Read Zotero items with their bar, their Z and their PDF nested beneath".

### Task 12: Whole-branch check

- [ ] Run `dotnet test --solution Kumbu.slnx`, `pnpm -C web test --run`, `pnpm -C web build`.
- [ ] Hand-test list in Kumbu `/SWE/Kumbu/Tests/` against staging with Chris's test library (add, join as a second account, private tag, share, publish, agent proposal), written for Chris to run.
- [ ] Changelog entry in `/SWE/Kumbu/Versions/1.1.0.md` after merge.
