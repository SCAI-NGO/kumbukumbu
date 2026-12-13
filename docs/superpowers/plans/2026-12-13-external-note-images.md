# Images of external notes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Wikipedia article stores its free Commons images as 960 px thumbnails, read-only attachments of the source bound to the note, and embeds them with caption, author and licence; people see them, offline too, and agents read them with `img`.

**Architecture:** Built on the external notes rebuild (plan `2026-12-13-external-notes.md`, merged first). The converter leaves a placeholder for each Commons image in the canonical body (`NoteSource.Bodies`), and `ArticleNote.Compose` turns each placeholder into an embed with its attribution line, or into today's link where the picture isn't stored, so every language, the relink pass and a move resolve the paths afresh. The pictures lie in `{folder}/.wikipedia/{note name}/` (the agreed convention `.{source}/{note name}/`, shared with Zotero's PDF), written by the source only and carried by every move, copy, trash and restore of their note. The Wikipedia client gains `commons.wikimedia.org` and `upload.wikimedia.org`.

**Tech Stack:** .NET 11 / C#, xUnit v3, MongoDB, AngleSharp; React + TypeScript, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-external-note-images-design.md` (ADR 0200), on top of `docs/superpowers/specs/2026-12-13-external-notes-design.md`.

## Global Constraints

- British English in code, comments, docs and UI strings; new source files start with `// SPDX-License-Identifier: AGPL-3.0-or-later`; every UI string in all 12 locales (`i18n.test.ts`).
- Tests first. A `FakeTimeProvider` in a Mongo-writing test starts in 2037. No network: Wikipedia and Commons are faked (`tests/Kumbu.Server.Tests/Wikipedia/FakeWikipediaWorld.cs`).
- Server tests in this container: `/home/user/bin/run-server-tests.sh <ClassFilter>...` (see the project's cloud test notes); build on the host first.
- Only files on Commons are stored (`src` contains `/wikipedia/commons/`); MIME `image/jpeg`, `image/png`, `image/gif`, `image/webp`, `image/svg+xml`, `image/tiff`; everything else stays a link.
- Thumbnail width **960** (`iiurlwidth=960`); a file narrower comes at its own width. At most **2 MB** a thumbnail, **30** images per article across languages (main language first, reading order, then each further language's new ones).
- Hosts added: `commons.wikimedia.org` (API), `upload.wikimedia.org` (thumbnails, path under `/wikipedia/commons/thumb/` or `/wikipedia/commons/`). HTTPS, default port, no user info, no redirects, as `WikipediaClient.GetAsync`.
- Folder of a note's pictures: `{note folder}/.wikipedia/{note name without .md}/`, through `SourceFolders.For(VaultPath note, string type)`.
- Attribution line, after each embed: `*{caption}* · {author} · [{licence}]({Commons file page})`; author from `Artist`, else `Credit`, as plain text cut to 200 characters, else "Unknown author"; licence `LicenseShortName`.
- The agents' `"external"` limiter counts API calls (Wikipedia, Wikidata, Commons API), never thumbnails.
- No new switch; `KUMBU_WIKIPEDIA` off: no fetch, stored pictures readable.

## Review Focus

1. **Commons file names with spaces, `?`, `#`, `%`, `&`, non-Latin script or a `File:`/`Datei:` prefix.** Sent as escaped titles, stored under a safe name, the embed resolves. Test in Task 1 (`Placeholder_keeps_odd_file_names`) and Task 3 (`Titles_with_odd_characters_are_escaped`).
2. **Commons' answer lacks `thumburl`, `extmetadata` or `sha1`, or its `Artist` holds `<script>` and links.** The picture stays a link, or the author is plain text without markup. Tests in Task 3 (`Missing_thumburl_is_left_out`) and Task 1 (`Author_html_becomes_plain_text`).
3. **Bytes that aren't what Commons said** (WebP under `image/jpeg`, a 3 GB `Content-Length`, a header claiming 100,000 px). Left as a link, body never read past 2 MB, the article still comes. Tests in Task 3 and Task 4.
4. **The note is renamed or moved while an update runs.** The update's `changed-meanwhile` path leaves no picture orphaned under the old folder. Test in Task 4 (`Rename_during_update_leaves_no_orphans`).
5. **A folder with articles moved, copied to another vault, trashed and restored.** Every article's pictures follow in the same changeset, and embeds resolve afterwards. Test in Task 2 (`Folder_move_carries_every_articles_pictures`).

---

### Task 1: Placeholders in the canonical text, embeds on composing

**Files:**
- Modify: `src/Kumbu.Core/Wikipedia/ArticleConverter.cs` (Commons images, including the infobox's, become placeholders; `ConvertedArticle` lists the files)
- Modify: `src/Kumbu.Core/Wikipedia/ArticleNote.cs` (`Compose` and `Searchable` resolve placeholders)
- Modify: `src/Kumbu.Core/Notes/NoteSource.cs` (`Images`)
- Create: `src/Kumbu.Core/Notes/SourceFolders.cs`
- Test: `tests/Kumbu.Core.Tests/Wikipedia/ArticleConverterTests.cs`, `tests/Kumbu.Core.Tests/Wikipedia/ArticleNoteImagesTests.cs`

**Interfaces:**
- Produces:
  - `record ConvertedArticle(string Body, IReadOnlyList<KeyValuePair<string,string>> Properties, IReadOnlyList<string> Images)`: the Commons file names (without namespace, spaces as `_`) in reading order, each once, infobox first.
  - Placeholder in the body: `![{alt}](kumbu-source-image:{Title(file)})`, on a line of its own; `ArticleNote.ImageScheme = "kumbu-source-image:"`.
  - `record SourceImage(string Stored, string Sha1, string Author, string Licence)` in `Kumbu.Core.Notes`; `NoteSource` gains a last parameter `IReadOnlyDictionary<string, SourceImage>? Images = null`, keyed by Commons file name. `Stored` is the file name inside the note's folder.
  - `static VaultPath SourceFolders.For(VaultPath note, string type)` → `{note's folder}/.{type}/{note name without .md}`; `static bool SourceFolders.IsWithin(VaultPath path)`: some segment is `.{known source type}` (`wikipedia`, `zotero`).
  - `ArticleNote.Compose(NoteSource source, string language, Func<string,string,string?> pathFor, VaultPath note)`: the existing overload plus the note's own path; `Searchable` turns placeholders into their alt text.

- [ ] **Step 1: Write the failing tests** (`ArticleConverterTests`, on the existing fixtures `en-Friedrich_Schiller.html` and `de-Friedrich_Schiller.html`):
  - `Commons_images_become_placeholders`: the body has `](kumbu-source-image:` lines; no `commons.wikimedia.org/wiki/File:` link remains for a Commons image.
  - `Local_files_stay_links`: a fixture image whose `src` has `/wikipedia/en/` gives `[Image: …](https://en.wikipedia.org/wiki/File:…)` as today.
  - `Infobox_image_first`: `Images[0]` is the infobox's file and its placeholder stands before the first paragraph.
  - `Gallery_in_order` and `Same_file_twice_listed_once`: `Images` has no duplicates; the body has two placeholders for it.
  - `Placeholder_keeps_odd_file_names`: a fixture snippet with `Ève & "Ö"?#%.jpg` round-trips to the same name.
- [ ] **Step 2: Write the failing tests** (`ArticleNoteImagesTests`):
  - `Stored_image_becomes_embed_and_attribution`: with `Images["Schiller.jpg"] = new("Schiller.jpg", "ab…", "Ludovike Simanowiz", "Public domain")` and note `/Thinkers/Friedrich Schiller.md`, the content holds `![Schiller in 1793](/Thinkers/.wikipedia/Friedrich%20Schiller/Schiller.jpg)` and the next line `*Schiller in 1793* · Ludovike Simanowiz · [Public domain](https://commons.wikimedia.org/wiki/File:Schiller.jpg)`.
  - `Unstored_image_stays_link`: no entry gives `[Image: Schiller in 1793](https://commons.wikimedia.org/wiki/File:Schiller.jpg)`.
  - `Moved_note_resolves_new_folder`: the same source composed for `/Poets/Schiller.md` embeds `/Poets/.wikipedia/Schiller/Schiller.jpg`.
  - `Author_markdown_is_escaped`: an author `A*B [x]` appears as `A\*B \[x\]`.
  - `Searchable_shows_alt_text_only`.
- [ ] **Step 3: Run** `dotnet test tests/Kumbu.Core.Tests --filter "FullyQualifiedName~ArticleConverterTests|FullyQualifiedName~ArticleNoteImagesTests"` → FAIL.
- [ ] **Step 4: Implement.** `Image()` in the converter returns the placeholder when the `src` is on Commons, else today's link; the infobox branch (`// The infobox's pictures stay…`) emits its first image's placeholder at the top of the body. Compose replaces placeholders after relinking, URL-encoding the path as `MarkdownLink` does. Update every `Compose` caller in `WikipediaArticles` to pass the note's path.
- [ ] **Step 5: Run** the same filter → PASS; then `dotnet test tests/Kumbu.Core.Tests` → PASS.
- [ ] **Step 6: Commit** "Leave a placeholder for each Commons image and embed the stored ones".

### Task 2: Source-bound attachments: written by the source, carried with their note

Skip what the Zotero build's Task 4 has already merged (`StoredAttachment.SourceOf`); use it as it is.

**Files:**
- Modify: `src/Kumbu.Core/Attachments/StoredAttachment.cs` (`VaultPath? SourceOf = null`: the note it belongs to)
- Modify: `src/Kumbu.Server/Vaults/EncryptedNoteStore.cs` (source rule for attachments; `Hides` for API keys and WebDAV)
- Modify: `src/Kumbu.Core/Notes/TreeWriter.cs`, `TreeWriter.Across.cs`, `NoteMover.cs` (carry `SourceFolders.For(note)` with the note)
- Modify: `src/Kumbu.Core/Notes/Refusals.cs`
- Test: `tests/Kumbu.Server.Tests/Wikipedia/SourceAttachmentsStoreTests.cs`

**Interfaces:**
- Consumes: `SourceFolders` (Task 1).
- Produces: a source write (`WriterRef.ForSource(NoteSources.Wikipedia)`) may create, replace and trash attachments under `SourceFolders.For(note)` with `SourceOf = note`; `Refusals.SourceAttachment = "This picture belongs to {note}: it moves and goes with its note."`.

- [ ] **Step 1: Write the failing tests:** `Person_write_to_source_folder_refused`; `Agent_write_refused`; `Picture_move_alone_refused`; `Picture_trash_alone_refused`; `Person_cannot_create_dot_source_folder`; `Note_rename_carries_pictures_in_one_changeset`; `Note_move_to_folder_carries_pictures`; `Folder_move_carries_every_articles_pictures`; `Copy_to_other_vault_carries_pictures_with_source`; `Copy_within_vault_refused_pictures_untouched`; `Trash_and_restore_carry_pictures`; `Archive_carries_pictures`; `Api_key_lists_leave_out_pictures` and `Dav_propfind_leaves_out_pictures_put_refused` (in `ExternalNotesHiddenTests` style); `Session_lists_pictures`.
- [ ] **Step 2: Run** `run-server-tests.sh SourceAttachmentsStoreTests` → FAIL.
- [ ] **Step 3: Implement.** Wherever a batch moves, copies, trashes, archives or restores a note with a `Source`, add the attachments whose `SourceOf` is that note to the same batch at `SourceFolders.For(target)`, with `SourceOf` updated; the store refuses any other write to an attachment with `SourceOf` unless the writer is its source or the change rides with its note (the `LinkRewrites` pattern).
- [ ] **Step 4: Run** → PASS; then the external-notes classes (`SourceNotesStoreTests ExternalNotesTravelTests ExternalNotesHiddenTests`) → PASS.
- [ ] **Step 5: Commit** "Keep a source's pictures beside its note, read-only, moving with it".

### Task 3: The client asks Commons and fetches thumbnails

**Files:**
- Modify: `src/Kumbu.Server/Wikipedia/WikipediaClient.cs`, `src/Kumbu.Core/Wikipedia/IWikipedia.cs` (or where `IWikipedia` lives now)
- Modify: `tests/Kumbu.Server.Tests/Wikipedia/FakeWikipediaWorld.cs`
- Test: `tests/Kumbu.Server.Tests/Wikipedia/WikipediaClientTests.cs`

**Interfaces:**
- Produces:
  - `record CommonsImage(string File, string Mime, int Width, string Sha1, Uri Thumb, string ArtistHtml, string? CreditHtml, string Licence)`.
  - `Task<IReadOnlyList<CommonsImage>> IWikipedia.ImagesAsync(IReadOnlyList<string> files, CancellationToken ct)`: one `commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2&prop=imageinfo&iiprop=url%7Cmime%7Csize%7Csha1%7Cextmetadata&iiurlwidth=960&iiextmetadatafilter=Artist%7CCredit%7CLicenseShortName&titles=File:…` per 50 files; files Commons doesn't know, without `thumburl` or `sha1`, or of another MIME type are left out.
  - `Task<byte[]?> IWikipedia.ThumbnailAsync(Uri thumb, CancellationToken ct)`: null over 2 MB (by `Content-Length` or while reading); throws for a URL off `upload.wikimedia.org` or outside `/wikipedia/commons/`.
  - `const int WikipediaClient.MaxThumbnailBytes = 2 * 1024 * 1024`, `ThumbnailWidth = 960`, `MaxImages = 30` (the last used by Task 4).

- [ ] **Step 1: Write the failing tests** (stub handler, recorded Commons JSON for two files in `Fixtures/commons-imageinfo.json`): `Images_batches_by_50`; `Width_960_always_asked`; `Missing_thumburl_is_left_out`; `Other_mime_left_out`; `Titles_with_odd_characters_are_escaped`; `Thumbnail_off_upload_host_throws`; `Thumbnail_outside_commons_path_throws`; `Thumbnail_over_2MB_is_null_without_reading_body` (3 GB `Content-Length`, body stream asserts not read); `Thumbnail_redirect_not_followed`; `Thumbnail_429_sets_the_hold` (a following `ArticleAsync` throws busy).
- [ ] **Step 2: Run** `run-server-tests.sh WikipediaClientTests` → FAIL.
- [ ] **Step 3: Implement** through `GetAsync`, its host check extended to the two hosts; the thumbnail path check is in `ThumbnailAsync` before `GetAsync`. The fake world serves both.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Ask Commons for an article's images and fetch their thumbnails".

### Task 4: Adding and updating bring the pictures

**Files:**
- Modify: `src/Kumbu.Server/Wikipedia/WikipediaArticles.cs` (or a new `src/Kumbu.Server/Wikipedia/ArticleImages.cs` for the selection and checks, since the file is long)
- Test: `tests/Kumbu.Server.Tests/Wikipedia/ArticleImagesTests.cs`

**Interfaces:**
- Consumes: Tasks 1–3; `AttachmentFormat`/`AttachmentPixels` header checks, `ImageMetadata` stripping, the store's quota.
- Produces: `AddOutcome` gains `int Images` and `int ImagesLeft` (stored / left as links); `ArticleImages.Select(IReadOnlyDictionary<string, ConvertedArticle> byLanguage, string main) → IReadOnlyList<string>` (≤ 30, main first); proposals keep the `Images` metadata in the proposed `NoteSource` and fetch thumbnails when applied.

- [ ] **Step 1: Write the failing tests:** `Add_stores_pictures_and_embeds_them` (note content has embeds; attachments at `.wikipedia/{name}/` with `SourceOf`, writer the source); `One_write_for_note_and_pictures` (a store failure leaves neither); `Thirty_cap_main_language_first`; `Failed_thumbnail_stays_link_article_comes`; `Mime_mismatch_stays_link`; `Oversized_header_stays_link`; `Metadata_stripped`; `Storage_full_leaves_links_and_says_so`; `Update_fetches_only_changed_sha1`; `Update_removes_dropped_pictures`; `Rename_during_update_leaves_no_orphans`; `Switched_off_pictures_stay_readable`; `Proposal_applied_writes_pictures`; `Agents_limit_counts_api_calls_not_thumbnails` (an agent's add with 30 pictures takes from the `"external"` limiter exactly as many slots as it made API calls); `Author_html_becomes_plain_text` (`<a href=…>Ludovike <b>Simanowiz</b></a><script>x</script>` → `Ludovike Simanowiz`, cut at 200).
- [ ] **Step 2: Run** `run-server-tests.sh ArticleImagesTests` → FAIL.
- [ ] **Step 3: Implement.** After the texts are fetched and converted: select, `ImagesAsync`, `ThumbnailAsync` each (skipping a file whose `Sha1` the note already stores), check and strip, then one `NoteBatch` with the note and the `AttachmentCreates`/`AttachmentReplaces`/`AttachmentTrashes`. A stored name is the Commons name made safe for a vault path (`NoteNames` rules; on a clash a numbered suffix). Author: AngleSharp text content of `ArtistHtml`, else `CreditHtml`, whitespace collapsed, cut to 200, else "Unknown author".
- [ ] **Step 4: Run** → PASS; then `WikipediaArticlesTests ArticleProposalsTests` → PASS.
- [ ] **Step 5: Commit** "Store an article's free images when it is added or updated".

### Task 5: Agents: the outcome counts the pictures, `img` reads them

**Files:**
- Modify: `src/Kumbu.Server/Wikipedia/ShellExternal.cs`, the `external` help text
- Test: `tests/Kumbu.Server.Tests/Wikipedia/ShellExternalTests.cs`

- [ ] **Step 1: Write the failing tests:** `Add_line_counts_images` (`added /Thinkers/Friedrich Schiller: Deutsch, English, 12 images (2 left as links)`; without left-outs no parenthesis; with no images no images part); `Update_line_counts_changed_images`; `Img_reads_stored_picture` (`img /V/Thinkers/.wikipedia/Friedrich Schiller/Schiller.jpg` returns an image part); `Cat_shows_embed_paths`; `Proposal_line_counts_images`.
- [ ] **Step 2: Run** `run-server-tests.sh ShellExternalTests` → FAIL.
- [ ] **Step 3: Implement** from `AddOutcome.Images`/`ImagesLeft`; help text: "Images from Wikimedia Commons come with the article; look at one with img."
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "Tell agents how many images an article brought".

### Task 6: Web app: pictures hidden from the tree and the gallery, shown in the article

**Files:**
- Modify: `web/src/shell/treeFilter.ts` (or where the tree's entries are built), `web/src/attachments/GalleryPage.tsx`
- Test: the files' existing tests, plus `web/src/note/externalImages.test.tsx`

- [ ] **Step 1: Write the failing tests:** `tree leaves out .wikipedia folders and their files`; `gallery leaves out source pictures`; `an article's embed renders from the vault as a blob URL` (no `src` contains `upload.wikimedia.org`); `the attribution line renders as text with its link`; `offline, an article shows its pictures` (mirror fake with the attachment).
- [ ] **Step 2: Run** `pnpm -C web test --run treeFilter GalleryPage externalImages` → FAIL.
- [ ] **Step 3: Implement** with one predicate `isSourceFolderPath(path: string): boolean` (a segment `.wikipedia` or `.zotero`) in `web/src/vaults/sourceFolders.ts`, used by both.
- [ ] **Step 4: Run** → PASS; then `pnpm -C web test --run` and `pnpm -C web build` → PASS.
- [ ] **Step 5: Commit** "Show an article's pictures in it, not in the tree or the gallery".

### Task 7: Docs

**Files:**
- Modify: `README.md` (Wikipedia section: images, 960 px, 30 per article, 2 MB, counted in storage), `docs/security-architecture.md` (the client's hosts row: `commons.wikimedia.org`, `upload.wikimedia.org`, the thumbnail path check, bytes checked and decoded only in the sidecar), the mount vaults spec's §10.3 gets a line "Replaced by the images of external notes spec".

- [ ] **Step 1: Edit** the three files.
- [ ] **Step 2: Run** `dotnet test --solution Kumbu.slnx` and `pnpm -C web test --run` once for the whole branch → PASS.
- [ ] **Step 3: Commit** "Document the images of external notes".
