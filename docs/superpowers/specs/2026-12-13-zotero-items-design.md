# Zotero items as external notes

- **Date:** 2026-12-13
- **Decided by:** Chris (design round, 2026-12-13, with a clickable prototype and a test library)
- **Builds on:** [external notes](2026-12-13-external-notes-design.md) (ADRs 0188–0190), which it follows wherever this
  spec says nothing else; it replaces §10.2 of [mount vaults](2026-12-12-mount-vaults-design.md) and §9 of external notes
- **ADRs:** [0192](../../adr/0192-a-zotero-item-is-one-external-note-per-work-with-everyones-annotations.md),
  [0193](../../adr/0193-zotero-is-read-with-each-persons-own-key.md),
  [0194](../../adr/0194-zotero-annotations-and-notes-tagged-private-stay-out-of-shared-vaults.md)

## 1. What and why

[Zotero](https://www.zotero.org) is a reference manager: a person keeps her literature in a **library** (her own, and
group libraries she shares with others). Each **item** is one work (a paper, a book, a web page) with its metadata
(authors, year, publication, DOI, abstract) and an 8-character key. Items lie in **collections** (folders that work
like tags: one item can be in several) and carry tags. Under an item hang its **children**: attachments (usually the
PDF, sometimes a bare link), the person's own notes, and, under a PDF, her **annotations**: highlights with a colour,
a page and an optional comment, made in Zotero's reader.

People read and mark up in Zotero. Kumbu² becomes, in Chris's words, the **"launch platform for the Zotero articles,
die alle Stückerl spielt"**: a work, its PDF and what people marked in it lie beside their own thinking, found by search
and meaning, linked, read by agents and by literature-based discovery.

A Zotero item is an **external note**, exactly as a Wikipedia article is (ADR 0188): a note of a kind, in any vault,
with no vault of its own. Libraries, collections and "annotated" exist in Kumbu² only as filters when adding (Chris).
Zotero is a **read-only source**: Kumbu² never writes to a library.

### Goals

- Add Zotero items to any folder of any vault she may write, from "Add from… › Zotero" and `external add`, one or many,
  found by words, collection, library, "annotated", a link, a key or a DOI.
- The note holds the item's metadata, abstract, the item's own notes and the annotations, with the PDF stored beside it
  as an attachment, so that its pages are searched by meaning, link detection and LBD (Chris: the PDF is embedded "weil
  dann passt's zu unseren anderen Funktionen").
- In a shared vault, one note per work, with **each person's annotations in a block of her own** (§4).
- Each person updates her own part with her own Zotero key (§5).

### Non-goals

- Writing to Zotero: no new items, annotations or notes from Kumbu² (the key is read-only).
- Following a collection: no background updates, no "new items arrive by themselves" (external notes §1). An item
  changes when someone updates it.
- Annotations drawn into a PDF by other programs (they live in the file, not in Zotero's data; the PDF viewer shows
  them as the file has them).
- Zotero's "related items" as links, citations and bibliographies (`format=bibtex`, CSL styles): later, if asked for.
- Zotero files kept outside Zotero's own storage (a person who syncs her files through her own WebDAV server, or links
  local files): the Web API doesn't serve them, so such an item comes without its PDF (§3.3).

### Anti-goals

- **Content per reader.** A note is one text for every reader, search, agent, history and publication. Privacy is
  decided before a text enters a shared vault, never by hiding part of a note from some of its readers (§6).
- **One person's key working for others.** Nobody in a shared vault ever reaches another person's library (§5).
- **A fetch anywhere.** The Zotero provider talks to `api.zotero.org` only.

## 2. Approaches weighed

| | How | Verdict |
|---|---|---|
| **A. One note per work, a block per person** | The same work from several libraries (same DOI or ISBN) is one note; each contributor's annotations and notes are a section of it. | **Chosen** (Chris: "darüber habe ich mir bereits Gedanken gemacht", his own sketch). A shared vault becomes a reading circle: everyone sees what the others marked in the same text, and so does LBD. |
| B. One note per work, first come only | A second person's add is refused, "Already in …". | Rejected: it throws away the best part, the others' annotations. |
| C. One note per library item | Each person's copy is its own note. | Rejected: the same paper twice in every search and every graph (mount vaults §10.2: one note per item, never copies). |

| | What comes with the item | Verdict |
|---|---|---|
| **1. Metadata, abstract, notes, annotations, the PDF stored** | | **Chosen** (Chris). The PDF's pages are indexed as any PDF attachment's are (`SectionSearch.cs:233`), at no extra design cost. |
| 2. Metadata and abstract only | | Rejected: too thin for search, agents and LBD. |
| 3. Plus the PDF's text inside the note | | Rejected: a copy of the PDF in another form; the PDF is indexed already. |

## 3. The note

### 3.1 Identity

A work is identified, in this order, by its **DOI**, else its **ISBN** (normalised to ISBN-13), else its **library and
item key** (`users/1234567/WQVG5X4X`, `groups/123/ABCD2345`). This identity is the note's `Source.Item`; within one
vault it lies once (external notes §3: one item, one note, per vault). Adding a work whose identity a note of the vault
already has joins that note (§4); in another vault it is a note of its own.

### 3.2 Content

The source writes the note; nothing in it is the person's to edit (ADR 0176, per note). From the top:

1. **Frontmatter** from the item's metadata: `title`, `authors` (a list, "Last, First"), `date`, `item-type` (Zotero's
   type name in English, "Journal article"), `publication` (journal, book title, repository or publisher, whichever the
   type has), `doi`, `isbn`, `url`, `zotero` (the item's address on zotero.org), and `tags`: the item's Zotero tags and
   its collections' names, each as a tag (collections are filters in Zotero, so tags are their honest form here; mount
   vaults §10.2). Keys Kumbu² gives a meaning to are reserved as for articles (`ArticleNote.Reserved`).
2. The **title** as the heading, then the **abstract**.
3. **Attachments**: a line per child attachment. The stored PDF as a link to its attachment (§3.3); a linked URL (Zotero's
   `linked_url`) as an ordinary link, with its title.
4. **One block per contributor** (§4): `## Annotations · Anna`, the annotations in reading order (Zotero's
   `annotationSortIndex`), each a quote with its page label and colour, the comment below it; then `## Notes · Anna`,
   her Zotero notes converted from their HTML to Markdown. A person without annotations or notes on the item has no
   block. Image and ink annotations show as a line with their page ("Area on p. 4"), not as pictures.
5. An **attribution line**: "From Zotero: {creator summary}, {year}. Open in Zotero ↗", the `zotero` address.

The note's name on adding is the item's title, cut to a sensible length (as articles' titles are), and the person may
rename it.

### 3.3 The PDF

- The item's first PDF attachment (`imported_file` or `imported_url`, `application/pdf`) is downloaded once and stored as
  an attachment of the vault, written by the source and **read-only like the note**: only the source writes or replaces
  it; moving, copying to another vault, removing and restoring the note take it along, and it can't be moved away from
  the note.
- **In the tree it is a child of its note** (Chris: "Zotero-Artikel |_ PDF"), shown under it with a disclosure, not as
  a file of the folder. Where it lies in the store is the builder's choice (§11).
- Its pages are indexed as any PDF's: `semsearch`, link detection and synthesis find them.
- A PDF over the attachment cap (`AttachmentFormat.MaxBytes`, 15 MB) stays out alone; in its place the note's line says
  "PDF left out: larger than 15 MB. Open in Zotero ↗". The rest of the item comes. *(Claude's call, the table rule of
  external notes §5.2 for files.)*
- An item whose PDF the Web API doesn't serve (§1, non-goals) comes without it, and the line says "No PDF in Zotero's
  storage". An update fetches it once it is there.
- The PDF comes from the work's **home** item (§4): the first contributor's, until she leaves the vault or disconnects
  Zotero, then the next contributor's at her next update.

## 4. One work, several people

Decided by Chris, 2026-12-13:

- The first person to add a work makes the note: metadata, abstract, PDF and her block come from her item. She is the
  work's **home**.
- A member who adds the same work from **her** library (same identity, §3.1) **joins** it: "Add from…" shows "Already in
  /Philosophy/Papers (Chris added it): your annotations join it", and her block is added. Nothing else of the note
  changes.
- **Each person's block is hers**: written by the source from her item, updated by her (§5). The blocks follow in the
  order people joined.
- A contributor who leaves the vault: her block stays, as her notes stay; nobody updates it any more, and it says
  "not updated since she left" in the reading bar's line for it. *(Claude's call.)* She may remove her own block while
  she is a member ("Remove my annotations"); a maintainer may remove any block.
- The home's metadata and PDF are what the note shows; another contributor's item may hold other metadata (another
  edition's page numbers): her annotations keep her page labels, and the block says which edition when the items'
  dates or publishers differ. *(Claude's call; the simplest honest thing.)*
- In a **group library**, a person's block holds the group's annotations on that item as her key sees them, each with
  its Zotero author's name (Zotero records who made an annotation in a group).

*(Claude's calls, from the builder check:)*

- **A block is per library item, not per person.** Its contributor record is the library and item key; it is headed by
  the person who brought it ("Annotations · Anna"), or by the group for a group library ("Annotations · Reading circle").
  A second member adding the same item of the same group library is told "Already in …": the group's block is there.
  Any member with write whose key reaches that library updates a group's block; a personal library's block only its
  person.
- **The home** is the earliest-joined block whose person is still a member and whose key still reaches its item. It
  passes on when the home's block is removed, when she leaves, or when an update finds her key gone or the item deleted
  from her library; the server notices at the next update by anyone. A note whose last block is removed stays, with the
  home's metadata and PDF, frozen until someone adds the work again and becomes its home.
- **The identity is fixed when the note is made.** A DOI or ISBN that appears or changes in Zotero later goes into the
  frontmatter, not into the identity; duplicates are never merged.
- **An item deleted from a contributor's library**: her block stays as it was, and her update says "no longer in your
  Zotero library" and offers to remove the block.
- **Copies and moves to another vault** carry the note as it is: every block, the PDF, the home (external notes §3,
  a verified copy). Who may update there follows §5 by membership in the target vault. Private parts follow §6.

## 5. Rights and keys

| Action | Who |
|---|---|
| Add a work, join a work with her block | **write** on the vault, and her own Zotero connection |
| Update: the home's metadata, abstract and PDF | the home person, with her key |
| Update her own block (a group's block: any member whose key reaches the group) | **write**, with her key |
| Remove her own block | **write** |
| Remove anyone's block | **maintain** |
| Move, rename, copy, archive, remove, link the note | as for any note |

**Each person works only with her own key** (Chris, option A of the round: "absolut bei A"). The server never uses one
person's key for another person's add or update; a member without a Zotero connection, or whose library doesn't hold the
work, reads, searches and links everything but sees no Update, only "Only people with access to this work in their
Zotero library can update it", and "Write about this".

**No restriction on which library goes where** (Chris): anyone may bring items from her private library into any vault
she may write; a contribution off the topic is a social matter, like any poor note.

### 5.1 The connection

- **Settings › External › Zotero** (beside the LLM tab of AI actions), account-wide (a setting about the person, ADR
  0191): she pastes an API key. The server checks it with `GET /keys/current` and shows the account name, the libraries
  it reaches and its rights. The user ID comes from the key.
- The key is **sealed like the fetch keys** (ADR 0071, 0155): under her user key and in a slot for each of her API keys
  and connections, so her agents' `external` calls open it without her session (the AI keys of ADR 0178 are for the web
  app only and don't reach agents). It is used only for her own adds and updates and her agents', and never shown again.
  "Disconnect" forgets it. *(Claude's call, from the builder check: agents work with her library as she does, read
  only; no permission of its own, as `external` needs none for Wikipedia.)*
- A key with write access is accepted, but the page says Kumbu² never writes and suggests a read-only key; a key without
  notes access works, and the page says Zotero notes and annotations won't come. *(Claude's call.)*
- The page links to zotero.org's key page and says which boxes to tick: library and notes access, no write access,
  groups read only.

### 5.2 The server

- One server switch: **`KUMBU_ZOTERO`** (`Kumbu:Zotero:Enabled`), **default on** *(Claude's call: the host is fixed and
  every request carries the person's own key, so there is nothing for an operator to pay or open up; mount vaults §10.2
  said off when Zotero was a vault kind with a server-wide connection)*. Off: the Zotero source and the settings tab are
  gone, Update refuses with a sentence, notes stay readable.
- The provider talks to `https://api.zotero.org` only, with `Zotero-API-Version: 3`, honours `Backoff` and a
  `Retry-After` on an error for the whole server (Zotero's load) and a 429 for the key answered alone (Zotero limits
  each key, so one person's key mustn't hold everyone up), and counts against the person's limits as Wikipedia's
  (external notes §7): each request for her agents, each of her requests to the server once for her sessions.
- Fetched text is data, never instructions (as for articles).

## 6. Private

Zotero has no private annotation or note: visibility is per library (Chris asked; confirmed with Zotero's own answer,
Dec 2024, "private annotations within a group library aren't possible"). So:

**An annotation or a Zotero note tagged `private` in Zotero never comes into a shared vault** (Chris, 2026-12-13). In her
own vaults (shared with nobody) everything comes. Whoever wants her private annotations in Kumbu² as well adds the same
work to a vault of her own.

**The moment a vault stops being hers alone, its private parts go at once** (Chris, 2026-12-13):
the source records which annotations and notes of a block were private, so the server strips them without anyone's key
when an invitation is made (an open invitation counts: the invitee will read the vault), a WebDAV share or an API key of
another person is given, or a copy or move brings the note into a shared vault; and it removes the source's earlier
versions of those notes from their history, since history shows earlier text to every member. A published note never
carries private parts. Undoing the share doesn't bring them back: the next update by their person does.

The tag is matched case-insensitively and exactly (`private`, `Private`), and checked by Kumbu², not by Zotero's tag
filter (which, tested on 2026-12-13, returns nothing for annotations).

## 7. The web app

### 7.1 Add from… › Zotero

The dialog of external notes §5.1, with Zotero as a source:

- The source switch Wikipedia · Zotero; autodetect also switches to Zotero for a zotero.org item link, a
  `zotero://select/…` link, an item key (8 of Zotero's key characters) and a DOI.
- Below the field: **Library** (My library, each group the key reaches), **Collection** (the library's collections,
  nested, "All items" first), **Only annotated**.
- Results per item: title, creators and year, item type, and badges "PDF", "No PDF", "N annotations"; multi-select;
  "Add N items".
- An item whose work is in this vault: "Already in …", not tickable, or, when it comes from another person's library,
  "Already in … (Chris added it): your annotations join it", tickable.
- In a shared vault, with items ticked: "2 of your annotations are tagged private in Zotero: they stay out of this shared
  vault." (only when there are such).
- Without a connection: "Connect your Zotero library first: Settings › Zotero. You can read every Zotero item in this
  vault without it."
- A DOI that isn't in her library: "Not in your Zotero library. Add it in Zotero first; Kumbu² only reads." (Zotero's API
  can't search by DOI; the server finds it among her items, §11.)

### 7.2 Reading

- The reading bar: the **Z** symbol in the sources' colour, "Zotero item · its text is Zotero's · from Chris's library",
  **Open in Zotero ↗** always, **Update** (home) or **Update my annotations** (other contributors), or the line of §5 for
  everyone else.
- The Z on the note in the tree, in lists, search results and backlinks, and on links to it, as the W for articles.
- The PDF under the note in the tree (§3.3); opening it shows the viewer Kumbu² has, with a line "From Zotero,
  read-only · belongs to {note}".
- Typing into the note: the line that its text is Zotero's, and **Write about this** (external notes §5.2).

## 8. Agents

The `external` command of external notes §7, with Zotero:

```
external search WORDS [--source zotero] [--library mine|GROUP] [--collection NAME] [--annotated]
external add DOI|LINK|KEY ... --to FOLDER [--source zotero]
external update NOTE | --all [FOLDER]
external unjoin NOTE                      # removes the caller's own block
```

- Autodetect as in §7.1; bare words with two sources fail with "can't tell where from: add --source wikipedia or
  --source zotero". Two sources are two the person can use: without her Zotero connection, words go to Wikipedia.
  *(Claude's call, from the build: otherwise every agent of a person who never connected Zotero would have to add
  `--source wikipedia` to each search the day Zotero comes; an error only where the input is really ambiguous.)* The
  search flags `--library`, `--collection` and `--annotated` are Zotero's, so they tell the source too; an item as a
  search names it (`users/1/ABCD2345`) is Zotero's input, so a row can be added as it stands.
- The agent works with **its person's** Zotero connection; without one, "connect Zotero in Settings › Zotero first".
- `update` refreshes what the person may update (§5) and says what changed: "updated: metadata, PDF unchanged, your
  annotations 3 → 4 (2 private left out)".
- In a shared vault an add, join or update waits as a proposal unless the vault trusts its people (external notes §7).
- `cat NOTE` gives the note; the PDF is read with the existing `pdf` command.

## 9. Obsidian and WebDAV

As for every external note (ADR 0190): they don't see Zotero items, and not their PDFs either.

## 10. Publishing

A published note shows a Zotero item's note (metadata, abstract, annotations without the private ones, attribution);
**its PDF is never published** *(Claude's call: the PDF is a personal copy of someone else's work; publishing leaves
PDFs out today anyway, `PublishOutcome.PdfsNotYet`, and this stays so for Zotero's when PDFs come)*.

## 11. Left to the builder

- The shape of `NoteSource` for Zotero: today's record is Wikipedia's (languages, main, bodies). Zotero needs the work's
  identity, the home, and per contributor her account, library, item key, PDF attachment key and the versions last
  fetched (Zotero's `version`, so an update can skip what didn't change). A `Zotero` part beside the Wikipedia fields, or
  a per-type payload: the builder's choice.
- Where the PDF lies in the store (a path derived from the note, or a hidden folder) and how the tree nests it; it must
  move, copy, trash and restore with its note in one changeset.
- Finding a DOI or ISBN in her library: Zotero's search doesn't cover them. Page through her items' `DOI`/`ISBN` fields
  on demand (100 a request), with a short-lived cache per person; no stored index of her library.
- "Only annotated": from `itemType=annotation` (parent: the attachment, its parent: the item).
- HTML of Zotero notes to Markdown: the converter's rules for Wikipedia's HTML where they fit.
- The exact sentences, kept to the ones given here where given.

## 12. Tests (for the plan)

- Identity: DOI, then ISBN, then library and key; the same work from two libraries joins one note; a second add of the same
  library item refused; a group's block updated by any member whose key reaches the group; the home passing on.
- Content: frontmatter keys, collections as tags, reserved keys, reading order, page labels, colours, comments, notes as
  Markdown, image annotations as a line, the attribution.
- PDF: stored read-only, moves, copies to another vault and trashes with its note; over the cap left out with its line;
  no PDF in storage.
- Private: tagged annotations and notes stay out of a shared vault and come into an unshared one; an invitation, a share
  or a copy into a shared vault strips them at once and from the history; publishing leaves them out.
- Keys: add and update only with the caller's own key; no Update for a member without access; a leaving contributor's
  block stays and isn't updated; remove own block, a maintainer removes any.
- Provider: only `api.zotero.org`; `Backoff`/`Retry-After`; a key without notes access; `KUMBU_ZOTERO` off.
- Agents: autodetect (link, key, DOI), the "can't tell" refusal, `--to`, proposals in a shared vault, the outcome lines.
- Web: the dialog's filters, badges, "joins it" and "Already in", the private line, the reading bar per person, the Z,
  the PDF nested in the tree.
- Sync and WebDAV: neither the note nor its PDF reaches an API key or a WebDAV share.
