# Images of external notes: Wikipedia's pictures stored with the article

- **Date:** 2026-12-13
- **Decided by:** Chris (2026-12-13, 17:12 Vienna, from "lass uns Bilder per URL auch reinkippen")
- **Builds on:** [external notes](2026-12-13-external-notes-design.md) (ADRs 0188–0190), which it follows wherever this
  spec says nothing else; it revises that spec's non-goal "images stored" and the image rule of
  [mount vaults](2026-12-12-mount-vaults-design.md) ("images stay out, linked"), and replaces its §10.3 (`img <url>`)
- **Shares with:** [Zotero items](2026-12-13-zotero-items-design.md) §3.3, the source's attachment bound to its note
- **ADR:** [0200](../../adr/0200-a-wikipedia-articles-free-images-are-stored-with-it-as-the-sources-attachments.md)

## 1. The problem

A Wikipedia article in Kumbu² has no pictures. The converter turns each image into a link to its file page,
`[Image: Schiller in 1793](https://commons.wikimedia.org/wiki/File:…)` (`ArticleConverter.cs:373`), so:

- **The person** sees a link, not the portrait, the map or the diagram the article is built around. Showing the
  picture straight from Wikimedia isn't possible either, and shouldn't be: the app's policy allows images only from its
  own origin (`img-src 'self' data: blob:`), so that no note can make the reader's browser call a third party (privacy)
  or carry data out in a URL (exfiltration, agent write proposals design).
- **An agent** can't look at it. `img` reads stored attachments only; reaching the picture means `curl` with "May fetch
  from the web", which `KUMBU_CURL` keeps off by default, and which the external notes design took out of article work
  on purpose (external notes §7).

The pilot left images out for two reasons (mount vaults, "what of an article comes along"): each image has a licence of
its own, and they would fill the storage. Chris, 2026-12-13: *"übertreiben tut die Wikipedia ja eh nicht mit Bildern"*.

### Goals

- An article shows its pictures where Wikipedia shows them, with their captions and their authors and licences.
- They read offline, as the article does, and agents look at them with the `img` they already have.
- No new way out of the server: the pictures come with adding and updating the article, from Wikimedia's fixed hosts.

### Non-goals

- Images for any URL an agent or a person names. That stays `curl -o` (named sources design), where the admin and the
  person decide; the URL itself can carry data out, so it is no channel to open wider.
- Non-free images (logos, film posters, covers), which Wikipedia may show only in that article on Wikipedia (§3.1).
- Audio, video and Wikimedia's maps drawn on the fly (`mw:Kartographer`), which stay out or linked as today.
- Images of Zotero items: a Zotero item's figures live in its PDF.

## 2. Approaches weighed

| | How | Verdict |
|---|---|---|
| **A. Store with the article** | On add and update, the server fetches the article's free images as thumbnails and stores them as the source's attachments, bound to the note; the article embeds them. | **Chosen** (Chris, 2026-12-13). People and agents both see them, offline too, through what exists (embeds, the lightbox, `img`). The fetch is part of adding, from fixed hosts with URLs from Wikipedia's own answer: no input names a host. |
| B. `img <url>` for agents | Agents may look at a picture on `upload.wikimedia.org`; nothing is stored (mount vaults §10.3). | Rejected: people still see only a link; each look is a fresh outbound fetch from the shell. |
| C. Both | A, plus B for pictures A leaves out. | Rejected for now: what A leaves out is left out for a reason (non-free, over the cap); the link to the file page stays for those. |
| D. A proxy | The server passes Wikimedia's pictures through to the browser on demand. | Rejected: the reader's privacy is kept, but every view is a fetch, nothing works offline, and agents gain nothing. |

## 3. What comes along

### 3.1 Which images

- **Files on Wikimedia Commons only**: the converter already tells them apart (`/wikipedia/commons/` in the image's
  `src`). Commons accepts only freely licensed and public-domain files, so every file there may be copied with its
  attribution. Files local to a Wikipedia (`/wikipedia/en/…`, non-free under that Wikipedia's fair-use rules) **stay a
  link**, as today: their use is allowed in that article on Wikipedia, not in a copy.
- **Pictures only**: the file's MIME type on Commons is `image/jpeg`, `image/png`, `image/gif`, `image/webp`,
  `image/svg+xml` or `image/tiff`. Anything else (audio, video, PDF and DjVu pages) stays a link.
- **The lead image**: the infobox's first image, which the converter drops today with the infobox (its rows become
  properties), comes first, above the article's first paragraph. *(Claude's call: it is the article's portrait or map,
  the one picture most articles are recognised by.)*
- **Galleries** (`<ul class="gallery">`) come picture by picture, in their order.
- **The same file twice** (the lead image again in a section) is stored once and embedded where it stands.

### 3.2 As what

- **A thumbnail in one standard width, 960 px**, asked of Commons (`iiurlwidth=960`) and fetched from the URL Commons
  answers on `upload.wikimedia.org`. A file narrower than that comes at its own width. *(Claude's call: Wikimedia serves
  a set of standard widths and throttles every other; 960 is in every published list, unlike 1280 and 1920, and is as
  wide as a note's column on a large screen. The lightbox shows it at that size.)*
- **Always as a raster image**: Commons renders SVG, TIFF and the first frame of animated GIFs as PNG or JPEG
  thumbnails, so no SVG of a third party is stored and no TIFF needs a reader. The stored file is the JPEG or PNG
  Commons answers; animated GIFs and WebP keep their own type where Commons serves them so.
- **Checked as every upload is**: magic bytes against the type, the header's size within the attachment rules
  (`AttachmentPixels`, 50 megapixels, 16,384 px a side), decoded only in the sidecar, never in the server. At most
  **2 MB** a picture: a thumbnail larger than that stays a link. Metadata is stripped as on upload (`ImageMetadata`).

### 3.3 How many

- **At most 30 images per article**, counted across its stored languages, the main language's first, in reading
  order, then each further language's pictures that aren't stored yet. The rest stay links. *(Claude's call: Wikipedia
  articles rarely carry more; a long gallery shouldn't turn one article into tens of MB. 30 × a typical 100–300 KB
  thumbnail is 3–9 MB, at most 60 MB.)*
- They count against the vault owner's storage limit like any attachment. Where they don't fit, the article comes
  without the pictures that don't, which stay links, and the outcome says so (§6).

### 3.4 In the note

Each picture becomes an embed where Wikipedia shows it, its caption and attribution below:

```markdown
![Schiller in 1793, portrait by Ludovike Simanowiz](/Thinkers/.wikipedia/Friedrich Schiller/Ludovike Simanowiz - Friedrich Schiller.jpg)
*Schiller in 1793, portrait by Ludovike Simanowiz* · Ludovike Simanowiz · [Public domain](https://commons.wikimedia.org/wiki/File:Ludovike_Simanowiz_-_Friedrich_Schiller.jpg)
```

- **The alt text** is the caption, else Wikipedia's `alt`, else the file name without its extension (as the link's text
  is today).
- **The attribution line** names the author (Commons' `Artist`, else `Credit`, as plain text, at most 200 characters,
  else "Unknown author") and the licence (`LicenseShortName`, else "Licence", so the link never has an empty text),
  linked to the file's page on Commons, which holds the full licence and its history. CC BY and CC BY-SA ask for author, licence and a link; this gives all three, for each
  picture where it stands. In the article's language, as its attribution line (external notes §5.2).
- Where a picture stays a link (§3.1, §3.3, a failed fetch), the line is today's `[Image: …](…)`, unchanged.

## 4. Where the pictures lie

The pictures are **the source's attachments, bound to their note**, the mechanism the Zotero spec gives its PDF
(Zotero items §3.3, its plan's Task 4, `StoredAttachment.SourceOf`): whichever of the two is built first builds it,
the other uses it.

- **Read-only like the note**: only the source writes, replaces or removes them.
- **They go where the note goes**: moving, renaming, copying to another vault, archiving, trashing and restoring the
  note take its pictures along in the same changeset, and the source rewrites the embeds' paths, as its link rewrites
  are its own (external notes §3). A picture alone can't be moved, renamed or removed.
- **Not in the tree, not in the gallery** *(Claude's call)*: they are part of the article, seen in it. A Zotero PDF is
  one document worth opening on its own and is nested under its note; up to 30 pictures of an article would bury the
  tree. They lie in `.wikipedia/{note name}/` beside the note, a dot folder the tree hides: every source-bound
  attachment lies in `.{source}/{note name}/` (agreed with the Zotero plan, whose PDF is `.zotero/{note name}/{note
  name}.pdf`).
- **Nothing else lies there** *(Claude's call, while building)*: nobody but the source creates a note or a file in a
  `.{source}` folder, and the store keeps no folder markers there (ADR 0072). Such a folder belongs to its note: it is
  there while it holds the note's files and goes with the last of them, so a moved or trashed article leaves no empty
  `.wikipedia/{note name}/` behind. Copying a picture out of its source folder (`cp`) makes a file of her own, without
  the attribution line, which she then owes wherever she uses it.
- **Checkpoints**: an article that has left the vault since a checkpoint stays out of that checkpoint's restore, with its pictures (the external notes rule).
- **Search**: they carry no text, so nothing changes; their captions are in the note.
- **History**: each version of the article names the pictures it embeds; a picture removed by an update stays in the
  history as any attachment does.

## 5. Adding and updating

- **Adding** fetches, after the article's text: one Commons API call per 50 files
  (`action=query&prop=imageinfo&iiprop=url|mime|size|sha1|extmetadata&iiurlwidth=960&iiextmetadatafilter=Artist|Credit|LicenseShortName`),
  then each thumbnail. The note, its pictures and their embeds are one write: an article is never half there. A picture
  that fails (Wikimedia's 429, a timeout, a check of §3.2) stays a link and the article comes; the outcome counts it.
- **Updating** asks Commons again and fetches only what is new or changed (Commons' `sha1` of the file differs); a
  picture no language of the article embeds any more goes, with the update.
- **Hosts**: the Wikipedia client's one way out (`WikipediaClient.GetAsync`) gains exactly two hosts,
  `commons.wikimedia.org` (the API) and `upload.wikimedia.org` (the thumbnails), and keeps its rules: HTTPS, default
  port, no user info, no redirect followed, the body read to its cap. A thumbnail's URL is taken only if it is on
  `upload.wikimedia.org` under `/wikipedia/commons/thumb/` or `/wikipedia/commons/` (a file narrower than 960 px).
  Nothing a person or an agent types becomes a URL: the files' names come from Wikipedia's HTML, and are sent to Commons
  as titles, escaped as every title is.
- **Pacing**: the client's two slots and its 429 hold (`ThrowIfBusy`) bind the pictures too, so an article with many
  pictures waits its turn. The agents' limit of external notes §7 counts the thumbnails too, one request each; a
  picture beyond it stays a link *(revised for 1.1.0's review: first left uncounted, since one add may bring 30
  pictures, but then an agent's add could send 30 requests the limit never saw; a person's session counts her add
  once, as all her requests)*.
- **`KUMBU_WIKIPEDIA` off**: no add or update, so no pictures fetched; stored pictures stay readable with their article.
  No switch of its own *(cut: an operator who wants Wikipedia but not its pictures is a need no one has named)*.

## 6. What people and agents see

- **The web app**: the embeds render as every vault image does (fetched with the session, shown through a `blob:` URL,
  the lightbox on a click), so the app's image policy is unchanged. The attribution line is ordinary Markdown below.
  Typing into the picture's line says what typing into the article says (external notes §5.2).
- **Offline**: the web app's copy takes the pictures too, so the article shows them offline. The sync engine passes
  over dot folders, so a host asks for a source's files (`sourceFiles`, as it asks for the types file): they only ever
  come down, as only the source writes them, and the Obsidian plugin doesn't ask, as it doesn't see external notes
  (ADR 0190). A picture follows the copy's download choice, as every attachment does.
- **Articles added before pictures were stored, a known limit**: they get their pictures only once Wikipedia's revision of them changes, because only a body fetched again carries the placeholders the pictures are found by; an update of an unchanged revision fetches no body.
- **Publishing** an article (external notes §3) publishes its pictures with it, each with its attribution line: they
  are freely licensed, and the line is what their licence asks for.
- **Obsidian and WebDAV** don't see them, as they don't see the note (ADR 0190).
- **Agents**: `external add` and `external update` bring the pictures; their outcome line counts them ("added
  /Thinkers/Friedrich Schiller: Deutsch, English, 12 images (2 left as links)"). `cat` shows the embeds with their paths,
  and `img PATH` looks at one, with no new command and no `curl`. Picture text read through `img` is data, as article
  text is.
- **In a shared vault**, an agent's add waits as a proposal (external notes §7); the proposal shows how many pictures
  come, and applying it writes them with the note.

## 7. Security

- **No SSRF**: the hosts are fixed (§5); a file name from the article reaches Commons only as an escaped title, and the
  thumbnail's URL must be on `upload.wikimedia.org` under the Commons path.
- **No exfiltration**: the browser never fetches from Wikimedia; the reader's address, cookies and the note's content
  reach no third party. The server's requests carry Wikipedia's titles and the files' names only.
- **Untrusted bytes**: checked by type, header and size before they are stored, decoded only in the sidecar (§3.2); no
  SVG of a third party is stored.
- **Untrusted text**: author and licence from Commons are HTML, turned into plain text and escaped as Markdown, as
  captions are today.
- **Storage**: bounded per picture (2 MB) and per article (30), counted against the owner's limit.

## 8. Tests (for the plan)

- Converter: Commons images become embeds with caption, alt and attribution; local (non-free) files stay links; the
  lead image from the infobox comes first; galleries in order; the same file twice embedded twice, stored once; the cap of
  30 across languages, main language first; non-picture MIME types stay links.
- Client: only `commons.wikimedia.org` and `upload.wikimedia.org` beside today's hosts; a thumbnail URL off
  `upload.wikimedia.org` or outside the Commons path refused; redirects not followed; a body over 2 MB not read past its
  cap; `iiurlwidth=960` always; the 429 hold binds thumbnails.
- Store: the pictures are written by the source only, read-only for the person and her agents; move, rename, copy to
  another vault, archive, trash and restore carry them in one changeset with rewritten embeds; a picture alone can't be
  moved or removed; an update replaces changed pictures (by `sha1`) and removes dropped ones.
- Add and update: one write for note and pictures; a failed picture leaves a link and the article comes; storage limit
  reached leaves links and says so; `KUMBU_WIKIPEDIA` off keeps pictures readable.
- Agents: the outcome counts the pictures; `img` on a stored picture works; a proposal in a shared vault carries them;
  the agents' limit counts thumbnails as requests.
- Sync and WebDAV: neither an API key nor a WebDAV share sees the pictures.
- Web: the embeds render from the vault, never from Wikimedia (no `upload.wikimedia.org` in any `src`); the tree and the
  gallery leave the pictures out; offline the article shows them.

## 9. Left to the builder

- The stored files' names (the Commons file name, made safe, is readable in `cat`).
- How the converter hands the image list to the server (a list beside the Markdown, the embeds' paths filled in after
  the fetch), so that the conversion stays pure and testable without the network.
- The exact sentences, kept to the ones given here where given.
