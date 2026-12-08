# Links and navigation: hover preview, home note, dates in plain words

- **Date:** 2026-12-07
- **Items:** W4, U5, U8 of the 1.0.0 gap report (Run 1, workstream WS7)
- **Decisions:** [ADR 0120](../../adr/0120-a-vaults-home-note-is-kept-as-obsidians-homepage-plugin-keeps-it.md), [ADR 0121](../../adr/0121-dates-in-plain-words-are-a-fixed-set-written-as-day-note-links.md)

## W4 Hover preview of a link

A link to another note in Read mode shows a small card with the note's title, tags, first paragraph and when it changed.

- **Mouse:** after the pointer rests on the link for half a second (`REST_MS`), at once with Ctrl or ⌘ held. A pointer that only passes over asks nothing of the server. The card goes when the pointer leaves, and on Escape.
- **Phone:** a long press of half a second shows the card and does not follow the link; the phone's own link menu is held back. The next touch anywhere takes the card away. A tap follows the link as before.
- **What it shows:** the graph's node detail (`GET /api/graph/node`), which the graph's own hover card reads: no new endpoint, and the server's rights apply as there.
- **Where:** wiki links and Markdown links to a note, in the note view and in embedded notes. Not in a checkpoint's view, whose links lead to the note as it was while the card would show it as it is.
- The card takes no pointer (it would end the hover that shows it), sits below the link or above it where there is no room, inside the window, and is announced as the link's description (`aria-describedby`, `role="tooltip"`). It is never printed.

Reason for half a second: long enough that reading past links shows nothing, short enough to feel like an answer; the graph's card waits as long. Ctrl/⌘ is Obsidian's key for the same preview.

## U5 A vault's home note

*Set as home note* is a switch in a note's menu, **Home note of the vault**, ticked on the vault's home note. Choosing it again clears it.

- **One for the vault, set by its maintainers** (approved default): the home note is part of the vault's structure, the same for every member. Those below *maintain* see the item dimmed, with the reason as its tooltip ("disabled over hidden").
- **Kept as Obsidian's Homepage plugin keeps it** (ADR 0120): `.obsidian/plugins/homepage/data.json`, its `Main Homepage` of the kind `File`, `value` the note's path in the vault (`Dashboards/Home.md`). A vault that has a home page in Obsidian has it here, and the other way round. Every other setting of the plugin is kept as it is; clearing writes the plugin's `Nothing`.
- **Server:** the file is a structural file (`StructuralFiles.HomeNote`): only those who may maintain the vault write, move or remove it, by any route (app, `sh`, WebDAV). It is the second hidden file Kumbu² creates after `types.json`, and must be a JSON object of at most 64 KB.
- **When it opens:**
  - choosing another vault in the switcher or on the Vaults page opens it at its home note (the vault already open stays where it is);
  - at the start, with no note in the address and no last note kept, the active vault's home note opens. A kept last note wins: picking up where one left off comes first.
- A home note that is gone (renamed, deleted) opens nothing; the vault opens as before. The value is read as a link is, so `Home` and `Dashboards/Home.md` both find their note.
- Offline the home note isn't read: the copy on the device keeps notes, not Obsidian's settings.

## U8 Dates in plain words

Link completion understands a fixed set of date words (approved default) and writes the day note's link `[[2026-12-08]]`.

- **Words:** `@today`, `@tomorrow`, `@yesterday`, a weekday (`@friday`: its next occurrence, a week ahead on the day itself) and `@+3d` (up to 999 days ahead), in the interface's language and in English, in all eight languages. No free phrases (ADR 0121).
- **Where:** `@` at the start of a word (not an address's `@`), or inside a wiki link, `[[@fri`. Never in code. Matching ignores case, accents and apostrophes (`manana`, `aujourdhui`), by prefix.
- **The list:** "Dates to link", each row the date in full in the interface's language ("Tomorrow, Tuesday, December 8, 2026") with the link it writes; a date once, the relative word first, then weekdays nearest first. Enter or Tab writes the link, as for notes.
- **Day notes** are named `YYYY-MM-DD`, as Obsidian's daily notes are by default, and found by name wherever they sit (`Calendar/` with WS8's Today). The link is written whether the note exists or not; following it creates it.

## Manual verification

1. Read mode: rest the mouse on a link for half a second, the card shows the note's first paragraph; move along a line of links quickly, nothing shows; hold ⌘/Ctrl and hover, it shows at once; Escape takes it away.
2. Phone: long-press a link, the card shows and the note doesn't open; tap elsewhere, it goes; tap the link, the note opens.
3. As owner: a note's ⋯ › Home note of the vault; switch to another vault and back, the home note opens; reload with nothing kept (clear the last note by opening the vault overview), the home note opens.
4. As a member with *write*: the item is dimmed with the reason; `sh write /Vault/.obsidian/plugins/homepage/data.json` is refused.
5. In Obsidian with the Homepage plugin on the same vault: the home page set in Kumbu² opens on start, and one set in Obsidian opens in Kumbu².
6. Write mode, interface in German: type `@mor`, pick "Morgen…", `[[2026-12-08]]` is written; `@freitag`, `@+3d`, `[[@heute` work too; `anna@example.com` offers nothing.
