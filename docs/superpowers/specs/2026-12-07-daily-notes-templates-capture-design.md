# Daily notes, templates and capture (Run 1, WS8: U2, U1, U4)

- **Date:** 2026-12-07
- **Items:** U2 New note from a template, U1 Today's note, U4 Share to Kumbu² from the phone (gap report, "Kumbu² 1.0.0 gap report")
- **Defaults:** approved by Chris before the run (run 1 workstreams, WS8)
- **Records:** [ADR 0122](../../adr/0122-a-folders-default-template-is-its-template-note.md), [ADR 0123](../../adr/0123-day-and-week-notes-start-from-the-vaults-templates.md), [ADR 0124](../../adr/0124-shared-items-land-in-a-vaults-inbox.md)

## U2 New note from a template

**New note from template…** sits right after **New note here** in every folder's ⋯ menu and the vault's own menu (not in the board's folder, where a new note is a card), and in the command palette's Create group (in the dock's folder: the open note's, else the vault's top). It opens a dialog, "New note from template", "In Work / Meetings", with the vault's templates as Insert template lists them (Templates/ and below, filtered as typed, ↑/↓ and Enter). The one chosen makes the first free `Untitled` note in the folder and opens it in Write mode. Without templates the dialog says how to make one and offers **New template**.

The new note's text:

- the template's properties and body filled in as Insert template fills them (`{{date}}`, `{{time}}`, formats, the interface's language, the person's zone);
- `{{title}}` empty: the note is named by the heading typed first (nameFromHeading.ts), as every new note is;
- an empty `# ` above the body where the body doesn't start with a level-1 heading of its own, so the caret has its place;
- the caret after the empty `# ` (also below properties), where the title is typed.

**A folder's default template** is a note named `_template.md` in that folder (any case). Every new note made there, by New note here, the dock, the palette or the tree's toolbar, starts from it, without asking. Only the folder's own: a `_template.md` above it doesn't count. It is never offered among the templates to choose, also when it sits in Templates/.

Offline, a new note starts as a heading alone, as before: the template may not be on this device. New note from template… needs a connection.

*Reasons:* the convention is a note, kept in the vault, so it travels with the vault to Obsidian, members and agents, and needs no setting screen (ADR 0122). The gap report also named "a `Templates/` note of the folder's name"; it was left out because one rule is easier to explain, and a folder named like a template (`Daily`) would pick it up by accident.

## U1 Today's note and this week's note

The calendar's **+ Today** and **+ This week** existed (spec §7.5); the palette's Create group now has **Today's note** and **This week's note** too, for the dock's vault. No keyboard shortcut: Ctrl+Shift+T and Ctrl+Shift+D are taken, and the run's rule forbids Ctrl+Alt letters.

A day or week note that exists anywhere in the vault opens as before. A new one is made in `Calendar/` as before, and starts from the vault's `Templates/Daily.md` (day) or `Templates/Weekly.md` (week) where there is one, filled in with `{{title}}` as the note's name (`2026-12-08`, `2026-W50`). Without the template it starts with its date as a heading, as before.

The web app fills the template and sends the text with the request (`POST /api/vaults/{vault}/calendar/today` and `this-week` take an optional `{ "content": "…" }`, at most 1 MiB); the server writes it only when it makes the note, and leaves a note it finds as it is. `sh calendar today` keeps the heading: the server fills no templates.

*Reasons:* convention over a setting (ADR 0123). The folder stays `Calendar/`, which is where the calendar already looks first and makes entries; a person with a journal elsewhere has her notes found there by name anyway. Filling in the browser reuses the one template filler, with the names of days and months in the interface's language.

## U4 Share to Kumbu²

The web app's manifest gains a **share target**: on Android, and in Chrome or Edge on a computer with Kumbu² installed as an app, Share → Kumbu² takes text, a link or files. iPhone and iPad Safari offer no share targets for web apps; the README says so.

1. The system posts the share (multipart) to `/capture`. The service worker takes that POST, keeps the fields and files in a cache of its own (`kumbu-capture`, never the shell's), and answers with a redirect to the `/capture` page. Nothing goes to the server yet, and nothing is read before the person is signed in. *Changed by ADR 0159:* the worker takes the POST only with an empty referrer (the system's share sheet) or one of its own origin; a form another site posts goes on to the server, which answers it with the app's page and keeps nothing. At most 20 shares and 100 MB of files wait; a share past either is dropped whole and the page, opened as `/capture?full`, says so ("That share wasn't kept: …").
2. `/capture` (signed in, a window over the notes) lists what waits: title, text, link, and each file's name and size. **Shared items go to** (the vaults she may write, discreet ones only while revealed) with **Save to Work**; the choice is kept on this device. *Changed by ADR 0159:* it saves only when she presses Save, every time; the vault chosen before is preselected, no longer saved to at once.
3. Saving: each file goes into the vault's `Inbox/` under its own name, " 2" while taken; then one list item goes at the end of the vault's `Inbox.md` (made with a heading `# Inbox` where there is none), written against the version read and tried again when it changed meanwhile:
   - `- 2026-12-08 09:14 [Title](https://…)` for a link with a title (a link alone in the text, as Android's Chrome sends it, counts as the link);
   - text on the same line, further lines indented below;
   - pictures embedded (`![[Inbox/IMG_1.jpg]]`), other files linked (`[[Inbox/report.pdf]]`).
4. A saved share leaves the cache. "Saved to Work › Inbox.md" with **Open**, and the vault choice for next time. A failure keeps what is unsaved, with **Try again**; **Discard** drops it.

*Reasons:* the share can arrive before sign-in, so the worker keeps it on the device and the app writes it with the session's rights like any upload (ADR 0124). One Inbox note per vault, not today's note: a capture lands in one known place and is triaged from there; text into today's note would mix it with the diary. Save on a tap, every time (ADR 0159): the worker can't tell the system's share sheet from a form any site posts to `/capture`, and the later writes are the app's own, so saving at once let any site write into the remembered vault as her; one tap on a page that already lists the share is the cheapest proof that she meant it. The referrer check and the caps are defence in depth: a page can send no referrer.

## Manual verification

1. Insert template's list doesn't show `Templates/_template.md`.
2. A folder with `_template.md`: New note here gives a note filled from it, caret in the empty heading; typing the title renames the note.
3. A folder's ⋯ › New note from template…: the dialog lists the templates; Enter on a filtered one makes `Untitled.md` from it in that folder, in Write mode.
4. The board's folder offers no New note from template….
5. `Templates/Daily.md` with `# {{title}}` and `{{date:dddd}}`: + Today in the calendar, and Today's note in the palette, make `Calendar/<today>.md` from it; again opens the same note unchanged. Same for Weekly and This week.
6. Android, Kumbu² installed: share a web page from Chrome → Kumbu² → choose a vault, Save → `Inbox.md` has the linked title with the time. Share again: the page lists it with the vault preselected and saves only on Save.
7. Share two photos from the gallery: both in `Inbox/`, embedded in one item of `Inbox.md`.
8. Share while signed out: sign in, the share is still waiting and saves.
9. Desktop Chrome (installed app): Share from another installed app or the OS share sheet works the same.
