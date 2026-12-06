# Read view actions: copy and edit where you read

Date: 2026-12-04. Release: 0.9.0. Size: S.

## What

Read mode gets quiet buttons on what people most often want to take out of a note or change in it:

| Where | Buttons | Shown |
|---|---|---|
| A heading | **Copy section**, **Copy link to section** | at the right of the heading's row, on hover over the row or on focus |
| A table | **Copy table** (as Markdown, as CSV), **Edit table** | over the table's top right corner, on hover or on focus |
| A formula | **Copy LaTeX**, **Edit formula** | a menu at the click on the formula |

Write mode gets one button: **Edit table**, **Edit formula** or **Edit Python block**, on the line above the block the caret rests in, always visible.

No buttons for paragraphs: the margin would turn into a field of icons. A double click already opens Write mode at that place.

## Decisions

1. **A section takes its subsections along.** Copy section copies from the heading to the next heading of the same or a higher level, so `### Die Welt` brings `#### Sterne` and `#### Planeten` with it, and `#### Sterne` only its own text. *Reason:* a section is what its heading heads (Chris, 2026-12-04); it is also what `![[Note#Heading]]` embeds.
2. **The copy leaves out the comments the view hides.** *Reason:* the button copies what the reader sees; a `%%comment%%` pasted into a chat would be a leak.
3. **Copy link is `[[Note#Heading]]`; where the note has another heading of that text, the headings above go in front (`[[Note#Die Welt#Sterne]]`).** The note part is the file menu's Copy link (the shortest unique form). *Reason:* Obsidian takes the first heading of a name; a path it also reads names the one meant. The note's first H1 is its title: its Copy link is the note's own, `[[Note]]`. *Reason (maintainer, 2026-12-06):* a link to the title is a link to the note; `[[Test#Test]]` says the same twice.
4. **Feedback at the icon, no toast.** The copy icon turns into a check for 1.5 s (a cross where the clipboard refused); a screen reader hears "Copied". *Reason:* copying is done many times in a row, and a toast each time is noise (Chris).
5. **Hidden, not removed, and no layout shift.** The buttons are always in the page at opacity 0, positioned absolutely in room the heading keeps at its right whether they show or not. *Reason:* text that moves by a pixel on hover feels cheap (Chris).
6. **Keyboard and touch.** The buttons are in the Tab order, show on focus, and carry the heading's name ("Copy section ‘Sterne’"). The heading's accessible name stays its own text (`aria-labelledby`). On a touch screen they are always there, dimmed.
7. **Table CSV is the table as Read mode shows it:** formula columns as computed, with the delimiter To CSV last used in this browser, cells a spreadsheet would run guarded as in To CSV. Markdown is the table as the note writes it.
8. **A formula opens its menu on a click, not on hover.** *Reason:* inline formulas are small; a hover button over them is fiddly. The menu closes on Copy LaTeX, so the formula itself is outlined for 1.5 s instead of a check.
9. **Edit is an entry point, not a dependency:** Read mode asks for Write mode "with the block editor open at offset X" (`writeHere({ offset, block: true })`), and the editor decides what that means; after Done or Cancel the note is back in Read mode. *Reason:* the editor moves to CodeMirror 6 for 1.0.0; nothing in Read mode knows the current editor (Chris).
10. **In Write mode the Edit button is always visible, never dimmed**, for the block the caret rests in. *Reason:* Alt+Enter alone is hard to find (Chris).
11. **Only in the note shown.** Embedded notes, History, checkpoints, the console and presentations show no buttons; Edit only where the note may be written and not in the live preview beside the editor.

## Later

- The palette's note level could offer "Copy section…" with the headings one level down, so it works without a mouse (not for 0.9.0).
