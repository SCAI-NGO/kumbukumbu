# Links across vaults — design

Status: decided in the omnibus run of 2026-12-22 for 1.1.0, and reviewed by Chris the same day; the calls left to him are answered at the end.
Builds on [Note deep links](2026-11-17-note-deep-links-design.md) and ADR 0208. Record: [ADR 0216](../../adr/0216-a-link-into-another-vault-is-its-web-address.md).

## Why

People keep several vaults, and what they write in one refers to what lies in another: a diary to a project, a private
note to a shared plan. Today the only way is to paste a note's web address. It opens, in a new tab, as a bare address;
the note it leads to doesn't know of it, and it dies when that note moves.

## Goals

- A link to a note or file in another vault reads, opens and previews like a link within the vault, under the reader's own name for that vault.
- The note linked to shows it under "Linked from"; agents see it in `links` and `backlinks`.
- It keeps leading to its note after a move, wherever that is possible without writing into other people's vaults.
- Writing one takes no more than writing any link: `[[`, or a copied link pasted.
- **Nobody learns anything from Kumbu² about a vault they can't open.**

## Non-goals

- **A new syntax.** See Approaches.
- **The graph across vaults.** It is drawn, cached and queried per vault, for agents too; a second vault's nodes in it are a project of their own, and "Linked from" answers the question asked most.
- **Embeds** (`![[…]]`) of another vault's notes or images: the text would seem to be in this vault when its readers can't see it.
- **Linked notes as context for AI actions.** They stay within the vault, as decided for 1.1.0 (omnibus brief, B3).
- **Links that follow a note into another vault.** Saying where it went would tell the old vault's members of the new one. They lead nowhere then, as links within the vault do (ADR 0103).
- **Soft links**, one note living in two vaults: a different idea, in the backlog.

## Approaches

1. **The note's web address, recognised** (chosen; the form is Chris's decision of 2026-11-17): `[Plan](https://kumbu.example.org/n/<vault id>/projects/plan.md)`.
   It names the vault by its id, so it works for every member whatever they call it. Every other tool reads it as an
   ordinary link that opens. Agents get it already with every `cat` and write. Links people have pasted since 0.6.0
   become links across vaults by themselves.
2. A wikilink with the vault's name, `[[Work:plan]]`. Shorter, but every member may call the vault differently, a rename breaks it, and in Obsidian it is a broken link.
3. A stable id for each note, so a link survives any move. New to the data model, the sync and the export, and the address in a note says nothing to its reader any more. Too much for what a move record does already.

## The design

### 1. What counts as one

An `http(s)` address whose path is `/n/<vault id>/<path>`, the id being 32 lower-case hex digits, as a Markdown link, in
angle brackets or bare; not in code. The server and the web app end an address alike, as Markdown does; one list of cases tests both. Its fragment (`#Heading`, `#^block`) says where in the note.

**The id decides, not the host.** The ids are random and belong to one vault anywhere. So an address from before the
instance moved to another domain still leads to its note, and an address that borrows a real id opens our note rather
than the foreign host.

It becomes a link across vaults only for a reader **who can open the vault of that id right now**. For anyone else it stays
what it is written as, an ordinary web link. An address of the vault the note is in counts too, and shows without the
vault's name.

### 2. What a reader who can't open the vault learns

The question that shapes the design. **From Kumbu²: nothing.** The link isn't marked as broken, locked or missing; it looks as any web link, and
opening it gives the one page of the deep links design, the same whether the vault, the note, or neither exists. The same
holds for a discreet vault while it is hidden, for its owner too.

**From the text: what its writer wrote**, the link's words and, in the address, the note's folder and name. Kumbu² can't take
that out: the text is the vault's, its members read, sync and export it. So it is said **before** it is written: in a vault
others read, the suggestions from another vault carry the line "Others in Team will see this name and folder." (Not when
the address is pasted: a paste isn't stopped to be argued with.)

**A discreet vault's notes are never suggested in a vault that isn't discreet.** Its name on a list is harmless while it is shown;
a link left in an ordinary note says for good that it exists.

**The other direction:** "Linked from" shows a link only to a reader who can open the vault it is written in. The members of a
shared vault never learn that somebody's private notes link to theirs. Nothing about it is stored: it is worked out for
each reader from the vaults open to them.

### 3. Finding what links here

`backlinks` and "Linked from" look through the notes of every vault the caller can open for the target's address. The notes
are in memory, the search is for one fixed string, and only a note that has it is parsed. **No index, no format change**: the
sealed link extracts stay as they are. That also keeps what one vault says of another out of the database.

Left out: links written in a drive's files, whose text isn't kept (ADR 0201). A link *to* a drive's file works. Notes a Not for AI
mark hides from the caller neither appear nor are named (ADR 0148).

### 4. When the note moves

- **`mv` rewrites the address in the vault of the move, and in the mover's own vaults that nobody else reaches**, as it rewrites links within the vault. Each other vault is a batch and a changeset of its own after the move; what can't be written there (changed meanwhile, a skill) keeps the old address, and the answer says so.
- **In a vault others read, the address stays.** Rewriting it would tell them the note's new folder, and would be a change outside the person's own vault that nobody approved (ADR 0208). It leads to the note all the same: **an address whose note has moved is followed** by the move's record, for those who can open the vault, for the 30 days it is kept. `mv` says how many such links there are.
- A vault the mover's key or session can't open is neither changed nor mentioned; its links are followed for the 30 days.

Following happens where a link is read: opening it, `links`, `backlinks` (a link by an old address counts, as long as nothing new lies there).
A note at the old path always wins over the record.

### 5. The web app

- **In a note:** the link looks as a link to a note, with its preview, its source's mark if it leads to an article, and opens in the same pane. After it stands the vault's name, small. A bare address shows the note's title in its place. If the note isn't there, a click asks where it went, and ends at the "not here" page.
- **`[[` and `](`:** below the vault's own matches, up to three notes of other vaults, once two characters are typed, each with its vault and folder. None for a path in this vault, a web address being typed (it would read every vault for nothing), or an image. Picking one writes `[Title](address)`. Own matches always come first, so the list a person knows doesn't change under their fingers.
- **Copy link to share between vaults:** the menu of a note or file gains **Copy web address**, beside the other copies.
- **Linked from:** notes of other vaults in the same list, after the vault's own, the crumb beginning with the vault's name.
- **Offline:** links into vaults kept on the device open; the others are web links. "Linked from" needs the server, as today.

UX review of these four, in short: no new screen, no new gesture; the vault's name is the only new mark, and it answers "why am I in another
vault now?" before the click; the one warning stands where the choice is made, not in a dialog after it.

### 6. Agents

The same gesture as a person's. `cat` prints a note's address already; `links` says where one leads
(`→ /Work/projects/plan.md`, or `→ /Work/plans/plan.md (moved from /Work/plan.md)`), `backlinks` lists lines of other vaults.
`links <directory>` reports one whose note is gone. The tools' texts say it once: within a vault the path, into another the
address. Writing one is an ordinary write: into a shared vault it is a proposal, where the person sees the address.

### 7. What leaves Kumbu²

- **Published copies** turn an address of our own host into plain text already (`Publishing/FairCopies.cs`); a test pins that for this form.
- **Export and sync** carry it as written: an ordinary web link.
- **A copy into another vault** (`cp`) keeps it as written.

## Changes to the table of ADR 0208

No new way to change content. S8 (`mv`) grows by the rewrites of section 4: in the person's own vaults only, each a kept version in the note's history.

## Tests first

Core: the parser (forms, code, trailing punctuation, encoding, wrong ids); resolving, following one and several moves, a new note at the old path;
backlinks from another vault, by an old address, from a hidden note, from a drive; `mv`: own vault, private other vault, shared other vault, changed meanwhile, skill, read-only note, folder move.
Server: member and owner under different names; a caller without the vault sees neither link nor backlink; a key for one vault; a hidden discreet vault; the lookup of a moved note answers the same for "no such vault" and "no such note"; a published copy.
Web: rendering known, unknown and moved; the vault's name; suggestions, their order, the discreet rule and the line for shared vaults; the copy entry; "Linked from".

## Open calls, answered by Chris on 2026-12-22

1. **Links written in shared vaults aren't rewritten by a move**, so they end after 30 days. Stays so: a note that others link to by now hardly ever moves to another vault; what does move is one made in the wrong vault a moment ago.
2. **The hint in shared vaults is a line, not a question.** Stays so: whoever links to a delicate note mostly has delicate things in the note itself.
3. **Moving a note to another of one's own vaults** doesn't turn the links it leaves behind into links across vaults. Stays so, on one condition: **once the note with the link moves there too, the link works again.** Until then that held only for links by name and for notes that kept their folder; [ADR 0221](../../adr/0221-links-between-two-notes-hold-again-once-both-have-moved.md) makes it hold always. Back in the vault it was written in, a link means what it meant there and nothing it led to in between, and one that came from another vault brings no file along ([ADR 0224](../../adr/0224-a-link-from-another-vault-brings-nothing-along.md), review of 1.1.0).
