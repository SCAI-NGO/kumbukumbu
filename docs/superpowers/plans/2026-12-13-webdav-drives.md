# WebDAV drives Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person adds a WebDAV server as a read-only "drive" (a vault of kind `webdav`), picks its folders, reads its files live, finds them by meaning, and her agents read them through the same shell.

**Architecture:** A drive is a vault whose store answers its paths from a sealed **listing** and reads content **live** through a hardened WebDAV client; a background **drive indexer** keeps the listing, the embeddings and the link targets of the picked folders current and never stores text. The mount-vault refusals (`VaultKinds.IsMount`) keep it from leaving its owner's Kumbu²; every write to it is refused in the store.

**Tech Stack:** C# (.NET), ASP.NET minimal APIs, MongoDB, xUnit; React + TypeScript + Vite, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-webdav-drives-design.md` (ADRs 0201–0204). Order of tasks: 1–5, 13, 6–11, 12. Read it first; section numbers below are its.

## Global Constraints

- Repository text in British English; UI strings in English through the i18n files (`web/src/i18n/locales/en/…`, German beside it where the file has a `de` sibling).
- Source files start with `// SPDX-License-Identifier: AGPL-3.0-or-later` where siblings do.
- Kind string: `"webdav"` (`VaultKinds.WebDav`). Settings: `KUMBU_MOUNTS_WEBDAV` (default **false**), `KUMBU_DRIVES_PRIVATE_NETWORKS` (CIDR list, default empty).
- HTTPS only; no redirects followed; loopback (`127.0.0.0/8`, `::1`) and link-local (`169.254.0.0/16`, `fe80::/10`) never reachable, whatever the admin lists.
- Nothing of a drive file's text, PDF analysis or image may be written to MongoDB. Kept, sealed under the vault key: settings (incl. password), listing, embeddings, link targets (target, line, aliases).
- Change check every **15 minutes** while the drive is unlocked; the drive locks after `Vaults:IdleMinutes` like any vault; only a first index of a pick keeps it open until done.
- Picker counts stop at **10,000** files ("10,000+"); folders over **20 GB** show their size in the warning colour.
- Read timeout for a drive request: **10 seconds**.
- Tests: no network; a fake WebDAV server in-process. Test clocks per CLAUDE.md (start in 2037 or at the real time).
- Builds on `development/1.1.0` as it is (spec §13); PR 680 may land meanwhile: merge `development/1.1.0` into the branch before the final review and keep both changes.

## Review Focus

1. **A file renamed or removed on the server between listing and read** → `cat`/reader says the file is gone and the listing drops it, never a 500 (Task 4 test `Get_of_a_file_removed_on_the_server_drops_it_from_the_listing`).
2. **Non-ASCII and percent-encoded names in `href`s** (`Über%20uns.md`, `+`, `#` in names) → listed and read under their decoded names, round-trip safe (Task 2 test `Propfind_decodes_hrefs_and_round_trips_them`).
3. **A server answering 207 with a body larger than expected or hrefs outside the drive's base path** → entries outside the base are ignored, a listing larger than the cap is refused with a sentence, never unbounded memory (Task 2 test `Propfind_ignores_hrefs_outside_the_base_and_caps_the_body`).
4. **The password changing on the server** (401 on a later sync) → the drive shows "The server refused the password. Replace it in the drive's settings.", the index stays, nothing loops (Task 6 test `A_401_during_a_check_marks_the_drive_and_stops_checking`).
5. **Two drives on one server, or two people with drives on one server** → each its own listing and index, embeddings never reused across vaults (Task 6 test `Two_drives_on_one_server_keep_separate_indexes`).

---

### Task 1: The kind, the switches and the private networks

**Files:**
- Modify: `src/Kumbu.Server/Vaults/Documents.cs` (`VaultKinds`), `src/Kumbu.Server/KumbuOptions.cs` (`MountsOptions`, new `DrivesOptions`), `src/Kumbu.Server/KumbuOptionsValidator.cs`, `src/Kumbu.Server/Wikipedia/MountPolicy.cs`, `src/Kumbu.Server/Accounts/Admin.cs:228`, `src/Kumbu.Server/Api/AccountApi.cs:686-733`, `src/Kumbu.Server/Api/NoteApi.cs:547-560`, `src/Kumbu.Server/Api/MirrorSlotsApi.cs:160`, `src/Kumbu.Core/Notes/Refusals.cs`
- Test: `tests/Kumbu.Server.Tests/Drives/DriveKindTests.cs`

**Interfaces:**
- Produces: `VaultKinds.WebDav = "webdav"`; `VaultKinds.IsMount(kind)` true for `wikipedia` and `webdav`; `MountsOptions.WebDav` (bool, default false); `DrivesOptions { IReadOnlyList<string> PrivateNetworks }` bound at `KumbuOptions.Drives`; `DrivesOptions.Networks` → `IReadOnlyList<System.Net.IPNetwork>`; `MountPolicy.Effective(kind, overrides, options)` true for `webdav` only via `options.Mounts.WebDav` or the override; `Refusals.DriveReadOnly = "drive-read-only"` and `Refusals.DriveIsReadOnly(string driveName)` → the sentence of spec §6.2; `Refusals.MountStays("webdav")` names "drive".

- [ ] **Step 1: Write the failing tests** — `IsMount_covers_webdav`; `WebDav_mounts_are_off_by_default_and_an_override_turns_them_on` (`MountPolicy.Effective("webdav", null, new KumbuOptions())` false; with `{"webdav": true}` true); `Private_networks_parse_cidrs_and_the_validator_refuses_loopback_and_link_local` (`"192.168.1.0/24, fd00:1::/64"` → 2 networks; `"127.0.0.0/8"`, `"169.254.0.0/16"`, `"fe80::/10"`, `"::1/128"`, `"not-a-cidr"` each fail validation with a message naming the entry); `Admin_switches_webdav_per_person` (admin endpoint accepts `mounts: { webdav: true }`, still refuses an unknown kind); `Creating_a_webdav_vault_by_the_plain_create_endpoint_is_refused` (drives are made by Task 5's endpoint only: `POST /api/vaults` with `kind: "webdav"` → 400 naming "Add a drive"); `Mirror_slots_leave_drives_out` (a drive vault isn't in the mirror vault list at all).
- [ ] **Step 2: Run** `dotnet test --solution Kumbu.slnx --filter "FullyQualifiedName~DriveKindTests"` — expect FAIL (members missing).
- [ ] **Step 3: Implement.** `KumbuOptionsValidator` checks `Drives.PrivateNetworks` (each a CIDR; none overlapping loopback or link-local). `AccountApi` reports and accepts `webdav` beside `wikipedia` (the admin user view gets `webdav` and `webdavOverride` beside the Wikipedia pair). `NoteApi.CreateVaultAsync` refuses `webdav` with "Add a drive from the sidebar: a drive needs its server first."
- [ ] **Step 4: Run the tests** — expect PASS; run the whole `Kumbu.Server.Tests` filter `~Mount|~Wikipedia|~Admin` to catch the generalisation.
- [ ] **Step 5: Commit** — "Add the webdav vault kind, its switches and the admin's private networks".

### Task 2: The WebDAV client

**Files:**
- Create: `src/Kumbu.Server/Drives/DriveAddress.cs`, `src/Kumbu.Server/Drives/WebDavClient.cs`, `src/Kumbu.Server/Drives/DriveException.cs`
- Modify: `src/Kumbu.Server/Net/PublicAddresses.cs` (an overload taking allowed private networks), `src/Kumbu.Server/Program.cs` (register the named client)
- Create: `tests/Kumbu.Server.Tests/Drives/FakeWebDav.cs` (an `HttpMessageHandler` serving a tree from a dictionary, with ETags, `quota-used-bytes`, `oc:size`, `sync-collection` tokens, switches for 401, delay, redirect, oversized body)
- Test: `tests/Kumbu.Server.Tests/Drives/WebDavClientTests.cs`, `DriveAddressTests.cs`

**Interfaces:**
- Consumes: `DrivesOptions.Networks` (Task 1).
- Produces:
  - `DriveAddress.TryParse(string input, out Uri address, out string? error)`: https only, no user info, no query or fragment, path ends with `/` (added if missing).
  - `PublicAddresses.AddressAllowed(IPAddress address, IReadOnlyList<IPNetwork> privateNetworks)` and a `ConnectAsync` overload with the same list; loopback and link-local never allowed.
  - `record DriveCredentials(string Username, string Password)`.
  - `record DavEntry(string Path, bool IsFolder, long? Size, DateTimeOffset? Modified, string? ETag, long? FolderSize)`; `Path` relative to the base, decoded, starting with `/`.
  - `WebDavClient` (singleton, one `HttpClient` with `AllowAutoRedirect = false`, `UseCookies = false`, `UseProxy = false`, `ConnectCallback` through `PublicAddresses` with the admin's networks, a 10-second timeout per request):
    - `Task<DavEntry> ProbeAsync(Uri address, DriveCredentials c, CancellationToken ct)` (PROPFIND Depth 0)
    - `Task<IReadOnlyList<DavEntry>> ListAsync(Uri address, DriveCredentials c, string folder, CancellationToken ct)` (Depth 1, children only)
    - `Task<SyncResult?> SyncAsync(Uri address, DriveCredentials c, string folder, string? token, CancellationToken ct)`; `record SyncResult(string Token, IReadOnlyList<DavEntry> Changed, IReadOnlyList<string> Removed)`; null when the server doesn't support `sync-collection` (403/405/501 or `DAV:valid-sync-token` error with no token)
    - `Task<DavFile> GetAsync(Uri address, DriveCredentials c, string path, long maxBytes, CancellationToken ct)`; `sealed class DavFile : IAsyncDisposable { Stream Content; string? ETag; long? Length; string? ContentType }`
  - `DriveException(string Code, string Message)` with codes `unreachable`, `timeout`, `unauthorised`, `not-webdav`, `redirect` (message names the `Location`), `private-address`, `certificate`, `too-large`, `gone` (404), and the sentences of spec §3.2.

- [ ] **Step 1: Write the failing tests** — `DriveAddressTests`: `http://` refused with "HTTPS only"; `https://u:p@host/` refused; `?x` refused; trailing slash added. `WebDavClientTests` against `FakeWebDav`: `Probe_answers_a_collection`; `Probe_of_a_plain_web_page_is_not_webdav`; `A_401_is_unauthorised`; `A_redirect_is_refused_and_names_its_target`; `No_answer_within_ten_seconds_is_a_timeout` (fake delay, `FakeTimeProvider` not needed: use a short configured timeout in the test host); `List_returns_children_with_sizes_etags_and_folder_sizes` (`quota-used-bytes` and `oc:size` both read); `Propfind_decodes_hrefs_and_round_trips_them` (`/Notes/%C3%9Cber%20uns.md` ↔ `/Notes/Über uns.md`, names with `+` and `#`); `Propfind_ignores_hrefs_outside_the_base_and_caps_the_body` (body over 8 MB → `too-large`); `Sync_returns_changes_and_a_new_token`; `Sync_without_support_returns_null`; `Get_streams_and_refuses_over_the_cap`; `Get_of_a_missing_file_is_gone`. `PublicAddresses`: `A_private_address_is_refused_unless_its_network_is_listed`; `Loopback_and_link_local_are_refused_even_when_listed`.
- [ ] **Step 2: Run** `dotnet test --solution Kumbu.slnx --filter "FullyQualifiedName~Drives"` — expect FAIL.
- [ ] **Step 3: Implement** with `System.Xml.Linq` over the `DAV:` and `http://owncloud.org/ns` namespaces; `XmlReaderSettings { DtdProcessing = Prohibit, XmlResolver = null }`; read the body through a counting stream capped at 8 MB. Basic auth header per request, never logged; the server log gets the vault id, the method and the status only.
- [ ] **Step 4: Run** — expect PASS.
- [ ] **Step 5: Commit** — "Add a hardened WebDAV client for drives".

### Task 3: The drive's sealed settings and listing

**Files:**
- Create: `src/Kumbu.Server/Drives/DriveRecords.cs` (`DriveSettings`, `DriveListing`, `DriveLinkTargets`), `src/Kumbu.Server/Drives/DriveStore.cs`
- Modify: `src/Kumbu.Server/Vaults/VaultCatalog.cs` (collections `drives`, `drive_listings`, `drive_links` in `ContentCollections` and the re-keying passes), `src/Kumbu.Server/Vaults/UnlockedVault.cs` (a `Drive` member loaded on unlock for kind `webdav`)
- Test: `tests/Kumbu.Server.Tests/Drives/DriveStoreTests.cs`

**Interfaces:**
- Consumes: `VaultCatalog.SealForVault`/`OpenForVault`; `DavEntry` (Task 2).
- Produces:
  - `record DriveSettings(Uri Address, string Username, string Password, IReadOnlyList<string> Picks, string? SyncToken, DriveStatus Status)`; `enum DriveStatus { Ok, Unauthorised, OutOfSpace }`.
  - `record DriveFile(string Path, long Size, DateTimeOffset? Modified, string? ETag, bool Indexable)`; `DriveListing` = `ImmutableDictionary<VaultPath, DriveFile>` plus folders; `DriveFile.IsIndexable(string path)`: `.md`, `.txt` and the text types `AttachmentFormat` reads as text, and `.pdf`.
  - `record DriveLinkTarget(string Target, int Line)`; `record DriveLinks(IReadOnlyList<DriveLinkTarget> Targets, IReadOnlyList<string> Aliases)` per path.
  - `DriveStore`: `Task SaveSettingsAsync(UnlockedVault v, DriveSettings s, CancellationToken ct)`, `Task<DriveSettings> SettingsAsync(UnlockedVault v, CancellationToken ct)`, `Task SaveListingAsync(UnlockedVault v, DriveListing l, CancellationToken ct)`, `Task SaveLinksAsync(UnlockedVault v, VaultPath p, DriveLinks? links, CancellationToken ct)` (null removes).
  - `UnlockedVault.Drive` : `DriveState?` (`Listing`, `Links`, `Status`), null for every other kind; loaded with the vault.
- [ ] **Step 1: Write the failing tests** — `Settings_are_sealed_and_the_password_never_appears_in_mongo` (scan the raw `drives` document for the password and the username); `Listing_round_trips_and_names_are_sealed` (no file name in the raw `drive_listings` documents); `Rekeying_reseals_settings_listing_and_links`; `Deleting_the_vault_deletes_all_three`; `Storage_counts_the_listing_and_links` (the vault's size figure grows).
- [ ] **Step 2: Run** the filter `~DriveStoreTests` — FAIL.
- [ ] **Step 3: Implement**, each record its own purpose for `SealForVault` (`kumbu/v1/drive-settings`, `…/drive-listing`, `…/drive-links`), listing split into parts under 4 MB as `PdfAnalyses` does.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** — "Keep a drive's settings, listing and link targets sealed under its vault key".

### Task 4: Reading a drive through the store

**Files:**
- Create: `src/Kumbu.Server/Drives/DriveReader.cs`
- Modify: `src/Kumbu.Server/Vaults/EncryptedNoteStore.cs` (route a `webdav` vault's reads; refuse its writes in the one place mount writes are checked, line ~2182), `src/Kumbu.Server/Api/AttachmentApi.cs` or the file-serving endpoint (stream a drive file), `src/Kumbu.Server/Sharing/*`, `Accounts/DavShares.cs`, `Api/PairingApi.cs`, `Api/SyncApi.cs`, `Publishing/Publications.cs` (only their sentences: `MountStays("webdav")`)
- Test: `tests/Kumbu.Server.Tests/Drives/DriveReadTests.cs`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces:
  - `DriveReader.ReadTextAsync(UnlockedVault v, VaultPath path, CancellationToken ct)` → `(string Content, string ETag)?`; `DriveReader.OpenAsync(UnlockedVault v, VaultPath path, CancellationToken ct)` → `DavFile`; both update the listing entry when the ETag differs and drop it on `gone`, and raise `DriveReader.FileChanged(UnlockedVault, VaultPath)` (an event Task 6's indexer subscribes to).
  - In `EncryptedNoteStore`, for a `webdav` vault: `GetAsync` of a listed Markdown or text file → `StoredNote` with the live content, `Version` = ETag, `ReadOnly` = true, writer label = the drive's name; `ListNotesUnderAsync`/`ListNoteStampsAsync` and `ListAttachmentsUnderAsync` → from the listing (Markdown as notes, the rest as attachments, `Current.BlobId` = `drive:` + path id); `ReadNotesUnderAsync` → **empty** (spec §6.4); `OpenBlobAsync` with a `drive:` id → `DriveReader.OpenAsync`; every write (`TryCreate`, `TryReplace`, `TryCommit`, `TryTrash`, restore, checkpoints, `PutBlob`) → `NoteRefusedException(Refusals.DriveReadOnly, Refusals.DriveIsReadOnly(name))`.
- [ ] **Step 1: Write the failing tests** (with `FakeWebDav` behind the drive) — `Get_reads_live_and_stores_nothing` (after `GetAsync`, scan every collection's raw documents for a marker string in the file: none); `Listing_answers_without_asking_the_server` (fake counts requests: `ListNotesUnderAsync` makes none); `ReadNotesUnder_a_drive_is_empty`; `Every_write_is_refused_with_the_drive_sentence` (create, replace, move, trash, upload, checkpoint); `Get_of_a_file_removed_on_the_server_drops_it_from_the_listing`; `An_unreachable_server_is_a_drive_exception_not_a_500` (API `GET` of the note → 502 with the §6.1 sentence); `The_ways_out_are_refused` (invite, share, DAV share, pairing, sync key, publish: each with the drive sentence); `A_path_outside_the_picks_is_not_found`.
- [ ] **Step 2: Run** `~DriveReadTests` — FAIL.
- [ ] **Step 3: Implement** — keep drive branches together at the top of each method (`if (a.Vault.Drive is { } drive) return …`), no change to other vaults' paths.
- [ ] **Step 4: Run** — PASS; run `~EncryptedNoteStore|~Sharing|~Publications|~Sync` too.
- [ ] **Step 5: Commit** — "Read drives live through the store and refuse every write".

### Task 5: Adding, changing and removing a drive (API)

**Files:**
- Create: `src/Kumbu.Server/Api/DrivesApi.cs`, `src/Kumbu.Server/Drives/PendingConnections.cs`
- Modify: `src/Kumbu.Server/Program.cs` (map, register)
- Test: `tests/Kumbu.Server.Tests/Drives/DrivesApiTests.cs`

**Interfaces:**
- Consumes: Tasks 1–4; `MountPolicy.AllowedAsync(userId, "webdav")`; `VaultCatalog.CreateForUserAsync(..., kind: "webdav")`; the storage quota check the store uses.
- Produces (session callers only, as `WikipediaApi`; API keys get 403):
  - `POST /api/drives/connect` `{ address, username, password }` → `{ connection, server, name }` (probe; `connection` a random id held in `PendingConnections` for 15 minutes, bound to the session, holding the credentials in memory only; `name` the host).
  - `GET /api/drives/browse?connection=…&folder=/` or `?vault=…&folder=/` → `[{ name, path, size, folderSize, hasChildren }]`.
  - `GET /api/drives/count?connection=…|vault=…&folder=/Photos` → `{ files, indexable, capped }`, walk of Depth-1 requests stopping at 10,000 files.
  - `POST /api/drives` `{ connection, name, picks }` → `VaultView` (refused 409 for an address she has a drive for, naming it; 400 for no picks; 413 with "This vault is out of space." when the estimate passes her limit).
  - `PUT /api/drives/{vault}/picks` `{ picks }`; `PUT /api/drives/{vault}/password` `{ password }` (probes first); `GET /api/drives/{vault}/settings` → `{ address, username, passwordEnd, picks, indexed, indexBytes, status }`.
  - Removal goes through the existing vault deletion (owner, password confirmation).
- [ ] **Step 1: Write the failing tests** — `Connect_refuses_when_the_admin_hasnt_allowed_drives` (403, "Your admin doesn't allow drives."); `Connect_probes_and_returns_a_pending_connection`; `Each_connect_failure_has_its_sentence` (401, http, private address, redirect, timeout); `Browse_shows_sizes_and_nothing_is_picked`; `Count_stops_at_ten_thousand`; `Create_needs_a_pick_and_refuses_a_second_drive_on_the_address`; `Create_refuses_past_the_storage_limit`; `A_pending_connection_is_the_sessions_alone` (another session's id → 404); `Api_keys_cant_add_drives`; `Settings_show_only_the_passwords_last_four`; `Changing_picks_drops_the_unpicked_part_of_the_index`.
- [ ] **Step 2: Run** `~DrivesApiTests` — FAIL.
- [ ] **Step 3: Implement.** Estimate = indexable files × 30 KB (the prototype's figure, `DriveEstimate.BytesPerFile = 30_000`).
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** — "Let people add, change and remove drives".

### Task 6: The drive indexer

**Files:**
- Create: `src/Kumbu.Server/Drives/DriveIndexer.cs` (a `BackgroundService`), `src/Kumbu.Server/Drives/DriveSync.cs`
- Modify: `src/Kumbu.Server/Search/SearchIndex.cs` (make `EmbedAsync` reachable as `internal Task EmbedTextAsync(UnlockedVault, VaultPath, string version, IReadOnlyList<(int StartLine, int Part, string Text)> chunks, CancellationToken)`; skip `webdav` vaults in its own note loop), `src/Kumbu.Server/Attachments/PdfAnalyses.cs` (an `AnalyseTransientAsync(Stream pdf, CancellationToken)` that asks the sidecar and returns the pages' text without storing), `src/Kumbu.Server/Vaults/VaultCatalog.cs` (a way for the indexer to keep a vault open while a first index runs: `IDisposable KeepOpen(UnlockedVault)`)
- Test: `tests/Kumbu.Server.Tests/Drives/DriveIndexerTests.cs`

**Interfaces:**
- Consumes: Tasks 2–4.
- Produces: `DriveIndexer.Queue(UnlockedVault v, VaultPath path)`; `DriveIndexer.CheckAsync(UnlockedVault v, CancellationToken ct)` (one change check: `SyncAsync` per pick, or a Depth-1 walk comparing ETags; then re-index changed, remove removed); `DriveIndexer.IndexPickAsync(UnlockedVault v, string folder, CancellationToken ct)` (first index under `KeepOpen`); the timer runs `CheckAsync` every 15 minutes for each open drive, never opening a locked one. Concurrency: 2 reads at once per drive, 8 server-wide (`DriveIndexer.PerDrive`, `ServerWide`).
- [ ] **Step 1: Write the failing tests** — `Indexing_stores_embeddings_and_link_targets_but_no_text` (marker scan of every collection after indexing a Markdown file, a text file and a PDF); `Sync_collection_reindexes_only_what_changed` (fake counts GETs); `Without_sync_collection_etags_are_compared`; `A_removed_file_leaves_the_index`; `A_moved_file_reuses_its_embeddings` (the embedding driver isn't called again for the same text); `Indexing_stops_at_the_storage_limit_and_marks_the_drive` (status `OutOfSpace`, new files listed, not embedded); `A_401_during_a_check_marks_the_drive_and_stops_checking` (status `Unauthorised`; the next timer turn makes no request until the password is replaced); `A_locked_drive_isnt_checked`; `A_first_index_keeps_the_drive_open_until_done_then_it_locks_when_idle`; `Two_drives_on_one_server_keep_separate_indexes`; `An_unreachable_server_leaves_the_index_as_it_was`.
- [ ] **Step 2: Run** `~DriveIndexerTests` — FAIL.
- [ ] **Step 3: Implement.** Markdown: `Chunker.Split(new Note(path, text), bound)` and `LinkExtract.Of(path, text)` cut down to `DriveLinks` (targets, lines, aliases). PDF: `AnalyseTransientAsync`, then `Chunker.SplitPage` as `IndexPdfAsync` does. The `version` is the ETag (or size + time when the server gives none).
- [ ] **Step 4: Run** — PASS; run `~SearchIndex` too.
- [ ] **Step 5: Commit** — "Index drives' picked folders without keeping their text".

### Task 7: Search and links over drives

**Files:**
- Modify: `src/Kumbu.Server/Vaults/EncryptedNoteStore.cs` (`SearchAsync`: a loop over the drive's indexable files beside the PDF loop, cosine only; `GraphAsync` for a drive from `DriveLinks`), `src/Kumbu.Core/Search/SectionSearch.cs` (drive hits: excerpt read live through `INoteReader.ReadAsync`, at most the shown count; file name as title hit; `--words`, `--tag`, exact matches leave drives out with one line), `src/Kumbu.Server/Api/NoteApi.cs` (search page: same), `src/Kumbu.Core/Sh/Commands/Backlinks.cs` (source line read live, `path:line` alone when unreachable)
- Test: `tests/Kumbu.Server.Tests/Drives/DriveSearchTests.cs`, `tests/Kumbu.Core.Tests/Search/SectionSearchDriveTests.cs`

**Interfaces:**
- Consumes: Tasks 3, 4, 6.
- Produces: `VaultInfo.Drive` (bool) so Core can tell a drive (beside `Mount`); `SemanticHit` unchanged.
- [ ] **Step 1: Write the failing tests** — `Semsearch_finds_a_drive_section_by_meaning_and_reads_its_excerpt_live`; `Drive_hits_and_vault_hits_merge_by_score`; `The_file_name_counts_as_a_title_hit`; `Words_and_tags_leave_drives_out_and_say_so`; `Only_shown_hits_are_read_live` (fake counts GETs ≤ limit); `An_unreachable_drive_keeps_its_hits_with_excerpt_unavailable`; `Links_and_backlinks_resolve_within_the_drive`; `Backlinks_show_path_and_line_when_the_drive_cant_be_reached`.
- [ ] **Step 2: Run** `~Drive` in both test projects — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; run `~Search|~Backlinks|~Graph`.
- [ ] **Step 5: Commit** — "Find drive files by meaning and follow their links".

### Task 8: The shell for agents

**Files:**
- Modify: `src/Kumbu.Core/Sh/Commands/Ls.cs` (mark), `Rg.cs` (live on a drive path with the cap; drives left out without a path), `src/Kumbu.Core/Sh/Commands/Cat.cs` and the shared "written by others" framing (drive content framed as shared vaults' is), the "not in the picks" sentence where a path isn't found in a drive
- Test: `tests/Kumbu.Core.Tests/Sh/DriveShellTests.cs` (with a fake `INoteReader` whose `VaultInfoAsync` says `Drive`), and one end-to-end in `tests/Kumbu.Server.Tests/Drives/DriveShellEndToEndTests.cs`

**Interfaces:**
- Consumes: `VaultInfo.Drive` (Task 7), `Refusals.DriveIsReadOnly` (Task 1).
- Produces: `RgLimits.DriveFiles = 200`, `RgLimits.DriveBytes = 20 * 1024 * 1024`.
- [ ] **Step 1: Write the failing tests** — `Ls_root_marks_a_drive` (exact suffix `(drive, live from cloud.example.org, read-only preview)`); `A_path_outside_the_picks_names_the_picks`; `Cat_frames_drive_content_as_written_by_others`; `Rg_on_a_drive_reads_live_and_stops_at_the_cap_with_its_sentence`; `Rg_without_a_path_leaves_drives_out_and_says_so`; `Write_edit_mv_rm_mkdir_on_a_drive_get_the_drive_sentence` (end-to-end, through the MCP tools).
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** — "Let agents read drives through the shell".

### Task 9: The web app: Drives in the sidebar, adding and the picker

**Files:**
- Modify: `web/src/index.css` and `web/src/theme/schemes.ts` (`--kind-drive` in every scheme, warm pink, contrast-checked as `apply.test.ts` does), `web/src/vaults/VaultsList.tsx` (group "Drives" between "Yours" and "Sources"), `web/src/vaults/VaultKindMark.tsx` (server symbol, "preview" pill), `web/src/shell/NewVaultDialog.tsx` (the "A drive" choice where allowed), `web/src/api/` (a `drives.ts` client for Task 5's endpoints)
- Create: `web/src/drives/AddDriveDialog.tsx`, `web/src/drives/FolderPicker.tsx`, `web/src/drives/DriveSettings.tsx`
- Test: `web/src/drives/AddDriveDialog.test.tsx`, `FolderPicker.test.tsx`, `DriveSettings.test.tsx`, `web/src/vaults/VaultsList.test.tsx` (extend)

**Interfaces:**
- Consumes: Task 5's endpoints; `VaultView.kind === "webdav"`.
- [ ] **Step 1: Write the failing tests** — `Drives_group_sits_between_yours_and_sources_and_shows_the_preview_pill`; `Add_is_hidden_when_the_admin_hasnt_allowed_drives`; `Connect_shows_each_refusal_sentence`; `Picker_starts_with_nothing_ticked_and_add_disabled`; `Ticking_a_folder_ticks_its_subfolders_and_unticking_one_makes_the_parent_partial` (`aria-checked="mixed"`); `Counts_fill_in_and_show_10000_plus`; `Folders_over_20_GB_show_their_size_as_a_warning`; `Summary_shows_size_files_and_the_index_estimate`; `Settings_change_folders_reopens_the_picker_with_current_picks`; `Remove_says_nothing_on_the_server_changes`; for Task 13: `Sign_in_with_nextcloud_opens_the_login_tab_and_waits` (`window.open` with `noopener`, polls every 2 s, Cancel calls DELETE), `Sign_in_success_goes_on_to_the_picker`, `A_foreign_origin_refusal_shows_its_sentence`, `Settings_of_a_signed_in_drive_offer_sign_in_again`, `Removing_a_signed_in_drive_says_it_is_revoked_or_where_to_revoke_by_hand`.
- [ ] **Step 2: Run** `pnpm -C web test --run drives VaultsList` — FAIL.
- [ ] **Step 3: Implement** after the prototype (`https://claude.ai/artifact/JdphkZ2auShpPAw1gJ1Vna`) and spec §10; on a phone the picker's counts fold under the name.
- [ ] **Step 4: Run** — PASS; `pnpm -C web build`.
- [ ] **Step 5: Commit** — "Add drives to the web app: sidebar, adding and the folder picker".

### Task 10: The web app: reading drive files and search hits

**Files:**
- Modify: `web/src/note/NoteView.tsx` (a drive file: "Read live from … just now", the "Preview · read-only" pill, no Write mode, no flags, the read-only line of spec §6.1, the unreachable state with "Try again"), `web/src/shell/TreeDrawer.tsx` (a drive's tree from the listing; gear to settings; "Indexing n of m" / "Index stopped: out of space" / "The server refused the password"), the search page's hit list (drive colour, "drive, read live", "Excerpt unavailable"), attachment views (images, PDFs streamed; any other file a download)
- Test: `web/src/note/NoteView.drive.test.tsx`, `web/src/shell/TreeDrawer.drive.test.tsx`, the search page's test file (extend)
- [ ] **Step 1: Write the failing tests** — `A_drive_note_has_no_write_mode_and_says_where_it_was_read`; `An_unreachable_drive_shows_the_sentence_and_try_again`; `Tree_shows_index_progress_and_status`; `Search_marks_drive_hits_and_their_unavailable_excerpts`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS; `pnpm -C web build`.
- [ ] **Step 5: Commit** — "Read drive files in the web app".

### Task 11: Admin and documentation

**Files:**
- Modify: `web/src/routes/admin/Users.tsx` (+ test: the WebDAV switch per person beside Wikipedia), `README.md` (configuration: `KUMBU_MOUNTS_WEBDAV`, `KUMBU_DRIVES_PRIVATE_NETWORKS`; a "Drives" paragraph), `docs/concept.md` (drives: live view, sealed index), `docs/security-architecture.md` (outbound fetch to drives, the address checks, what is kept), `compose.yaml` comments if it lists mount settings
- [ ] **Step 1: Write the failing test** `Admin_switches_drives_per_person` in `Users.test.tsx`. **Step 2: Run** — FAIL. **Step 3: Implement** and write the docs. **Step 4: Run** `pnpm -C web test --run Users` — PASS.
- [ ] **Step 5: Commit** — "Document drives and let the admin switch them per person".

### Task 13: Signing in with Nextcloud (Login Flow v2)

*Added 2026-12-13 17:20 when Chris moved Nextcloud sign-in into 1.1.0 (spec §3.4, ADR 0204). Runs after Task 5 and before Task 9; its web part is in Task 9. Task 12 stays last.*

**Files:**
- Create: `src/Kumbu.Server/Drives/NextcloudLogin.cs`
- Modify: `src/Kumbu.Server/Drives/WebDavClient.cs` (the same hardened `HttpClient` for the flow's requests; `User-Agent: Kumbu² (drive)` on every drive request), `src/Kumbu.Server/Drives/DriveRecords.cs` (`DriveSettings.SignedInWithNextcloud`), `src/Kumbu.Server/Drives/PendingConnections.cs` (a pending connection may hold a sign-in in progress), `src/Kumbu.Server/Api/DrivesApi.cs`, the vault deletion path for drives (revoke)
- Create: `tests/Kumbu.Server.Tests/Drives/FakeNextcloud.cs` (an `HttpMessageHandler`: `index.php/login/v2`, the poll endpoint answering 404 until a test "grants", `ocs/v2.php/cloud/user`, `ocs/v2.php/core/apppassword` DELETE recording revocations, WebDAV under `remote.php/dav/files/{id}/` via `FakeWebDav`; switches for a foreign-origin login URL, poll endpoint and `server`)
- Test: `tests/Kumbu.Server.Tests/Drives/NextcloudLoginTests.cs`

**Interfaces:**
- Consumes: `WebDavClient`, `DriveAddress`, `PendingConnections` and the connect/create endpoints (Tasks 2, 5); `DriveStore` (Task 3).
- Produces:
  - `NextcloudLogin.StartAsync(Uri instance, CancellationToken ct)` → `record LoginStart(Uri LoginUrl, Uri PollEndpoint, string Token)`; `PollAsync(LoginStart start, CancellationToken ct)` → `record NextcloudGrant(Uri Server, string LoginName, string AppPassword)?` (null = not yet); `UserIdAsync(NextcloudGrant g, ct)`; `RevokeAsync(Uri server, DriveCredentials c, ct)`. Every URL checked against the instance's origin (scheme, host, port); `DriveException` code `foreign-origin` with "This server's sign-in points somewhere else. Use a username and app password instead."
  - `POST /api/drives/nextcloud` `{ address }` → `{ flow, loginUrl }` (session callers only; 403 when drives aren't allowed; 429-style refusal past **3** flows per person: "Finish or cancel a sign-in first.").
  - `POST /api/drives/nextcloud/{flow}/poll` → `{ state: "waiting" }` or `{ state: "signed-in", connection, server, name, username }` (the `connection` is a normal pending connection for browse/count/create); at most one request to Nextcloud per poll call and per 2 seconds per flow.
  - `DELETE /api/drives/nextcloud/{flow}` → cancel; revokes if already signed in.
  - Expiry after **20 minutes**, and a signed-in pending connection that expires or is cancelled without becoming a drive: revoke, best effort, logged without the password.
  - `POST /api/drives` with a signed-in connection stores `SignedInWithNextcloud = true`; `GET /api/drives/{vault}/settings` adds `signedInWithNextcloud`; `POST /api/drives/{vault}/nextcloud` starts "Sign in again" (same flow; on success probe, save, then revoke the old password).
  - Removing a drive with `SignedInWithNextcloud` revokes its password, best effort; the removal never waits on or fails for it, and its answer says `{ revoked: true|false }` so the web app can name where to revoke by hand.
- [ ] **Step 1: Write the failing tests** — `Start_returns_only_the_login_url_to_the_browser` (no token in the JSON); `Poll_waits_until_granted_then_returns_a_pending_connection`; `The_dav_address_uses_the_user_id_from_ocs` (login name an e-mail address, id `chris`); `A_login_url_off_the_instance_origin_is_refused`; `A_poll_endpoint_off_the_instance_origin_is_refused_without_fetching_it`; `A_granted_server_off_the_instance_origin_is_refused_and_revoked`; `The_flow_obeys_the_drive_address_rules` (http, private address, redirect at `login/v2`); `Cancel_after_sign_in_revokes_the_grant`; `An_expired_signed_in_connection_is_revoked` (fake clock, 2037); `Another_sessions_flow_is_unknown`; `A_fourth_flow_is_refused`; `Removing_a_signed_in_drive_revokes_its_password`; `Removing_a_drive_with_a_typed_password_revokes_nothing`; `Sign_in_again_revokes_the_old_password_after_the_new_one_works`; `Neither_token_nor_password_reaches_a_log` (log capture as in Task 2's log test); `Drive_requests_say_who_they_are` (User-Agent).
- [ ] **Step 2: Run** `~NextcloudLoginTests` — FAIL.
- [ ] **Step 3: Implement.** The poll is a form POST `token=…`; the OCS calls send `OCS-APIRequest: true` and `Accept: application/json`; answers read through the same 8 MB cap. Check Nextcloud's current Login Flow v2 documentation for field names before coding.
- [ ] **Step 4: Run** — PASS, and `~Drives` as a whole.
- [ ] **Step 5: Commit** — "Let people sign in to Nextcloud for a drive".

### Task 12: Whole-branch check

- [ ] Merge `origin/development/1.1.0` into the branch; resolve with both sides' intent (PR 680 removes the Wikipedia kind: `IsMount` keeps `webdav`).
- [ ] `dotnet test --solution Kumbu.slnx`, `pnpm -C web test --run`, `pnpm -C web build`, `pnpm -C packages/eidolon-core test` — all pass.
- [ ] Commit any fixes — "Bring drives up to date with development".
