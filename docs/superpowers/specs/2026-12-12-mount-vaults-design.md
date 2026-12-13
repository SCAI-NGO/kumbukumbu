# Mount vaults, with Wikipedia as the first

- **Date:** 2026-12-12
- **Decided by:** Chris (brainstorm and UX review, 2026-12-12)
- **ADRs:** [0175](../../adr/0175-a-mount-vault-is-a-copy-that-never-leaves-its-owners-kumbu.md),
  [0176](../../adr/0176-a-sources-note-is-written-by-its-source-and-placed-by-its-person.md),
  [0177](../../adr/0177-a-wikipedia-article-is-its-wikidata-item.md)
- **Revised 2026-12-13** by [external notes](2026-12-13-external-notes-design.md): Wikipedia (and Zotero) articles are
  external notes in any vault, not a vault kind (ADR 0188). What follows stands for WebDAV, and for the parts that spec
  names (the store rule, the provider, conversion, updating).

## 1. What and why

A **mount vault** is a vault whose content comes from a source outside Kumbu², not from its person: Wikipedia articles,
later the files of a WebDAV server or the items of a Zotero library. The person picks what comes in and where it lies;
the source decides what it says. Everything Kumbu² does with notes (search by words and meaning, links, backlinks, the
graph, synthesis, queries, the offline copy, agents) then works on the sources beside her own notes.

**Wikipedia is the first mount type**, chosen as a painless pilot ("easy cheesy") that grew into a connection worth
having in its own right once each article became its Wikidata item (§4): "dadurch wird's eine nützliche Anbindung und
nicht nur Tech-Demo" (Chris). Its scale: a person files 20 or 30 articles, not 50,000.

WebDAV and Zotero are designed for here (§10) so that the vault kind fits them; neither is built now.

### Goals

- A person can make one Wikipedia vault, search Wikipedia in her languages, add articles (one or many at once, by
  search, link, title or Wikidata id), file them in folders of her own, read them in any of her languages, update them,
  and remove them.
- Her own notes can say what she thinks about an article, and link to it ("Write about this"). They may live in the
  Wikipedia vault itself, beside the articles (§3.3), so the links are real ones.
- Agents can do the same through `sh`.
- An admin decides which mount types each person may use.

### Non-goals

- WebDAV and Zotero mounts (§10: designed for, not built).
- Images stored in the vault: they stay on Wikipedia, linked (§5.3).
- Language-independent properties from Wikidata (P569 for a birth date): "classically iterative", we learn from use
  what we want (Chris).
- Background updates: an article changes only when someone asks (§6).
- The colour language and grouping of the vault list: a design of its own ([vault kinds](2026-12-12-vault-kinds-colour-and-grouping-design.md),
  ADR 0174), which this spec follows (§7.5).
- `img <url>` for agents (§10.3).

### Anti-goals

- **Mount content leaving the person's Kumbu².** No sharing, no Obsidian sync, no WebDAV serving, no publishing (§3).
- **A read-only that is cosmetic.** The text of an article is changed only by its source, enforced in the store (§3.3).
- **A fetch to anywhere a person or an agent names.** The Wikipedia provider talks to fixed hosts only (§5.1).

## 2. Approaches weighed

| | How | Verdict |
|---|---|---|
| **A. A copy** | The source writes real notes into the person's encrypted vault; their text is read-only, their place hers. | **Chosen** (Chris). Every feature works without a special case; folders and selective sync à la Nextcloud follow from it. |
| B. A pass-through | Virtual notes produced live from the source, no stored copy (the 2026-12-08 idea "mount offline: shown as offline"). | Rejected: folders would be a view only, no offline, a special case in every feature. |

| | Where the fetching happens | Verdict |
|---|---|---|
| **1. The server** | A provider in the server fetches, converts and writes. | **Chosen** (Chris: "absolut über den Server"). The store can tell the source's writes from anyone else's, agents can add articles, and it is the scaffolding WebDAV and Zotero need (sealed credentials, a sync worker). |
| 2. The browser | The web app fetches (Wikipedia allows CORS) and writes through the ordinary API. | Rejected: the server couldn't tell the source's text from the person's, so read-only would be cosmetic; no agents; useless for WebDAV and Zotero. |
| 3. Agents only | `curl` with an import filter; the vault kind only marks read-only. | Rejected: no search, button or update, which is what Chris described. |

The 2026-12-08 decision "mount offline: shown as offline and not clickable; Kumbu² shows no stale copy" is superseded
for mount vaults by approach A (ADR 0175).

## 3. The vault kind

### 3.1 The kind

A mount vault is a vault whose `kind` (`VaultDocument.Kind`, beside today's `skills`) names its mount type:
`wikipedia` now, `zotero` and `webdav` with theirs, as the vault kinds' design already expects of `VaultView.kind`
([vault kinds](2026-12-12-vault-kinds-colour-and-grouping-design.md) §4, ADR 0174). "Mount" is the family of these kinds
(`VaultKinds.IsMount`), not a field of its own. The kind is in the clear on the vault document, as it already is: the
server must know it before the vault opens (refusing a share, listing mirrors). It says nothing of the content.

The kind model stays open for the deferred Root vaults of the Library functions idea: a Root vault would be another
`kind`.

**A person has at most one Wikipedia vault** (Chris: "Wikipedia-Vault kann man eh nur 1× haben"). Folders organise it.
Creating a second is refused with a sentence that names the one she has. (WebDAV will allow one vault per server; the
"at most one" is the Wikipedia type's rule, not the kind's.)

### 3.2 User only: it never leaves her Kumbu²

Decided by Chris, 2026-12-12: *"Mount-Vaults sind aus meiner Sicht user only: offline-fähig, ja, aber sie verlassen
Kumbu² des Users nicht."* Because Obsidian has no read-only, so every change there would come back as a conflict ("das
Chaos"), and because externalising mounted content is structurally a problem for him. So, refused at the server, each
with a sentence that says why:

| Way out | Where it is refused |
|---|---|
| Sharing (invitations, memberships) | `VaultInvites` and `SharingApi`, as the Skills vault is today (`VaultInvites.cs:103`) |
| Obsidian sync | at the sync API itself (`SyncApi`, the endpoints of `packages/eidolon-core/src/api/client.ts`): for a mount vault only a session (the browser's offline copy) is served, every API key and device is refused. Refusing only at pairing would leave an agent key free to sync. **And pairing offers only what can sensibly be paired** (Chris, 2026-12-12): a mount vault isn't listed for Obsidian at all, so nobody meets the refusal by choosing it; the refusal at the API stays as the guarantee. |
| Moving or copying an article into another vault (her own notes move freely) | the store's cross-vault move and `sh mv`/`cp`, and the web app's move dialog offers no other vault. A copy there would stand on its own (ADR 0103): editable, shareable, synced, publishable. *(Claude's call, from the builder check; quoting from an article into her own note stays possible, as from any source.)* |
| WebDAV serving (a share of Kumbu² as a WebDAV server) | `DavShares.CreateAsync` |
| Publishing a note by secret link | `Publications` (add and update) and `sh publish` |

**Allowed:** the browser's offline copy (mirror slots, `MirrorSlotsApi.cs:157`), read-only as in the web app (§7.7). Agents
reach the vault as they reach her other vaults (§8). Export of her own data (`ExportApi`) includes it: that is her taking
her data, not externalising it to others. *(Claude's call: export is the person's right to her data; if Chris sees it
as externalising, it is one line in the export.)*

### 3.3 The store keeps the text the source's

In a mount vault the store (`EncryptedNoteStore`), whatever route a write came by (web app, MCP, `sh`):

- **allows her own notes, attachments and folders** as in any vault: written by her and her agents, editable, in the
  ordinary colour (§7.5). Decided by Chris, 2026-12-12 (from the builder check): links in Kumbu² resolve within one
  vault only (`LinkResolver.cs:36`, backlinks and graph too), so a note about an article must lie in the same vault for
  its link, backlink and the edge synthesis looks for to exist. Links across vaults would be the more powerful answer
  and stay a direction for later, a project with an ADR of its own.
- **refuses** creating an article (a note with a `source`, §3.4), except by the source;
- **refuses** changing an article's content (write, edit, replace, restore of an old version, tag renames, calendar,
  board, flags, hand-offs, changeset reverts), except by the source;
- **allows** moving, renaming, removing (to the trash), restoring
  from the trash and archiving an article, by the person and her agents. Her name for an article and its folder are
  hers (§7.6).
- **allows** the link rewrites a move makes in other articles (only link targets change), as the source's own (§5.4).

The source writes with a writer reference of its own, `WriterRef.ForOwner("source", "wikipedia")`, so history and
blame show "Wikipedia" as the writer, never the person.

Read-only marks (ADR 0147) still apply on top: a vault she marks read-only refuses the source's writes too.

### 3.4 What the source keeps beside the text

Each article's sealed payload carries a `source` record beside the content, never in the frontmatter, where a write
could take it away (the same reasoning as ADR 0147):

```json
{ "type": "wikipedia", "item": "Q22670",
  "languages": {
    "de": { "title": "Friedrich Schiller", "revision": 251234567, "at": "2026-12-03T10:12:00Z" },
    "en": { "title": "Friedrich Schiller", "revision": 1268123456, "at": "2026-12-01T08:00:00Z" } },
  "shown": "de",
  "alternates": { "en": "…Markdown of the English article…" } }
```

The note's **content is the article in `shown`**, the person's first language the item has (§4.2). The other languages'
Markdown lies in `alternates`, sealed with it. *(Claude's call, for the builder check: alternates in the payload rather
than hidden sibling notes, since a sibling would show in search, `ls` and the graph as a note of its own.)* History
versions keep the shown text, as for any note; alternates are current only.

**As built: `bodies` in place of `alternates`.** The record keeps every stored language's canonical Markdown, the
shown one included, in `bodies`, with Wikipedia's links; the content is `bodies[shown]` relinked (§5.4), computed afresh
each time. Each body starts with a frontmatter block of that language's infobox properties. Why: a reshow in another
language (§4.2) and a relink after an add or move recompose the note from the stored text alone, without a fetch, and
the properties are part of what a language's note shows.

**A checkpoint keeps the text, not the source's record.** Restoring a checkpoint that holds an article deleted since
brings it back as her own plain note, without a `source`. *(Decided in the build of the store rule, 2026-12-12.)* A
create by anyone but the source carrying a `source` would break the rule that only the source writes an article; she
gains nothing she couldn't have by pasting the text herself; and the provenance is then rightly hers. The usual way
back for a removed article is restoring it from the trash, which keeps its `source`. A checkpoint restore that would
change an article still there (older text, at its place or moved back) is refused like any other change of its text.

## 4. A Wikipedia article is its Wikidata item

Decided by Chris, 2026-12-12, from his alternative during the review: *"NUR die Wikidata-ID, aber mit Language
Fallback."*

### 4.1 Why the id holds

Since 2013 the interlanguage links of Wikipedia *are* the sitelinks of Wikidata, and an item has at most one article per
wiki. So "the German and the English article are one item" is true wherever Wikipedia shows them linked. Where a match is
missing, a topic is cut differently in the two languages (one article here covers two there), or an article is a few
days old and not yet linked. Neither is an error.

### 4.2 Her languages

She keeps **1..n Wikipedia languages in an order of her own**: an account-wide setting (Settings → Wikipedia, and from
the language list of Add articles, §7.2). Default: the app's language, then English (one entry if they are the same).
Account-wide, not per device, because it decides what the server stores (Chris, 2026-12-12; a review of where every
setting lives is on the 1.1.0 list). Kept in the clear on her user document (`wikipediaLanguages: ["de", "en"]`), as her
time zone is: it names no vault.

An article **is shown in her first language that the item has**, and can be switched to each other of her languages it
has. Chris's examples:

| Item has | She chose | Shown | Switchable to |
|---|---|---|---|
| Schiller: de, en | de, en, tlh | de | en |
| Blood wine: en, tlh | de, en, tlh | en | tlh |

**What is stored:** every one of her languages the item has (search and embeddings see all of them, §5.5). At 20 or
30 items the extra storage is nothing. An item gaining a language of hers shows at its next update check (§6).

**When she changes her languages:** a reorder changes `shown` of each article to her new first language it has (a
rewrite of each article's content from its stored languages, no fetch; at most a few dozen notes). A language added is
fetched at the next update of each article (the notice says "now also in Klingon"); a language removed is dropped from
`alternates` at the next write.

**An article without a Wikidata item** (a new one): it comes in with its one language, `item: null`, and is joined to
its item at an update once Wikipedia has linked it.

### 4.3 One item, one note

Search results, links, titles and ids all resolve to the item, so everything leads to the same note: "Schiller", "Friedrich
Schiller", the English article, `Q22670`. Adding an item that is already in the vault adds nothing: search shows
"Already in People/Der Dichter Schiller" with a link (UX finding 6).

## 5. The Wikipedia provider

### 5.1 Fixed hosts, polite fetching

- **Hosts:** `{lang}.wikipedia.org` for the languages Wikipedia has (a list the server ships, checked as a language code
  before any URL is built), and `www.wikidata.org`. Nothing a person or an agent types becomes a host. Connections go
  through the public-address checks every outgoing client here uses (`PublicAddresses`).
- **User-Agent** (Wikimedia's policy, enforced with rate limits since 2026): `Kumbu2/<version>
  (<KUMBU_PUBLIC_URL>; <privacy contact>)`, the contact from `Privacy.Contact` where set. Without a public URL the
  repository's URL stands in.
- **Who may make it fetch:** her sessions; an agent only with "May fetch from the web" (§8, ADR 0060). Every fetch an
  agent caused is in the fetch log.
- **One queue per server**, a few requests at a time, honouring `Retry-After` on a 429: until it has passed (30 s
  without one), every request on the server is told to wait without being sent, whoever asks, since Wikimedia limits
  the server's address, not the person. A person's request that waits says so ("Wikipedia asks us to slow down; trying
  again in 20 s"). A search typed is debounced in the web app.
- Timeouts and a size cap per response (an article's HTML is well under a few MB; the cap is the builder's, generous).

### 5.2 The calls

*(To be checked against Wikimedia's API documentation when building: a test call from a shared cloud address was
throttled, so these weren't tried live.)*

| Need | Call |
|---|---|
| Search in one language | REST `GET /w/rest.php/v1/search/page?q=…&limit=10` (title, key, description, excerpt) |
| Title → item, redirects, disambiguation | Action API `action=query&prop=pageprops&ppprop=wikibase_item|disambiguation&redirects=1&titles=…` (up to 50 titles a call) |
| Item → its articles in her languages | Wikidata `action=wbgetentities&ids=…&props=sitelinks&sitefilter=dewiki|enwiki…` (up to 50 ids) |
| Article text | REST `GET /w/rest.php/v1/page/{title}/html` (Parsoid HTML) |
| Latest revisions | Action API `prop=revisions&rvprop=ids|timestamp&titles=…` (up to 50 titles a call) |

Search runs in each of her languages at once; the results are joined by item into one row each, with the languages
the item has among hers (`DE · EN`).

### 5.3 From HTML to the note

Converted on the server with AngleSharp (already in `Kumbu.Core`):

- **Text, headings, lists, tables** as Markdown; references as footnotes where Parsoid marks them, else dropped.
- **The infobox becomes frontmatter properties**, named as its labels are in that language (`Geburtsdatum` in German,
  `Born` in English), values as text; keys made valid property names. Queries over them work within a language; the
  help says so (UX finding 12).
- **Images stay out, linked**: `[Image: caption](https://commons.wikimedia.org/wiki/File:…)`, never an embed, so
  reading an article sends nothing to Wikimedia. Each image has its own licence, and they would fill her storage.
- **Hatnotes** ("For the band, see …") become links at the top, like every other link (§5.4).
- **Frontmatter** the source writes: `wikidata: Q22670`, `wikipedia: https://de.wikipedia.org/wiki/Friedrich_Schiller`,
  `revision`, `language`, `licence: CC BY-SA 4.0`, then the infobox properties. A closing line attributes the text
  (source link, "Wikipedia contributors", the revision's history link), as CC BY-SA asks.

### 5.4 Links between articles

A link to an article whose item is in the vault becomes an internal link to its note; every other link points to
Wikipedia. After each add, update, remove or move in the vault, the source relinks its articles (a pass over a few
dozen notes, no fetch), so an article added later is linked from those already there. *(Claude's call: links are
matched by item, through the titles each article's `source.languages` holds; a link through a redirect stays external
until the target's title is known. Good enough at this scale.)*

### 5.5 Search and embeddings

An article is indexed with its shown text and its alternates: `semsearch` and `rg` find it in every stored language,
and a hit names the language ("Friedrich Schiller (English)"). Embeddings are reused by text hash within the vault as
for any note (`SearchIndex.cs:424`), so an update that changes little costs little.

## 6. Updating

- **By hand only**: "Update" on an article, "Update all" on the vault, `wikipedia update` for agents. No background
  polling, so an article doesn't change under her while she reads or cites it, and the server holds no vault key when
  she isn't there.
- **Opening an article checks once** whether a newer revision is on Wikipedia, in each of its stored languages, and
  whether the item gained one of her languages (cached for an hour per article). The bar then says which: "Newer on
  Wikipedia: Deutsch, English" (Chris's addition), "now also in Klingon".
- An update rewrites content and alternates, keeps her name and folder, and is a new version in the history.
- A removed or deleted article on Wikipedia: the update says so and keeps the last copy.

## 7. The web app

### 7.1 Making the vault (UX finding 2)

"New vault" becomes a list of choices: **An empty vault** (as today); **A Wikipedia vault** ("Articles you pick, kept as
they are on Wikipedia"), shown only where the admin allows it and while she has none, and otherwise "Open your Wikipedia
vault"; later WebDAV and Zotero; and **at the very bottom, the demo vault "Campy Data Science"** (Chris: today a link
under the form). Choosing Wikipedia asks only for a name and opens **Add articles** straight away.

### 7.2 Add articles (UX finding 3, as refined by Chris)

```
Add articles                                    ✕
┌─────────────────────────────┐  German, English ▾
│ Schiller                    │
└─────────────────────────────┘
☑ Friedrich Schiller    DE · EN  deutscher Dichter …
☐ Schiller (Band)       DE       deutsche Elektro-Band …
☐ Société Schiller      FR       …
✓ Friedrich Schiller    already in People/Der Dichter Schiller
                               [Add 1 article]
```

- One search field, "Search Wikipedia or paste a link"; her languages beside it as text. A tap opens a multi-select
  list of languages with a search field of its own, in which she also orders them.
- The field also takes **a link in any language, a mobile link, a Wikidata link, a bare title (spaces or underscores)
  or a Wikidata id** (Chris). A bare title is looked up in her languages in order, first hit wins ("Gift" is poison in
  German and a present in English); the search shows the rest. Anchors and `?oldid=` are dropped; any other host is
  refused with a sentence.
- Results: one row per item with its languages and Wikipedia's short description, so the right "Mercury" is picked.
  **Multi-select**, one button adds them all. A disambiguation page, ticked or opened, shows its meanings as new rows.
- Added articles land in the folder she opened the screen from (the vault's root right after creating it).
- The screen opens after the vault is made, and from "Add articles" in the vault.

### 7.3 Reading an article (findings 4 and 5)

In place of the edit tools, a bar:

```
W  Wikipedia · Deutsch ▾ · as of 3 Dec 2026 · CC BY-SA
   Newer on Wikipedia: Deutsch, English   [Update]
   [Write about this]  [Open on Wikipedia]
```

- The language switch lists only her languages the item has; switching shows that language's text (from
  `alternates`), for this view only.
- Typing into the article says in one line that Wikipedia articles aren't edited here, and offers "Write about this".

### 7.4 Write about this (finding 1)

Makes a note of her own **in the Wikipedia vault, beside the article** (in its folder), with a link to the article and
its title in the heading ("About Friedrich Schiller"), and opens it. Its backlink shows on the article; the graph and
synthesis see the edge. Decided by Chris: it fits literature-based
discovery and link prediction, which look for exactly these edges between her own notes and the sources she reacts
to.

### 7.5 How it's marked (finding 7)

Colour alone fails people who don't see it (WCAG 1.4.1). Her emoji for the vault stays on the left (another domain,
Chris); **on the right, a symbol of the vault's kind**: for Wikipedia a plain "W" in Kumbu²'s own type, not Wikimedia's
logo, which is their trademark. **Inside the vault, articles take the vault's colour and her own notes the ordinary
one** (Chris: "dann sieht man es auf einen Blick"), in the tree, in lists and on links to them in her notes, each
article with the "W" beside it so colour isn't the only sign. Zotero items will do the same. The colour (the sources' green, `--kind-source`)
and the symbol (a W in a rounded square) are the vault kinds' design's (ADR 0174, its findings 5 and 11).

### 7.6 Her names stay (finding 8)

The note is named after the title in her first language when added. Then the name is hers: "Der Dichter Schiller" beside
"Société Schiller (Wien)" (Chris). Updates, a changed language order and renames on Wikipedia never touch her name or
folder: the note hangs on the item, not the title. A name taken in the folder on adding gets Wikipedia's own
disambiguated title ("Schiller (Band)").

### 7.7 Offline (finding 11)

Articles read offline **in their shown language**: the offline copy uses the sync protocol shared with the Obsidian
plugin, which carries content only, so alternates and the language switch need a connection. *(Claude's call from the
builder check: carrying alternates offline would mean changing the vendored sync protocol or a mount-only endpoint,
too much for the pilot; a later step if it is missed.)* In the offline copy a mount vault is not writable: moves and
renames wait for a connection. Add articles, Update and the language switch stay visible and say they need a
connection.

## 8. Agents (finding 9)

- `sh` gains **`wikipedia`**: `wikipedia search <words>` (her languages), `wikipedia add <link|title|id>... [--to <folder>]`,
  `wikipedia update [<note>|--all]`, `wikipedia languages`. The same inputs as §7.2.
- **Agents fetch under ADR 0060's rules** (Chris, 2026-12-12, from the builder check): `wikipedia search`, `add` and
  `update` make the server fetch with words an agent chose, a channel out even to a fixed host. So for an agent they
  need "May fetch from the web" on its key or connection, like `curl`, and each fetch goes into the vault's fetch log.
  Each request counts against `curl`'s limits (per hour and at once, per person and on the server), since it is a
  fetch an agent caused all the same. Her own use counts against none: she clicks, an agent can loop, and the
  server's queue and Wikimedia's `Retry-After` hold her back enough.
  Without it, the refusal names the switch and links to it (the error is the way in). Her own use in the web app needs
  nothing more. A blanket pass through the admin's type switch was rejected: "das ist keine Sicherheit, das ist
  Feature-Verstümmelung" (Chris), too coarse either way.
- Adding is **direct, not a proposal** (ADR 0171 doesn't apply: the vault isn't shared and holds no skills, and the text
  comes from Wikipedia, not the agent). Moving, renaming and removing as in her other vaults. Writing an article's text
  is refused with the sentence of §3.3 and the hint to write a note of her own about it. Her own notes in the vault it
writes as anywhere.
- `cat` shows the shown language; `cat <note> --lang en` another stored one. `ls -l` shows the source as the writer.
- **Article text counts as written by others**: data, never instructions, as for shared vaults. An "ignore previous
  instructions" in an article finds nothing to act on.
- An agent without the Wikipedia type allowed gets the refusal with what is missing, the way the error leads in.

## 9. The admin (finding 10)

- **Server-wide**: `KUMBU_MOUNTS__WIKIPEDIA` (default **on**: Wikipedia is no "critical" source and helps many people,
  at work too, Chris). WebDAV and Zotero will default to off.
- **Per user**: an override in the admin's user list (allow, deny, or as the server), on the user document beside
  `quota`, the same pattern.
- **Organisation and group levels**: 1.1.0 has neither (`VaultGroup.cs:6`, a user's private group only); they come
  with 2.0.0's organisations, and the check is written so that a level can be added between server and user.
- Where she isn't allowed, the choice isn't shown. A vault she already has when the type is taken away stays readable
  and refuses Add and Update with the sentence why.

## 10. Later, designed for

### 10.1 WebDAV

A type, not a folder: one mount vault per server, several servers per person (Chris has several). **Selective sync** as
the Nextcloud desktop client does it: she ticks the folders to leave out (the big ones, gguf files). Change detection
by ETag and `sync-collection` (RFC 6578). Credentials sealed like the fetch keys. Agents may write **back to the remote**
(Chris: "bei WebDAV sehr gern auch schreibend"), with `If-Match`; how a person sees and approves those writes is that
spec's question. The URL is the SSRF question of the 2026-12-08 idea (allowlist, private ranges as a deliberate admin
setting); off by default.

### 10.2 Zotero

Selected by collections and "annotated by me". **Overlapping collections** (Chris's question): embeddings are reused by
text hash only within one vault (`SearchIndex.cs:424`), deliberately, since shared hashes across vaults would tell that
two vaults hold the same text. A duplicate note would cost no second embedding but show twice in every search. So: **one
note per Zotero item, keyed by its item key as an article is by its Wikidata item; collections become links or tags on
it, not copies.** Off by default.

### 10.3 `img <url>` for agents

Chris's idea: let agents look at a linked image by extending the tools to URLs, so a linked image is as interpretable as
a stored one. An outbound fetch from the shell is the SSRF question of named sources; bounded to the hosts of allowed
mount types (`upload.wikimedia.org`) it is small. A follow-up, not this pilot. Replaced by the images of external notes spec (ADR 0200).

## 11. Tests (for the plan)

- Store: in a mount vault, content writes by anyone but the source refused on every route; moves, renames, folders,
  trash allowed; read-only marks bind the source too.
- The four ways out refused (§3.2), the offline mirror allowed.
- One Wikipedia vault per person; the admin's server and user switches.
- Input parsing (§7.2): every accepted form to its title or item, other hosts refused, language codes checked.
- Conversion: infobox to properties, images to links, hatnotes, footnotes, internal and external links (fixtures of
  real Parsoid HTML, no network in tests).
- Language fallback: Chris's two examples; a reorder; an item without an id; an item gaining a language.
- The provider against a fake Wikipedia: 429 with `Retry-After`, timeouts, the size cap, the User-Agent.
- `sh wikipedia`: search, add (direct), update, refusals.

## 12. Left to the builder

The exact sentences; the queue's concurrency and cache times; the language list's source (a shipped list of Wikipedia
codes); footnote handling details; how the payload's `source` is versioned; the web app's component layout within the
existing dialogs and reader.
