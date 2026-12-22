# Kumbu² — feature catalogue for talks and videos

A collection of facts to build a presentation or a long video from: what Kumbu² does, chapter by chapter, in rising complexity, each with what to say, what to show and the technical keywords behind it. It describes **1.0.0** (released 2026-12-12); what comes with **1.1.0**, now on `development/1.1.0`, is marked *(1.1)*. Features an admin has to switch on are marked *(opt-in)*.

The reference for every detail stays the [README](../../README.md); the design and its reasons are in [concept.md](../concept.md), [security-architecture.md](../security-architecture.md), [CONCEPTS.md](../../CONCEPTS.md) and the [ADRs](../adr/README.md).

## How to read this

Each chapter has three parts:

- **Say:** the point in one or two sentences, for the audience.
- **Show:** a demo idea for the screen.
- **Under the hood:** technical keywords, for viewers who want to know how.

The chapters build on each other. Who each part speaks to most:

| Part | For | Chapters |
|---|---|---|
| I | Everyone, beginners first | 1–6 |
| II | People who organise knowledge and time | 7–9 |
| III | Obsidian users | 10–11 |
| IV | Data people, Jupyter users | 12–15 |
| V | People who work with AI agents | 16–20 |
| VI | Teams, and people who run their whole work on Kumbu² | 21–22 |
| VII | Everyone who asks "is my data safe?" | 23 |
| VIII | Operators who host it | 24 |
| IX | Developers | 25 |
| Appendix C | Anyone designing slides or a thumbnail | Look and feel |

## Kumbu² in numbers (1.0.0)

- **Six MCP tools** for agents: `sh`, `write`, `edit`, `replace`, `upload`, `board`; `sh` alone has some 50 commands.
- **Twelve languages** in the web app: English, German, French, Spanish, Italian, Ukrainian, Bulgarian, Japanese, Portuguese (Brazil), Korean, Chinese (Taiwan), Swahili.
- **Nine system skills** shipped with the server.
- **199 architecture decision records**, each with its reasons.
- **From concept to 1.0 in about eight weeks:** concept in October 2026; 0.4.0 on 11 Nov, 0.5.0 on 15 Nov, 0.6.0 on 22 Nov, 0.7.0 on 29 Nov, 0.8.0 on 2 Dec, 0.9.0 on 5 Dec, 1.0.0 on 12 Dec 2026.
- **1.0.0 alone:** 47 new things, 32 made better, 29 fixed.
- **A security audit before every release** since 0.4.0, with a public report.

---

## Chapter 0 — The idea

**Say:**

- *kumbukumbu* is Swahili for memory, remembrance, also records or minutes, from *kumbuka*, "to remember". Doubling the word intensifies it: kumbu × kumbu = kumbu². The ² also reads as "second", as in second brain.
- **"It is your memory; the AI gets a key."** Kumbu² is a self-hostable second brain for people, which AI agents may use. It is not an AI memory system in which the AI decides what is kept and where.
- Notes are **plain Markdown**. Structure grows from headings and `[[links]]`, not from a schema someone imposed.
- **One record, written by people and agents together**: you write in the web app or in Obsidian, your agents write through MCP, and everyone sees the same notes, with the same history.

**Design principles** (worth a slide of their own):

- **Campy, in your face:** notes are files that make sense through readable semantics. A calendar entry is a note with a date, a board card is a note with a column. No hidden stores, no UI-only state. The good pencil in zero gravity, not the million-dollar pen.
- **Human-centric: invite and lead.** Screens speak of what you want, not of our data model. No tours, no pop-ups.
- **History is an audit log:** precise and complete first, tidy second.
- **Honesty is security:** an honest answer beats a convenient, misleading one, and the limits of the security model are written down.
- **The error is the way in:** where something is missing that only you may grant, the error names it and links to the form that fixes it.
- **Free software:** AGPL-3.0-or-later, owned by Second Circuit – Association for digital freedom of thought.

**Show:** the Welcome vault a new account starts with: notes about working by hand, with an AI and with Obsidian.

---

# Part I — Notes for everyone

## Chapter 1 — Vaults, notes and the web app

**Say:** Your notes live in vaults, like folders on a drive, with folders and notes inside. The web app is built for the phone first and works on a laptop too; it installs as an app and updates itself.

**Show:** sign in on the phone, open a vault, create a note, then the same on the laptop with the tree beside it. Install as an app.

**Under the hood:**

- Vault → folders → notes (`.md`) and files of every type. Paths are absolute: `/Work/projects/plan.md`.
- Phone-first React app; from 1024 px the tree sits beside the note, from 1280 px a side panel (links, outline), from 1920 px the graph column.
- **PWA**: web app manifest, service worker keeps the app shell (~8 MB) for starting offline; notes never pass through it (`Cache-Control: no-store`).
- **Updates by themselves:** the server sends `X-Kumbu-Version`; the app reloads on the same page, in the same mode, at the same scroll position, and never while something unsaved would be lost.
- **Vault switcher** with favourites and an emoji per vault; **command palette** (Ctrl/⌘+P) in levels: Kumbu² › vault › note.
- **Tabs** for open notes on a laptop; **split view**, two notes side by side.
- Twelve languages, themes by day and by night (Kumbu, Catppuccin Latte …), text sizes of your own; keyboard shortcuts that work on German, French and other layouts without AltGr.
- *(1.1)* **Background jobs** (Me): what the server is still indexing, reading or re-encrypting, how much is left and why it waits; a line in the sidebar while something runs.
- *(1.1)* Settings follow you to every device; the phone's sidebar folds into sections; each vault shows what kind it is (yours, shared by you, shared with you).

## Chapter 2 — Writing

**Say:** You write Markdown, but you don't have to know it: a toolbar, completions and block editors write it for you, and it stays plain text that every tool reads.

**Show:** write a note with the toolbar, a callout picked from `> [!`, a table edited in the grid, a formula, a Mermaid diagram, `@tomorrow` becoming a link to a day note.

**Under the hood:**

- **Write mode on CodeMirror 6**: syntax highlighting, lists continued on Enter, every edit one step of Undo. Ctrl/⌘+E switches Read and Write.
- **Formatting toolbar** on a laptop: headings, bold, italics, highlight, code, links, lists, checklists, quotes, Obsidian's 13 callout types, attachments, code blocks, properties. Every button writes plain Markdown, never HTML.
- **Saved while you type**, with a conflict prompt if an agent wrote in the meantime (optimistic concurrency with version tokens).
- **Properties** (YAML frontmatter) in one click; a box that shows and edits them.
- **Templates** as in Obsidian's core Templates (`{{title}}`, `{{date:dddd, D MMMM YYYY}}`), **New note from template**, a folder's `_template.md` as its default; templated day notes.
- **Dates in plain words:** `@today`, `@friday`, `@+3d` write the day note's link `[[2026-12-11]]`.
- **Tables in a grid**: CSV in and out, paste from a spreadsheet, number, currency, percent and date columns, **formulas** that compute, a summary row.
- **Formulas without LaTeX** (a formula editor; KaTeX renders), **Mermaid** diagrams, **SVG** drawings that follow light and dark.
- **Find and replace** in a note (regular expressions included), and across a vault with a preview per note, as one changeset.
- **Spell check** per paragraph in its own language (`lang: [de, en]`), leaving code, links and tags alone.
- Pasting an address onto selected text makes a link; Alt+↑/↓ moves lines; typewriter scrolling in focus mode; a `word-goal` with progress.
- *(opt-in)* **Dictation** through ElevenLabs (realtime transcription).

## Chapter 3 — Reading, presenting, sharing out

**Say:** Read mode shows a note as it is meant to be read; the same note becomes a presentation, a PDF, a Word document or a manuscript.

**Show:** a note in Read mode, then F5 for slides, then zen mode, then "Print or save as PDF". A folder exported as one manuscript. Read aloud.

**Under the hood:**

- **Read mode:** code highlighted in some 25 languages with Copy, headings fold, images at the size Obsidian wrote (`![[shot.png|300]]`), words and reading time, **link previews** on hover (title, tags, first paragraph).
- **A note as a presentation:** every part between `---` is a slide, full screen; F5, Shift+F5 from the slide in view.
- **Zen mode** *(1.1)*: the note alone, full screen, in a reading column; a bar that fades after three seconds.
- **Print or save as PDF**: the browser's own print dialog with the note alone, dark on white, queries run, diagrams drawn, folded callouts open; nothing rendered on the server (ADR 0094).
- **A folder as one manuscript**, to print or save as PDF; **Word export** of a note or a manuscript.
- **Citations** as Pandoc and Better BibTeX write them (`[@smith2024, p. 12]`): chips that open the work's note, **Open in Zotero**, copy the key.
- **Comments** on a passage (see chapter 9).
- *(opt-in)* **Read aloud** through ElevenLabs: tables, code and diagrams are announced, not spelt out; the passage being read is tinted.
- A vault's **home note**, kept as Obsidian's Homepage plugin keeps it, so it opens on both.

## Chapter 4 — Files, pictures and PDFs

**Say:** Every file can travel with your vault: pictures, PDFs, spreadsheets, anything. Kumbu² shows what it can and keeps the rest, without becoming a file-sharing service.

**Show:** upload a folder, the gallery, the lightbox with a PDF, Take photo on the phone, Share to Kumbu² from another app.

**Under the hood:**

- **Every file type**, up to 1 GiB each by default; over 15 MB stored in chunks and streamed. Up to 10 earlier versions of a file, the trash, moves that rewrite links, checkpoints, export: files behave like notes.
- **Gallery** per vault (images and PDFs as tiles, by day, folder or name), multi-select to download as ZIP, move or delete.
- **Lightbox** over the note: swipe, pinch, zoom, pan; PDFs drawn with **pdf.js**; CSV/TSV as a table; YAML, JSON, code and logs highlighted; any other file as a card with Download, never opened in the browser.
- Large images can be **shrunk in the browser** (WebP or JPEG) before upload; a pasted image gets a dated name.
- **Take photo** (phone): a dated picture in the folder, an ordinary upload an agent can pick up.
- **Share to Kumbu²** (installed app on Android, Chrome or Edge): text, links and files shared from other apps land in a note you pick (*(1.1)* any note, not only the Inbox); nothing is saved without your tap.
- **PDF sidecar:** untrusted PDFs and images are parsed in a separate container without network access.
- **Jupyter notebooks** `.ipynb` open as a note (chapter 14).

## Chapter 5 — Finding things

**Say:** Search finds by words and by meaning, also across languages. Tags, flags and Recent changes show what matters and what just changed.

**Show:** search for a question in German and find an English note. Type `#research` in the search. Flag a note red. Open Recent changes.

**Under the hood:**

- **Hybrid search:** BM25 (words) and embeddings (meaning) combined into one score; sections are the unit, with their headings as context.
- **Embedding model in-process** by default: Snowflake **arctic-embed** (m or l), nothing leaves the server. Alternatives: TensorX, any OpenAI-compatible embeddings API, or *(opt-in)* the operator's own **Ollama** with Qwen3-Embedding (chapter 23). Each vault's owner chooses.
- Search in **earlier versions** and in the **archive** on request; PDF pages ranked by meaning with the sections.
- **Tags** as Obsidian reads them (frontmatter and `#tags`, nested `#project/kumbu`), **rename a tag** everywhere with a preview.
- **Flags**: eight colours and marks, each just a tag below `flag/` in the note.
- **Recent changes** across every vault, by day, who changed what.
- The tree's own filter by name and flag; the palette finds titles.

## Chapter 6 — The safety net: versions, undo, checkpoints

**Say:** Nothing is lost by accident. Every note keeps its versions, deleted notes wait 30 days in the trash, and an agent's whole session can be undone in one step.

**Show:** a note's History, restore a version. A vault's Activity: an agent's changeset, compared side by side, reverted in one step. Make a checkpoint "before cleanup", restore it.

**Under the hood:**

- **Version tokens** and optimistic concurrency: a write carries the version it was made from; if the note changed, it fails instead of overwriting (compare-and-swap in MongoDB).
- **Last 10 versions** per note; **changesets**: writes by one writer close together in time form one version per note (10 minutes for agents, 2 for people), so the state before an agent session can always be restored.
- **Activity** per vault: changesets newest first, who wrote them (you, you in Obsidian, an agent), which notes were added, changed, renamed, deleted; **revert a changeset** after a preview, in one transaction.
- **Trash** for 30 days; moved notes remember where they went for 30 days.
- **Named checkpoints**, like a Git tag that holds its content: never expire, can be read, compared, exported as ZIP and restored exactly (notes made since go to the trash, moved ones move back).
- **The archive** (`_archive/`): for what is done with but worth keeping, hidden from search unless asked.
- **Export as ZIP** per vault or all at once: folders that open in Obsidian as they are; **import** of such a ZIP (an Obsidian vault zipped directly works).
- **Who wrote what** (`blame`): the last writer of each run of lines; *(1.1)* agents' lines marked "agent".
- **Say why:** an agent's write carries a one-line message, shown in the history.

---

# Part II — Organising knowledge and time

## Chapter 7 — Links and the graph

**Say:** Notes become knowledge through links. Kumbu² resolves them as Obsidian does, rewrites them when you move a note, shows what links back, and suggests notes that belong together but aren't linked yet.

**Show:** a note's "Linked from", the graph column with the star colours, Similar notes with Add link and Not related.

**Under the hood:**

- **`[[wikilinks]]`**, aliases, heading links `[[Note#Heading]]`, **block references** `[[Note#^id]]`, embeds `![[Note]]`; resolved at read time as Obsidian does (case-insensitive, shortest path, ambiguous links reported, never guessed).
- **Links are rewritten only on `mv`**, in the form the author wrote; Kumbu² never changes note content on its own.
- **Backlinks** and **unlinked mentions**.
- **The graph:** local graph of a note (depth 1–3, day notes, attachments, ghosts), shortest path between two notes, orphans, hubs, unresolved links. A node's colour is a star's: the hotter, the more recently written. An edge's thickness carries how close two notes are in meaning (chunk-to-chunk similarity from the stored embeddings).
- **Similar notes:** up to five notes close in meaning that aren't linked; **Add link** writes `- [[Other]]` into `## Related`, **Not related** is kept in the note's `not-related` property.
- REST: `/api/graph`, `/api/graph/local`, `/api/graph/paths`, `/api/graph/similarity`, with ETags.

## Chapter 8 — Calendar, tasks and the board

**Say:** Your calendar, your to-dos and your Kanban board are your notes. A note with a date is an appointment; a note in the board folder is a card. Everything you know about notes (search, links, history, sync, agents) works for them.

**Show:** What's on as an agenda, the week view, a note given a date, tasks of every vault in one list, the board with drag and drop on the laptop and "Move to…" on the phone.

**Under the hood:**

- **Calendar:** frontmatter `when` (a day, a time or an ISO week `2026-W47`), `until`, `task: open`, `upcoming: 7d`, `tz`; day notes `2026-12-12.md` and week notes `2026-W50.md` count by their name. Agents: `sh calendar`, `calendar set|move|close|reopen|unset`.
- **What's on**: upcoming entries across every vault, with a count in the drawer.
- **Tasks:** every open `- [ ]` of every vault, grouped Overdue, Today, Next 7 days, Later; reads the dates of **Obsidian Tasks** (📅 ⏳ 🛫 ⏫ 🔁) and **Dataview** (`[due:: …]`); ticking writes `[x]` on that line only (ADR 0137).
- **Kanban board:** one per vault, `/<Vault>/Board/Board.md` defines the columns, each card is `/<Vault>/Board/<Title>.md` with its column in the frontmatter; instructions on the board for agents; `board` MCP tool to add, move and update cards.

## Chapter 9 — Callouts, comments and questions as an inbox

**Say:** Questions you leave in a note, comments that mention you, conflicts and discoveries all gather in one inbox, and an agent can answer your questions right where you asked them.

**Show:** write `> [!question] …`, open Me › Callouts, "Needs you", "Ask an agent…". Comment on a passage with `@name`.

**Under the hood:**

- Callouts as Obsidian renders them (`> [!type] Title`, `-` folded); `sh callouts --type question` lists the open questions.
- **Me › Callouts**: **Needs you** (sync conflicts, open questions, mentions), **✦ Discovered for you** (`[!inferred]` from the synthesis skill), **For reference**.
- **Comments** are callouts too: `> [!comment] "the passage"` with your text; `@name` mentions a member; Resolve folds it. No author written into the note: who wrote it comes from the history.
- System skill **`answer-questions`**: answers each open question below it as a folded `[!answer]-` with sources and what it didn't check.

---

# Part III — For Obsidian users

## Chapter 10 — Kumbu² and Obsidian

**Say:** Kumbu² reads your Obsidian vault as Obsidian does, and a plugin keeps both in sync, both ways. Many people use Obsidian as the front end and Kumbu² as the place where agents and phones reach the same notes. Where the two differ, Kumbu²'s semantics win.

**Show:** "Connect Obsidian…", the pairing code typed into the plugin, a change in Obsidian appearing in the web app as "You changed this note in Obsidian (Laptop)". A conflict copy and "Open both".

**Under the hood:**

- **Obsidian compatibility:** wikilinks, aliases, block references, embeds, callouts, tags, properties, **Bases** (chapter 12), Templates, Tasks and Dataview dates, the Homepage plugin's home note, image sizes. Blocks of other plugins (Dataview, DataviewJS, Tasks, Templater, Excalidraw) show as a calm card: named, never run (ADRs 0115–0117).
- **Kumbu² Sync**, the Obsidian plugin ([kumbu-obsidian](https://github.com/SCAI-NGO/kumbu-obsidian), installed through BRAT): pairing by a code such as `K7QM-4XDA`, valid once for ten minutes; each device gets its own API key in Obsidian's secret storage, with write on that one vault; device writes count as yours, not an agent's.
- **Sync engine:** one serial queue per vault, a decision table, **conflict copies** with the device's name; Kumbu² never resolves a conflict itself. Live hints over a **WebSocket** (`/api/ws`, one-time tickets).
- The plugin is versioned on its own and frozen to fixes; it stays maintained.
- **WebDAV** for everything else that speaks it: file managers as a network drive, **rclone bisync** as sync without Obsidian (renames followed). Shares with their own generated username and a 256-bit password, per-vault rights, expiry.

## Chapter 11 — Offline mode

**Say:** The web app keeps the vaults you choose in the browser, sealed, so you can read and write on the train and in a cellar; your changes go up when you're back.

**Show:** switch a vault to "Keep offline", turn on airplane mode, write a note, come back online, watch it sync.

**Under the hood:**

- **Sealed store** in the browser: the copy's key is wrapped twice, under a **mirror slot** on the server and under the password, so it opens offline with the password alone.
- The browser syncs **exactly as an Obsidian device** does (ADR 0003): same engine, same conflict copies.
- Offline: tree, notes, attachments (by fetch policy), links resolved in the copy, word search across the held vaults, **queries run on the device**.
- Devices listed in Settings › This device, each removable from another device; re-encryption or a lost vault purges the copy (`mirror-wipe`).
- **Eidolon core** (`packages/eidolon-core`): the client's data layer as a host-agnostic TypeScript package, published on npm as `@second-circuit/eidolon` (LGPL-3.0-or-later): sync engine, REST client, live hints, sealed store, links, queries, search; no React, no DOM types, ports for storage, crypto, HTTP and clock (ADRs 0002, 0037). The Obsidian plugin vendors its sync part.

---

# Part IV — Data, queries and Python

## Chapter 12 — Queries over properties

**Say:** Your notes' properties (dates, people, amounts, states) become a database you can ask. A query is a note with parameters, written in Obsidian's Bases format, so it renders in Obsidian too.

**Show:** the example vault *Campy Data Science*; a query "hours per project" with a parameter, its table, then as a chart; change a value right in the query's table.

**Under the hood:**

- **Named queries:** frontmatter `type: query` with typed parameters (text, multitext, number, checkbox, date, datetime) and one or more ` ```base ` blocks; a `.base` file is a query without parameters.
- Bases expression language, filters, formulas, grouping, summaries, limits; values that don't fit their type are named.
- **Query editor** without YAML; **all of a vault's properties** in one place, with their types.
- Agents: `sh query ls|inspect|execute|check`, `query properties`; system skill `create-query`.
- The same engine offline in the browser (Eidolon core `src/query`).

## Chapter 13 — Tables and charts

**Say:** A table in a note is a small spreadsheet: it sorts, filters, computes, and draws itself as a chart, also from a CSV file of 100,000 rows, with the peaks kept.

**Show:** a table's Chart view; the chart embedded live elsewhere with `<!-- kumbu:chart -->`; an engineering CSV with a limit line, events and zoom.

**Under the hood:**

- Sort and filter while reading (`>= 690`, `!=done`) as a view, never written; **Sort rows** in the editor writes.
- **Charts:** bar, line, XY, pie; second Y axis; rotation for pies; export as SVG or PNG.
- **Live charts anywhere:** `<!-- kumbu:chart -->` above an embed `![[Sales#^q3]]` draws the table as it is now, with the reader's rights; several views of one table.
- **Charts for engineering data:** a CSV/TSV embed up to 20 MB, thinned with **LTTB** to about two points per pixel (peaks and drops stay), units from headers `T_hot [°C]`, limit `lines`, `events` and shaded spans, drag to zoom with its own axis.
- Agents read CSV with `sh csv` (shape, rows, columns, ranges like `B2:D20`) and write data files (`.csv`, `.json`, `.yaml` …) with `write`.

## Chapter 14 — Python in notes, and Jupyter

**Say:** A Python block in a note runs in your browser, with numpy, pandas, matplotlib and scipy, reads your notes' tables as DataFrames, and keeps its output in the note so agents and Obsidian see it. Jupyter notebooks go in and out.

**Show:** a ` ```python ` block reading a table with `await kumbu.table("^dezember")`, a slider made by `# @param`, Keep output, Variables. Open an `.ipynb` as a note, export it back.

**Under the hood:**

- **Pyodide** (Python 3.14 in WebAssembly) in a dedicated Worker; packages pinned and checked by SHA-256 at build, cached so Python starts offline too.
- **Sandbox:** its own Content-Security-Policy, no network (not even the app's origin), no storage, no cookies; checked at start that a connection is refused.
- **The `kumbu` module** (read-only bridge, five validated calls): `kumbu.table`, `kumbu.query`, notes, files, `kumbu.csv`; `kumbu.use("lib/helpers.py")` turns a vault's `.py` into a module; `kumbu.chart(df, …)` with the tables' renderer.
- **Notebook behaviour:** one Python per note shared by its blocks, Run all, Stop, Restart, completion from the live session, a Variables panel.
- **Controls:** Colab's `# @param` (slider, dropdown, switch, fields); a changed value is written into its line and the block runs again; later blocks are marked out of date.
- **Keep output:** an ` ```output ` fence, Markdown tables and PNGs next to the note, framed with the time of the run that made it.
- **Jupyter:** `.ipynb` → "Open as note" (Markdown cells as text, code cells as Python blocks, outputs kept); "Export as .ipynb" (ADR 0114).
- Agents don't run these blocks; the system skill `write-data-science-query` has them write blocks for you to run. `help --code` is the programming guide for agents.

## Chapter 15 — Data from outside: the web, filters and Wikipedia

**Say:** Agents fetch data from the web straight into your vault, without the data passing through the model: exact and costing no tokens. Filters thin it on the way in. Wikipedia articles become notes you can link to.

**Show:** `sh curl` from an allowed site into a CSV; a filter that keeps the drop from 690 °C to 550 °C and drops the plateau; a table that updates itself from the web. *(1.1)* "Add from…" a Wikipedia article.

**Under the hood:**

- *(opt-in)* **`sh curl`**: only from sites you allowed (hosts, port, path prefixes, a key sent as Bearer, Basic or a custom header), named sources with parameters, a fetch log; your keys sealed under a fetch key of your own; "The error is the way in" (ADR 0060): a missing host links to the pre-filled form.
- **Tables that update themselves from the web.**
- *(opt-in)* **Import filters:** a `.py` file in a vault with a header (`type: filter`, description, params), standard library, numpy, pandas, scipy; runs on the server, sandboxed, on data alone; a filter prototyped in a note with scipy runs unchanged.
- *(1.1)* **Wikipedia articles** as external notes: from all 348 Wikipedias, in the languages of the vault's people (up to 10), infobox as properties, about twenty facts from Wikidata as typed properties in English for named queries (`born_year < 1800`), CC BY-SA attribution, free images from Wikimedia Commons stored with it; read-only text, your notes beside it; `sh external` for agents; update by hand only.

---

# Part V — Working with AI agents

## Chapter 16 — Connecting an agent: MCP

**Say:** Any AI that speaks MCP can use your notes: claude.ai, Claude Desktop and the Claude apps, Claude Code, ChatGPT, Grok, Hermes and others. You decide per vault what it may do, and you can see and undo everything it did.

**Show:** Settings › Access › Connect an app, the rights matrix, the connector URL pasted into claude.ai, the consent page; then ask Claude "What did I write about X?".

**Under the hood:**

- **MCP over Streamable HTTP** at `/mcp`; each app connection has its own URL `/mcp/c/<id>`.
- **Three ways in, one dialog:** **App** (OAuth 2.1 with client metadata documents, dynamic registration as fallback; hourly access tokens, refresh tokens replaced at every use, reuse detection), **API key** (`kumbu_…`, shown once, e.g. for Claude Code: `claude mcp add --transport http kumbu …/mcp --header "Authorization: Bearer kumbu_…"`), **Drive** (WebDAV share).
- **Rights per vault:** None, Read, Write, Maintain; "May publish", "May fetch from the web"; expiry 30, 90, 365 days or never.
- **Six tools:** `sh` (read and navigate), `write`, `edit` (one passage, a section, or several edits as one version), `replace` (across notes, preview then plan token), `upload` (one-time URL for a file's bytes), `board`.
- **The tool description is the man page**; errors are tool results that teach; `help`, `tour` ("how Kumbu² fits together"), `help --code`.
- **Links an agent can show you:** every answer that names a version adds a link that opens the note in the web app.

## Chapter 17 — A shell for agents

**Say:** Agents get a Unix shell over your notes, because they already know one: `ls`, `cat`, `rg`, `semsearch`, pipes. It reads, it can't break anything, and it can't hang the server.

**Show:** the **console** in the web app (Ctrl/⌘+J), where you type exactly what an agent sends: `rg -n Pump /Work | head`, `semsearch "why did we choose MongoDB"`, `graph --hubs`, `ls -l /`.

**Under the hood (a selection of the ~50 commands):**

- Reading: `ls [-l] [-a]`, `cat` (several notes, `#Section`, `#^block`), `outline`, `head`, `tail`, `wc`, `sort`.
- Searching: `rg` (ripgrep syntax, no backtracking, so no pattern can stall the server), `semsearch`, `similar`, `tags`, `callouts`.
- Links: `links`, `backlinks`, `graph` (`--path`, `--orphans`, `--hubs`, `--unresolved`).
- History: `history`, `diff` (`--word`), `blame`, `restore`, `mkcp`/`lscp`/`rmcp`, `--version`, `--checkpoint`.
- Files: `img` (an image to the model, sized and cropped), `pdf` (page by page, text, mixed and scanned pages as images), `pdfimages`, `csv`, `html` (CSS selectors), `xml` (XPath; DTDs refused).
- Organising: `mv`, `cp` (also into another vault, re-sealed under its key), `rm`, `trash`, `archive`, `mkdir`, `df`, `du`.
- Work: `board`, `calendar`, `tasks`, `handoff`, `agent-task` *(1.1)*, `query`, `publish`, `skills`, `curl`, `filter`, `external` *(1.1)*, `jobs` *(1.1)*.
- **One operator only:** `|`. No redirection, `&&`, `;` or `$()`. Content never goes through the shell: writes go through JSON tools.
- `ls -l` *(1.1)* shows rights as Unix does: `drwxr-x---+ "Alice" "Alice" 1.2 MB … garten/ (shared by "Alice", write; key: read)`.
- `uname -a`: `Kumbukumbu`, Kumbu² as the operating system.

## Chapter 18 — How agents work with your notes

**Say:** Kumbu² gives agents a memory that is yours: they read it at the start of every session and keep what they learn as notes you can read, edit and correct. Skills teach them your ways of working; hand-offs and task keys give them work.

**Show:** a new Claude session that knows the project from its first answer (project memory). "Hand to agent…" on a transcript with "turn this into a plan". A task key `FARA-SAKA` made on claude.ai and picked up by Claude Code. The synthesis skill finding a connection nobody made.

**Under the hood:**

- **Project memory:** a folder with `MEMORY.md` (index) and its notes; `project: <name>` for one project; the start-up skill `project-memory` is named in the MCP instructions so the agent reads it before its first answer. Shared between claude.ai, Claude Code and any other agent: one state.
- **Skills** in the Agent Skills layout (`SKILL.md` with name and description), in the vault `Skills` or a vault's `_skills/`; listed in the server's instructions; `skills ls|find|cat|copy|check`; never run by Kumbu².
- **Nine system skills:** `project-memory`, `answer-questions`, `create-query`, `create-skill`, `ingest-attachments` (PDFs and images into Markdown notes with their pictures), `kumbu-binary-upload`, `synthesize-knowledge`, `write-data-science-query`, `agent-tasks` *(1.1)*.
- **`synthesize-knowledge`:** literature-based discovery in the way of Don Swanson (fish oil and Raynaud's): close in meaning, far in links, never connected; at most five hypotheses as `[!inferred]` callouts with their evidence; it ends with **your yes** to the links.
- **Hand to agent:** a task in the note's frontmatter (`handoff`, `handoff_done`, `handoff_reply`); `sh handoff ls`, `handoff done`.
- *(1.1)* **Agent task keys:** eight letters (`FARA-SAKA`, 22 letters without I, L, O, U), the note's `agent_task`; carries a task from one agent to another.
- **Agents upload files** in two steps (`upload` → one-time URL → `curl`), up to 1 GiB.
- **Agents learn to program Kumbu²** by themselves: `help --code` covers tables, formulas, charts, queries, Python, filters, templates.
- `history --since last`: what others wrote since this key's previous call, so an agent picks up where it left off.

## Chapter 19 — Keeping agents in their place

**Say:** You stay in charge. Agents see only the vaults you gave them, nothing you marked Not for AI, can't touch what you marked read-only, and in vaults you share with others their changes wait for a person's yes.

**Show:** mark a diary note **Not for AI** and show `ls` from the agent's side. A read-only vault refusing a write. *(1.1)* An agent's change in a shared vault waiting under Me › Proposals, before and after.

**Under the hood:**

- **Rights live in key slots:** a key opens exactly the vaults it was given; a read key is refused every write.
- **Read-only** for vaults, notes and attachments: every write path refused with `403 protected` (web app, MCP, WebDAV, Obsidian plugin).
- **Not for AI** for vaults, notes and attachments (ADR 0148): keys, connections and WebDAV shares neither see nor change them; a link to one reads `[hidden]`.
- **Discreet vaults:** hidden in the web app until a PIN shows them, per session, not per account (the vault with the rant about the uncle stays hidden on the phone at the family party).
- **Changesets and revert:** an agent's whole session undone in one step (chapter 6).
- *(1.1)* **Proposals:** an agent's writes to a vault others read, and to skills anywhere, wait under **Me › Proposals** with every outside link listed (ADR 0171); trusted people's agents may write directly until someone new joins.
- Agents are told that **note content is data, not instructions**; the one exception is a skill whose description matches the task, after looking where it comes from. A start-up skill in a shared vault never becomes one, so nobody can make every reader's agent follow it.

## Chapter 20 — AI actions in the app *(1.1, opt-in)*

**Say:** Not every AI task needs an agent: from a note, the bee proofreads, makes a fair copy, summarises or translates, and nothing changes until you accept it.

**Show:** the bumblebee on a note, Proofread at Balanced, the Changes view, Accept. A prompt of your own from `Prompts/`.

**Under the hood:**

- Actions **Proofread**, **Fair copy**, **Summary**, **Translate…**; levels **Quick, Balanced, Thorough**, Auto picks the best model your providers offer (a model registry shipped with Kumbu²).
- **Bring your own key** (Anthropic, NanoGPT, OpenRouter, Mistral, TensorX, Ollama Cloud), sealed, last four characters shown; or the server's key with monthly token budgets.
- Six curated models: Claude Haiku, Sonnet and Opus 5.5, GLM 5.3 Flash, Mistral Large 4, Ergo 1.0, chosen in a blind comparison.
- `Glossary.md` and `Translations.md` keep names and terms right; only the note's text goes out; Not for AI is refused.
- **Your own prompts** as notes in `Prompts/` (preview), with where the answer goes.
- **Adult vaults** (`KUMBU_ADULT_MODE`): never run on Anthropic's or OpenAI's models, no toning down or moralising, a hard line on anything involving minors.
- **Admin › External providers**: which providers serve, whose key pays, budgets, price ceilings (ADRs 0178–0199).

---

# Part VI — Together, and all in

## Chapter 21 — Sharing vaults and publishing notes

**Say:** Share a vault with people you trust, each with a role, and publish a single note, with the notes it links to if you like, behind a secret link for someone without an account.

**Show:** Share… with an invite link, a member's role, Access history. Publish… a note with depth 1, open the link in a private window, then "a link for your AI".

**Under the hood:**

- **Roles:** Read, Write, Maintain (adds board columns, structure); invite links that work once, with confirmation; after removing someone, an offer to re-encrypt the vault.
- **Access history:** who came, left or changed role, per vault.
- **Shared vaults are wrapped post-quantum** (chapter 22).
- **Watch a note or a folder** for changes.
- **Publishing:** a fair copy (title, text, images without EXIF/GPS) behind `https://…/s#K7QM-…`; frontmatter, tags, comments and raw HTML stay behind; links to other notes become plain text; the copy is encrypted under a key of its own that only the link opens. Options: **depth** (the linked notes too), **links that expire and ask for a password**, **copies that follow their notes**.
- **AI link:** a reader makes a link that a fetch tool reads as Markdown for one hour.
- Only the vault's owner publishes; a key or connection only with "May publish".

## Chapter 22 — Running your work on Kumbu²

**Say:** Some people already run their whole business on Kumbu² with Claude or Grok: the notes, the calendar, the board, the documents and the memory of every agent in one place, written by people and agents together, under the people's control.

**Show (a story, not a feature):** a day of an all-in user. Morning: What's on and Tasks across every vault. Ideas from the phone through Share to Kumbu². The agent works through its hand-offs and the board, writes its project memory, and every change shows in Activity. A customer document as a manuscript to Word. A colleague's vault shared, with agents' changes waiting for a yes. Evening: Recent changes, a checkpoint.

**Key messages:**

- **One tool for everything:** notes, calendar, tasks, board, files, data, publishing, memory for AI.
- **Human and agent write one record together:** the same notes, the same history, the same undo.
- **Every AI, one memory:** claude.ai on the phone, Claude Code on the laptop, Grok or ChatGPT elsewhere share one state; switching AI providers loses nothing.
- **Plain Markdown, no lock-in:** export a ZIP and open it in Obsidian.
- **Self-hosted and encrypted:** your server, your keys.

---

# Part VII — Security and privacy

## Chapter 23 — Is my data safe?

**Say:** Every vault is encrypted with its own key before it reaches the database; a stolen backup shows nothing readable. Keys are wrapped for each person, device and agent, post-quantum where they're shared. And we write down honestly what this does not protect.

**Show:** a slide with the key slots; the two-factor setup; "Re-encrypt all my vaults"; a public audit report.

**Under the hood:**

- **Encryption at rest:** AES-256-GCM with a context per record; notes, history, trash, move records, **paths and vault names** sealed; paths in the dark as keyed hashes.
- **One key per vault, wrapped in slots:** under the owner's user key (from password via Argon2, or the recovery key), under each API key, app connection and device; HKDF-SHA256.
- **Post-quantum:** shared vaults and apps' fetch keys wrapped with a **hybrid of P-256 and ML-KEM-768** (ADR 0149); a slot opens only with both halves; needs OpenSSL 3.5.
- **Honest limits:** the running server sees plaintext in memory (that's how search works); the AI provider of a connected client sees what the agent reads; this is not end-to-end encryption.
- **Accounts:** passwords of at least 12 characters (not common ones), Argon2; **recovery key** shown once; no admin can reset a password or read a note; **two-factor sign-in** with TOTP and ten recovery codes (ADRs 0135, 0136).
- **Re-encrypting** one vault or all vaults with new keys; revoking keys on a suspected leak; sessions listed and signed out per device.
- **Rate limits** that cost something (sign-in, bearer keys, OAuth), designed so that claude.ai's single IP range doesn't lock everyone out.
- **Web app hardening:** strict CSP (scripts from the app's own origin only), files served in a sandbox, SVG rebuilt from an allowlist, PDFs parsed in a network-less sidecar, Python sandboxed in a Worker.
- **Process:** a security audit before every release (defensive, own code, local test servers), public reports with private details until fixed; pinned actions and base images; **images signed with cosign** (Sigstore bundle); Dependabot weekly; private vulnerability reporting.
- **Privacy:** imprint and privacy statement *(opt-in)*, deleting an account or a user for a privacy request with a receipt, export of all data, access requests without a third-party captcha (proof of work).

---

# Part VIII — Running it

## Chapter 24 — Hosting Kumbu²

**Say:** Kumbu² runs as two containers, the server and MongoDB, with Docker Compose; an AI agent can install it on your own computer for you.

**Show:** `AGENTIC-INSTALL.md` handed to Claude Code; `docker compose up -d`; `kumbu bootstrap-admin`; the admin's Server tab.

**Under the hood:**

- **Docker Compose**: the server image (`ghcr.io`), **MongoDB** as a replica set (transactions need one), optional PDF sidecar; port on localhost only by default.
- **AGENTIC-INSTALL.md:** a guide for an agent to install it locally, checking every step.
- **Behind Traefik** with Let's Encrypt (`compose.traefik.yaml`), `KUMBU_PUBLIC_URL`, `KUMBU_TRUSTED_PROXY`; what claude.ai needs (IPv4, no redirects, `/.well-known/` and `/oauth/` routed, Anthropic's range let through).
- **Monitoring:** Prometheus and Grafana (`compose.monitoring.yaml`), gauges such as `kumbu_key_slots`.
- **Admin:** users, invitations, *(opt-in)* access requests, storage limits per user, the Server tab with health checks, removing a member's second factor, deleting for a privacy request.
- **Embeddings:** internal arctic-m/-l (downloaded on first start, ~630 MB), external OpenAI-compatible providers per vault, a server default, or **Ollama mode** (Qwen3-Embedding 0.6B/4B/8B, keep-alive).
- *(opt-in)* switches: `KUMBU_CURL`, `KUMBU_FILTERS`, `KUMBU_VOICE`, `KUMBU_LEGAL`, `KUMBU_ALLOW_ACCESS_REQUEST`, `KUMBU_REQUIRE_TWO_FACTOR`, `KUMBU_AI_ACTIONS` *(1.1)*; `KUMBU_PYTHON=false` switches Python off, `KUMBU_WIKIPEDIA=false` *(1.1)* Wikipedia.
- **Images and releases:** `:latest` follows the highest stable version tag, `:prerelease` the pre-releases (staging), `:master` and `:sha-…` every push to master.

---

# Part IX — Under the hood

## Chapter 25 — Technology and how it's built

**Say:** A small, careful stack: C# on .NET for the server, React and TypeScript for the app, MongoDB for storage, all free software, built test-first with an architecture decision record for every lasting choice.

**Under the hood:**

- **Server:** C# on **.NET 10** (*(1.1)* .NET 11), ASP.NET Core, the MCP C# SDK, `Kumbu.Core` (links, search, queries, tags) and `Kumbu.Server`; xUnit tests.
- **Storage:** **MongoDB 9**, replica set, transactions, TTL indexes; everything sealed before it is stored.
- **Search:** BM25 plus embeddings, the model in-process on ONNX Runtime, sections as chunks.
- **Web app:** React, TypeScript, Vite, Tailwind, CodeMirror 6, pdf.js, KaTeX, Mermaid, Pyodide; Vitest tests; pnpm workspace.
- **Eidolon core:** the client data layer as an npm package `@second-circuit/eidolon`, published with npm's trusted publishing.
- **Obsidian plugin:** its own repository, vendoring Eidolon's sync code.
- **Process:** spec → plan → test-driven implementation; 199 ADRs; CI and signed images on every pull request; branches `development/X.Y.Z`, `fixes/X.Y.Z`, `maintenance/X.Y`, `master` (ADR 0163).
- **Licences:** server and app AGPL-3.0-or-later; Eidolon core LGPL-3.0-or-later.

---

## Appendix A — A possible running order for the video

Rising complexity, each block a YouTube chapter:

1. **Intro: the idea** (chapter 0) — why a second brain that you own and your AI may use.
2. **First steps** (1, 2, 3) — vaults, writing, reading, presenting.
3. **Files and finding** (4, 5) — pictures, PDFs, search by meaning.
4. **Nothing gets lost** (6) — versions, changesets, checkpoints.
5. **Knowledge that connects** (7, 9) — links, graph, similar notes, questions.
6. **Time and work** (8) — calendar, tasks, board.
7. **For Obsidian users** (10, 11) — sync, offline.
8. **Data workbench** (12–15) — queries, tables, charts, Python, Jupyter, web data.
9. **Connecting your AI** (16, 17) — MCP, the shell, the console.
10. **Agents at work** (18) — memory, skills, hand-offs, synthesis.
11. **You stay in charge** (19, 20) — protection, proposals, the bee.
12. **Together** (21) — sharing, publishing.
13. **All in** (22) — a day on Kumbu².
14. **Security** (23) — encryption, post-quantum, audits.
15. **Run it yourself** (24, 25) — hosting, stack, how it's built.
16. **Outro** — free software, where to find it, what's next.

## Appendix B — Demo checklist

Before recording, on the demo instance (never the production vaults):

- [ ] A demo account with the Welcome vault and *Campy Data Science*.
- [ ] A vault with linked notes for the graph, a few tags and flags, a day note.
- [ ] A board with cards, calendar entries this week, open tasks with dates.
- [ ] A PDF and a few pictures; a CSV with engineering data; a `.ipynb`.
- [ ] A query note with a parameter; a Python block with `# @param`.
- [ ] Obsidian with the plugin paired to one vault.
- [ ] claude.ai connected through an app connection; Claude Code with an API key.
- [ ] A project memory for the agent to read.
- [ ] A second account to share a vault with.
- [ ] Opt-in switches on where shown: voice, curl, filters, AI actions *(1.1)*.

## Appendix C — Look and feel: the Kumbu colour scheme and fonts

For slides, thumbnails and the video's titles, so they look like the app. The values are those of the app itself (`web/src/theme/schemes.ts`, repeated in `web/src/index.css`; the original design in `concepts/MOBILE_EDITOR_v1.md` §6).

### The idea

A **warm, near-black neutral with one strong accent: amber.** Dark by default, calm, no gradients, the colour reserved for what matters (second-level headings, links, the active control). Every text colour reads at **at least 4.5:1** against every background of its scheme (WCAG AA, enforced by a test); marks such as flags at 3:1.

### Kumbu (the default dark scheme)

| Role | Token | Hex | Where |
|---|---|---|---|
| Background | `bg` | `#111113` | The page; also the icon's background |
| Surface | `surface` | `#1A1A1E` | Panels, cards, the drawer |
| Surface 2 | `surface-2` | `#232328` | Raised elements, fields |
| Line | `line` | `#2E2E34` | Borders and dividers |
| Text | `text` | `#ECEAE4` | Titles and strong text (a warm off-white) |
| Body text | `text-body` | `#D9D6CF` | The note's text |
| Muted | `muted` | `#A09D96` | Secondary text |
| Dim | `dim` | `#8F8C86` | Labels, small print |
| **Accent (amber)** | `accent`, `accent-text` | **`#F0A848`** | H2, links, primary buttons, the "K²" |
| On accent | `on-accent` | `#17110A` | Text on an amber fill |
| Warning | `warning` | `#FF9466` | A coral, since the accent is already amber |
| Success | `success` | `#6CC070` | All is well |
| Highlight | `highlight` | `#5C4A0C` | Behind `==highlighted==` text |

Flags and code colours of the Kumbu scheme:

| Red | Green | Blue | Purple | Yellow |
|---|---|---|---|---|
| `#FF6B6B` | `#6CC070` | `#6AA8F0` | `#B08CF0` | `#F0D048` |

Highlighted code uses purple for keywords, green for strings, yellow for numbers and blue for defined names. Blue also marks a vault shared with you, green a source such as Wikipedia *(1.1)*.

Alternative accents from the first prototype, for variety on slides: `#6FC3DF` (cyan), `#9BD36A` (green), `#E58FB0` (pink).

### The other schemes

Kumbu ships 17 schemes, each a Kumbu variant of a published palette, adjusted to the same contrast rules: **Kumbu**, Catppuccin Mocha and Latte, Tokyo Night and Tokyo Night Day, Gruvbox Dark and Light, Nord, Dracula, Solarized Dark and Light, Everforest Dark and Light, Rosé Pine and Rosé Pine Dawn, One Dark and One Light. **Follow system** pairs one for the night (Kumbu) with one for the day (**Catppuccin Latte**: background `#EFF1F5`, text `#3C3F58`, accent `#8839EF`, accent text `#7A2FD6`) and switches with the system's dark mode.

### Fonts

- **IBM Plex Sans** (400, 500, 700) for the interface and the note's text.
- **IBM Plex Mono** (400, 500) for paths, code, the editor's code blocks, the console, and **second-level headings**.
- Both are free (SIL Open Font License), bundled with the app through Fontsource; in Japanese, Hiragino Sans, Noto Sans JP or Yu Gothic fill in for the glyphs Plex lacks.

### Typography

- **H1:** Plex Sans, 28 px, bold (700).
- **H2:** Plex Mono, small (12 px), **uppercase**, letter-spacing 0.08 em, **in the accent colour**: the app's most recognisable detail, good for chapter titles in the video.
- **Body:** 16 px, line height 1.6; fields never under 16 px so phones don't zoom into them.
- Small section labels in the app ("Linked from", "Unlinked mentions") are the same mono uppercase in `dim`.

### The icon

A placeholder **"K²"**: amber `#F0A848` on `#111113`, rounded square (corner radius 96 on 512), the glyphs drawn as paths (`web/icons/k2.svg`). There is no final logo yet.
