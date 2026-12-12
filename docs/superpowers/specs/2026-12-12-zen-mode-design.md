# Zen mode

A way to read a note with nothing else on the screen: the note's title and text, full screen, and a few controls.
Designed with the maintainer in a clickable canvas on 2026-12-12; the decisions below were taken there.

## Decisions

1. **Where it starts: Zen mode in the note bar, in Read mode only.** Beside Read aloud, an icon (⤢). Zen mode is for
   reading; Write mode has its own Focus mode (the editor toolbar), and a double click in zen mode doesn't start writing.
   Write mode entered any other way (Ctrl/⌘+E) ends zen mode. *Why:* one way in, where the note's own actions are, and no
   writing surprise while reading.
2. **What it shows: the title and the rendered text, nothing about the note.** Left out: the tree, the top bar, the
   side panel, the note bar, the properties, the flag, entry and board lines, the publication bar, the agent banner,
   the bars about a change elsewhere, the word count, the backlinks and the comment button. The text is a column of
   42 rem in the middle, an eighth larger than the reader's text chosen. *Why:* "frontmatter etc. left out" was the
   point of the ask; the reading column keeps lines at a readable length on a wide screen.
3. **Its controls: Back, Forward | Outline, Read aloud | Leave.** Read aloud only where voice is offered, turning into
   Stop reading while it reads, as in the note bar. The outline opens as the outline sheet, also on wide windows,
   where it is otherwise the side panel's. *Why:* the maintainer's list; these are what reading needs.
4. **Where the controls sit: top right on a laptop, at the bottom on a phone.** On a phone the text stops above the bar.
   *Why:* in reach of the thumb on a phone, out of the text's way on a laptop.
5. **The bar fades** to almost nothing after three seconds without a move, a tap, a key or the wheel, and comes back on
   any of them, on hover and while the focus is in it. *Why:* chosen by the maintainer: a bar always in sight is a
   distraction in a mode made to have none.
6. **Full screen, by the browser.** The press that starts zen mode asks for full screen (only a press may), as the
   presentation does; ending full screen (Escape is then the browser's) ends zen mode, and ending zen mode ends full
   screen. Where a browser offers no full screen for a page (an iPhone), zen mode covers the app's window, and Escape
   ends it. *Why:* the same behaviour as the presentation, and nothing lost where full screen isn't there.
7. **Links stay in zen mode; Back and Forward are the browser's history.** A link followed opens its note in zen mode;
   Back and Forward go through the history as the browser's buttons do, Back dimmed at its start, Forward dimmed at its
   end where the browser says so (the Navigation API). *Why:* reading on through links is what Back and Forward are for.
8. **Mounted articles (Wikipedia vaults) read the same way.** Their source bar is one of the bars left out; their
   attribution, which the licence (CC BY-SA) asks for, stays on screen in zen mode as one quiet line at the article's
   end, added with the mounts.
9. **Escape order:** a dialog over it (the outline) closes first; while the note is read aloud, Escape stops reading;
   otherwise it ends zen mode. Tab stays inside zen mode.
