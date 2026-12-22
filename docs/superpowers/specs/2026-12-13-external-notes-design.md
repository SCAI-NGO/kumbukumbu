# External notes: Wikipedia articles in any vault

- **Date:** 2026-12-13
- **Decided by:** Chris (design round and UX review, 2026-12-13, with a clickable prototype)
- **Revises:** [mount vaults](2026-12-12-mount-vaults-design.md), for Wikipedia and Zotero; it stands for WebDAV
- **ADRs:** [0188](../../adr/0188-an-article-from-a-source-is-an-external-note-in-any-vault.md),
  [0189](../../adr/0189-obsidian-is-a-migration-path-not-a-first-class-client.md),
  [0190](../../adr/0190-clients-without-per-file-read-only-dont-see-external-notes.md); 0176 and 0177 stand, 0177 with the language rule
  of §4 here

## 1. What changed and why

The pilot built Wikipedia as a **vault kind**: one Wikipedia vault per person, never shared, published, synced to
Obsidian or left by its articles. Chris, the morning after the merge (2026-12-13), from a question about agents and
`curl`: *"die Wikipedia-Vaults sind der Fehler … ein Wikipedia-Artikel ist einfach nur … ein Artikel. Und bei Zotero ist
es auch so."*

An article is a single thing, so it is a **kind of note**, not a kind of vault: an **external note**, whose text comes
from a source and whose place, name and links are the person's. It can lie in any vault, beside her own notes, and goes
wherever notes go: Schiller, Rand and Nietzsche in her "Philosophy" vault, shared with the people she discusses them
with. It is marked in the sources' colour with the source's symbol, as the pilot already did inside its vault.

**Why the vault was wrong**, as checks for the next design (kept in the project's working memory): the person's
noun was "article", a single thing; an article's identity is its Wikidata item, a note's identity, not a remote
collection's; and the vault needed five prohibitions to hold (one per person, no sharing, no Obsidian, no leaving, no
copying), which was the design fighting the model. The vault stays right for the **WebDAV client** (mount vaults §10.1):
there the external thing is itself a tree with a life of its own, brought in wholesale.

Nothing of the pilot was released (it is on `development/1.1.0`, not in 1.1.0-pre.1), so there is nothing to migrate.

### Goals

- Add Wikipedia articles to any folder of any vault she may write, from one "Add from…" entry, by search, link, title or
  Wikidata id, one or many at once.
- Read them in her language in a shared vault, whoever added them; update them; move, copy, rename, link and remove them
  like notes.
- Agents do the same through one `sh` command for every source (§7).
- Zotero items, later, are external notes the same way (§9).

### Non-goals

- Links across vaults (relink stays within a vault, §5.3).
- Obsidian seeing articles (§6).
- Everything the pilot left out stays out: images stored, Wikidata properties, background updates (mount vaults §1).
- Images: revised by docs/superpowers/specs/2026-12-13-external-note-images-design.md (ADR 0200).
- Wikidata properties: revised by docs/superpowers/specs/2026-12-22-wikidata-properties-design.md (ADR 0217).

### Anti-goals

- **A read-only that is cosmetic.** The text is the source's, enforced in the store, as in the pilot (§3).
- **A fetch to anywhere a person or an agent names.** The Wikipedia provider keeps its fixed hosts (mount vaults §5.1).
- **A special kind of vault** for articles.

## 2. Approaches weighed

| | How | Verdict |
|---|---|---|
| **A. External notes** | A note carries its source (the pilot's `source` record); any vault may hold it. | **Chosen** (Chris). Sharing, publishing, moving and agents work as for notes; the rules that were the vault's become a note's. |
| B. Keep the vault, add sharing | The Wikipedia vault, shareable and publishable. | Rejected: still one place for all articles, away from the notes they belong to; links stay within the vault, so "Philosophy" can't link to Schiller. |
| C. Revert the pilot | Back out PR 679, start again. | Rejected: almost everything that was work (client, converter, the store's source rule, languages, update, relink, the reading bar) belongs to the note, not the vault. Rebuilt on top. |

## 3. The note kind

An external note is a note whose sealed payload carries a `source` record (`StoredNote.Source`, mount vaults §3.4,
`bodies` as built). Nothing else marks it: no vault kind, no frontmatter key the person could take away.

The **store rule of the pilot holds unchanged, per note, in every vault** (mount vaults §3.3, ADR 0176): only the source
creates an external note or changes its content; the person and her agents move, rename, copy, archive, remove and
restore it; the source's link rewrites are its own. History and blame name the writer "Wikipedia" (UX review: not
"another user"). Read-only marks bind the source too.

What the pilot refused because of the vault falls away: an external note **may be shared** with its vault, **published**
(with its attribution, which CC BY-SA asks for), **moved or copied to another vault**, where it stays an external note,
read-only, with its source. **A copy within the same vault is refused**: the item is already there (§4.3 of mount
vaults, one item one note, now per vault). The same item may lie in several vaults, each its own copy.

`VaultKinds.Wikipedia`, `MountPolicy`, the per-person mount setting, the "one per person" rule and the "never leaves"
refusals (sharing, invitations, DAV shares, publishing, cross-vault moves and copies, the sync API's mount refusal) are
removed. `VaultKinds.IsMount` stays for WebDAV.

## 4. Rights and languages in a shared vault

Decided by Chris, 2026-12-13.

| Action | Right |
|---|---|
| Add an article ("Add from…", `external add`) | **write**: the same as making a note |
| Update an article, update all in a folder | **write** |
| Set an article's main language | **maintain** |
| Move, rename, copy, archive, remove, link | as for any note |

**Stored languages: the union of the languages of the vault's members** (each member's own ordered list, Settings ›
Wikipedia, account-wide as before). Adding or updating fetches every language of that union the item has. A member who
joins with a new language: it is fetched at the article's next update. A member who leaves: her languages drop at the
next update. *"Diskriminiert wegen der Sprache wird niemand"* (Chris).

*(Claude's calls, from the builder check:)* **Members** are the vault's accepted members of every role, readers
included, since they read; invitations not yet accepted don't count. **The main language is always kept**, even when no
member reads it any more, so an update never changes the content's language unasked; a maintainer moves it.

**At most 10 stored languages per article** (Chris): the main language always, then each member's first language in
turn, then each one's second, and so on, until ten. Each language costs requests to Wikipedia and room in the note.

**Main language:** the language whose text is the note's content: what search snippets, `cat`, publishing and the
history see. Set on adding to the adding person's first language the item has; changed by a maintainer ("Make English
the main language"), which recomposes the content from the stored bodies (no fetch) and is a version in the history.
*(This replaces the pilot's rule that a reorder of her languages reshows every article: her order is now her view.)*

**Each reader's view:** the web app shows each person an article in her first language among the stored ones, and the
language bar switches her view only. A view that isn't the main language says so in one line ("Only your view changes.
Search, the shell and publishing use Deutsch."); a maintainer gets the button to make it the main language, anyone else
the line "Only maintainers set the main language." Search and `semsearch` find every stored language, as before.

*(Claude's calls, 2026-12-22:)* **an update that changes only another language** leaves the note's version as it is, a
hash of its content. What depends on every stored text goes by all of them (`ArticleNote.FullVersion`), or it would keep
the old one: the search index and the remembered answer on newer languages. The reader's view reads its text and its bar
again after every later write of the note. An agent's proposed update is sealed with that version too: a language
updated, added or renamed since makes it "updated since", and it can only be rejected (§7), as applying it would take
that language back.

## 5. The web app

### 5.1 Add from…

- **"Add from…"** in the menu of every folder and every vault, and under New note, opens **one dialog directly**, no
  submenu (Chris, as for AI actions: submenus are poor UX). Shown only where she may write. On a phone it is a sheet.
- At its top the **sources as a switch**, Wikipedia · Zotero (later), the last one used preselected; with one source
  only, the switch is left out and the dialog is titled "Add from Wikipedia". The target folder is in its subtitle: the
  folder or vault it was opened from.
- Below, the pilot's field and results (mount vaults §7.2: words, links, titles and ids, results per item with their
  languages, multi-select, disambiguation meanings), with **the same autodetect as `external`** (§7): pasting a Zotero
  link or a DOI switches to Zotero, a Wikipedia or Wikidata link or a Q-id to Wikipedia; words search the chosen source.
- An item already in this vault shows "Already in /Thinkers/Friedrich Schiller" and isn't added again. In another vault
  it is no obstacle.
- The New vault dialog loses its Wikipedia choice; "Campy Data Science" stays at its bottom.

### 5.2 Reading and marking

- The reading bar of the pilot (mount vaults §7.3), with the language rules of §4 and Update for whoever may write.
- **Always a link to the article on Wikipedia** (Chris): "Open on Wikipedia ↗" in the reading bar, in every case, to
  the article in the language being read, in a new tab; the attribution line and the `wikipedia:` property carry it too.
- Typing into an article: one line that its text is Wikipedia's, and **Write about this**, which makes a note of hers
  beside the article (in its folder) linking to it.
- **The W in the sources' colour** on every article in the tree, in lists, search results and backlinks, and on links to
  articles inside notes (mount vaults §7.5, which the pilot built for the tree only). Links to her own notes keep the
  ordinary colour. *(Claude's calls, 2026-12-22:)* the W is also in similar notes, unlinked mentions, the notes of a
  tag, the notes opened last, earlier versions found, the completion of `[[` and the question which note a link means.
  Their rows take it from the vault's tree the app holds, with no field of their own and no request; where that tree
  isn't loaded yet (another vault's), a row goes without. The results of a query stay unmarked: they are a table of
  values, up to hundreds of rows.
- **A table too large for a note** (over the converter's caps) is left out alone, the rest of the article comes; in its
  place a line ("Table left out: too large for a note.") links to that section on Wikipedia (`…/wiki/Title#Heading`), in a
  new tab. *(Chris, 2026-12-13; the pilot refused the whole article.)*
- **The attribution line** is in the article's language (Chris); English for a language without a translation.
- `--kind-source` is darkened in the light themes to reach AA at 14 px, same hue (Chris).

### 5.3 Relink

After each add, update, remove, move or main-language change, the source relinks the articles **within that vault** (a
link to an item in the same vault becomes an internal link, every other link points to Wikipedia; mount vaults §5.4).
Across vaults it doesn't, until links across vaults exist. Relinking also runs after an article goes to the trash or
comes back (as fixed in the pilot's final review).

### 5.4 Settings and the admin

- Settings › Wikipedia keeps her ordered languages (the pilot's `LanguagePicker`), shown where the server offers
  Wikipedia.
- **One server switch: `KUMBU_WIKIPEDIA`** (`Kumbu:Wikipedia:Enabled`, default on). No per-person override: it existed
  for the vault kind. Off: "Add from… › Wikipedia" is gone, Update refuses with a sentence, articles stay readable.
- **Independent of `KUMBU_CURL`** (Chris): fetching from Wikipedia is part of adding an article, not a fetch in curl's
  sense (§7).

## 6. Obsidian

Decided by Chris, 2026-12-13: Obsidian is no longer a first-class client of Kumbu² but a **migration path**, "works,
with limits" (ADR 0189): he and most of his users have moved over, and Kumbu² replaces it except for canvas and plugins.

So **Obsidian doesn't see external notes** (ADR 0190): the sync API leaves them out of what it serves any API key (the
server can't tell an Obsidian device's key from an agent's, `SyncApi.cs:93`; agents read through `sh`, not the sync
API); the web app's offline copy, a session, keeps them.

**WebDAV, and every other client without per-file read-only** (Chris, as a ground rule: "A in allen solchen Fällen"):
the same. A WebDAV share of a vault leaves its external notes out of listings and refuses their paths, writes included.
A folder that holds an external note is moved or removed from such a client not at all, as a whole (as ADR 0148's rule
for hidden notes): in the web app or by an agent instead. That is an accepted limit: the client can't see what it would
move, and moving only the rest would split the folder behind the person's back.

**Offline in the web app** *(Claude's call)*: an external note reads offline in its main language; its content can't be
edited, and moving, renaming or removing it waits for a connection, so the server relinks at once. This lives in the web
host (the reader knows a note is an article from the server's answer, kept with the mirror), not in the core's sync
part, so the Obsidian plugin's vendored copy doesn't change. A note that an Obsidian device
uploads to the path of an external note is refused without a conflict copy (Obsidian makes an empty file when a link to
an article it doesn't know is clicked). The cost, accepted: links to articles show unresolved in Obsidian, and its graph
and backlinks lack them.

### 6.1 Bulk copies, moves and restores *(Claude's call)*

Where a folder copy or move, or a restore from the trash, would bring an item into a vault that already holds it, that
article is skipped and the answer names it; the rest goes through, as the checkpoint rule of §8.2 does.

## 7. Agents

**One command for every source** (Chris: *"nur ein einziges Kommando … mit `--source` bzw. Autodetect"*), the agent's
side of "Add from…" ("UX for agents"):

```
external search WORDS [--source wikipedia|zotero]
external add LINK|ID|TITLE ... [--to FOLDER] [--source wikipedia|zotero]
external update NOTE | --all [FOLDER]
external languages
```

- **Autodetect** from the input: a Wikipedia or Wikidata link or a Q-id is Wikipedia; a Zotero link, key or a DOI is
  Zotero (later). Bare words or a title go to the only source the server offers; with several, the command fails with
  "can't tell where from: add --source wikipedia or --source zotero". `update` never needs `--source`: the note knows
  its source.
- `--to` names the folder or vault, as the dialog's target is the folder it was opened from. Without it the command
  fails with "say where: add --to /Vault/Folder", the error telling the agent what to say next.
- **An agent may do what it may write in that vault**: no "May fetch from the web", no `KUMBU_CURL`, no fetch log
  entries (the vault's history shows what it added, marked "agent": every add or update by the source names who
  asked, "Added by …" or "Updated by …", a person's or an agent's alike, and "a member" in a vault shared with them, as
  the main language's change does). This supersedes mount vaults §8's curl rule: the channel-out argument doesn't
  hold, since an agent that reads her notes can ask Wikipedia itself.
- **A limit of its own** per person for agents' requests to Wikipedia (curl's defaults, 120 an hour, 2 at once, apart
  from curl's counters), so that a looping agent can't spend the server's standing with Wikimedia; beyond it the
  outcome says `rate_limited`. The server-wide 429 hold stays as built. *(Revised for 1.1.0's review: an agent's
  every request counts, thumbnails and each request to Zotero included; people's sessions count too, against a limit
  of their own per person, 600 an hour and 4 at once, with no bound of its own for the server, since without it one
  account could hold Wikipedia or Zotero up for everyone else on the server. A session counts each of her requests to
  the server once, however many requests to Wikipedia or Zotero it leads to: a Zotero search asks for up to 20 items
  besides, and the panes search as she types, so counting each would end an ordinary hour's work. What the server
  asks at once is bound by the clients' own slots.)*
- **In a shared vault an agent's add or update waits as a proposal** (ADR 0171): the server fetches at once and keeps
  the result in the proposal (title, languages, folder, a preview); applied, the source writes it, not the agent. With
  the vault's "trust people" on, it writes directly, as notes do.
- `external main NOTE LANG` sets the main language, for an agent whose key may maintain the vault *(Claude's call: the
  agent's side of the maintainer's button)*. The change is written by the source; history names who asked.
- `cat NOTE --lang en` and the data-not-instructions rule as in the pilot. `sh wikipedia` is removed (never released).

## 8. Decisions on the pilot's deferred items

Taken with Chris on 2026-12-13, before the redesign, and still standing:

1. Undoing a rename that rewrote articles' links replays the move through `NoteMover` instead of refusing.
   *(Claude's call, 2026-12-22, from the check of the leftovers for 1.1.0:)* an article's own rename is undone also when
   its source wrote it since, an update or a link to an article added since, with its text as it is now. Its text was
   never the person's to take back, only its name and place; refusing "changed by Wikipedia" would close the undo for
   good at the next article added. It ends once the article's history no longer reaches back to the rename. Another
   article put at that path since stays where it is.
2. A checkpoint restore skips articles Wikipedia changed since the checkpoint and reports them, instead of failing whole.
   *(Claude's call, from the final review:)* it skips and reports an article that has left the vault since too (to the
   trash, or purged), and likewise when a note of hers now stands at its path, which keeps her text: a checkpoint keeps
   an article's text but not its source, so bringing it back would make Wikipedia's text a note of hers. A checkpoint seals which of its notes were external notes, for this and so that a
   client that doesn't see them doesn't see them there either (ADR 0190); one made before that doesn't know, and
   goes by what is at the path now.
3. The table rule and 4. the attribution's language: §5.2.
5. The W on links and lists: §5.2.
6. History and blame name "Wikipedia": §3.
7. `--kind-source` contrast: §5.2.
8. The language list is regenerated against Wikimedia's site matrix by a `uv` script in the repository, which Chris runs
   (Wikimedia throttles the cloud sessions' shared addresses).
9. Disambiguation pages stay openable, not tickable. 10. Export includes articles, as any note.

## 9. Zotero, later

A Zotero item is an external note the same way: keyed by its item key, its collections as tags or links, never copies
(mount vaults §10.2), added from "Add from… › Zotero…" and `external add --source zotero`. Its connection (an API key per
person) is that spec's.

## 10. Tests (for the plan)

- Store: an external note in an ordinary and in a shared vault: content writes by anyone but the source refused on every
  route; move, rename, copy to another vault keep the source; a copy within the vault refused.
- Rights: add and update with write, main language with maintain, refused below.
- Languages: union of members on add and update; a joining member's language at the next update, a leaving member's
  dropped; each reader's first stored language; main-language change recomposes without a fetch.
- Sync and WebDAV: an API key and a WebDAV share get no external notes and can't create one's path; a session's
  mirror keeps them. The ten-language cap and its order.
- `external`: autodetect, the "can't tell" refusal with two sources, `--to`, proposals in a shared vault, direct with
  trust, the agents' limit, `KUMBU_CURL` off changes nothing.
- Web: "Add from…" only with write; the W on links, lists and search; the language bar's lines per right; the table note
  links to its section.
- Removed: the vault kind, `MountPolicy`, the per-person switch, the "never leaves" refusals; `KUMBU_WIKIPEDIA` off.

## 11. Left to the builder

The exact sentences; how proposals hold a fetched article (the store's proposal record or a source draft); the order of the rebuild (server first, then web app); whether `VaultView.kind`
keeps a value for WebDAV only.
