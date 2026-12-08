# Grouped Write mode toolbar on phones

Write mode's bar above the phone's keyboard held every tool in one row that scrolled sideways: with spell check on,
the language chip sat past the right edge, and reaching Quote or Insert template took a swipe each time (Chris,
2026-12-08, on an Android phone). The desktop toolbar above the text (toolbars spec §3) is unchanged; so is the bar on
a desktop, which keeps Insert template and Done.

## The bar

One row that fits a 360 px phone without scrolling, 44 px targets, left to right:

| Button | What a tap does |
| --- | --- |
| Undo, Redo | Undo or redo at once (Chris: two buttons, one tap each) |
| Format | Opens the Format row |
| Blocks | Opens the Blocks row |
| Insert | Opens the Insert row |
| Dictate | Starts or stops dictation, where voice is offered (voice spec, decision 7) |
| Spell check | Opens the spell check menu |
| ✓ (Done) | Ends Write mode; an icon, named "Done", in the accent (Chris: Done as ✓, so the row fits) |

Why the row fits: seven or eight 44 px buttons with 4 px gaps are at most 380 px with the bar's padding; without voice
one fewer.

## The group rows

A group button opens its row directly above the bar, and the row stays open while the person taps its buttons, so
several formats in a row take one tap each. A second tap on the group's button, or a tap on another group, closes or
swaps it. The button of the open group is pressed (`aria-expanded`). Every button keeps the focus and the keyboard in
the text, as the bar's buttons do now. The row scrolls sideways where its buttons don't fit (Insert, on the smallest
phones).

- **Format:** Heading 1, 2 and 3 (a second tap takes the heading off; 4 to 6 stay on the desktop toolbar: a menu would close the keyboard), Bold, Italic, Strikethrough, Highlight, Inline
  code, Link (a wiki link, as on the desktop).
- **Blocks:** Bulleted list, Numbered list, Task, Quote, Callout ▾.
- **Insert:** Attachment, Code block, Add properties (a note without any), Table from the web, Emoji, Table, Formula,
  Edit Python block (in one), Insert template, Clear formatting. Chris's "editors": everything from attaching to
  clearing formatting.

The rows take the desktop toolbar's buttons, names and toggles (format.ts), so the two bars can't drift apart.

## Spell check

The bar's button is pressed while spell checking is on, and opens one menu above it: the switch "Spell check" (ticked
while on), and while on the section "Languages of this note" of the chip's menu (Detect among my languages, the
languages ticked). The chip itself has no place on the phone's bar; its text is the menu's heading, "Detected:
English, Deutsch", so the person still sees what was detected.

## UX review

Findings, each with the resolution taken (open to Chris's veto). ADR 0146 records the decision.

1. **Icon-only group buttons don't say they open something.** Each carries a small up-chevron, as Heading ▾ carries a
   down one, and `aria-haspopup`/`aria-expanded`.
2. **A format on at the caret hides inside a closed group.** The group button shows a dot in the accent while one of
   its formats is on at the caret (bold, a list, a callout), so the state stays visible with the row closed.
3. **An open row takes 52 px from the text above the keyboard.** It opens only on a tap and starts closed with every
   Write mode; which one was open isn't remembered.
4. **Done as an icon is a weaker exit.** It keeps the accent fill, the only filled button on the bar, and its name
   "Done" for screen readers and as its tooltip.
5. **Spell check moved into a menu could hide the detected languages.** The menu's heading names them (above).
6. **Templates lose their own button.** Insert template is in Insert, where inserting is; its list opens as before.

## Manual verification

On an Android phone (Gboard) and an iPhone, in Write mode with the keyboard open:

1. The bar fits without scrolling; Undo and Redo work with one tap each.
2. Format opens its row above the bar, the keyboard stays open; Bold then Italic on a selection makes it bold and
   italic; Format again closes the row.
3. With the caret in a list, Blocks shows its dot; Quote and a Callout from Blocks work.
4. Insert opens Table, Formula and Insert template; Clear formatting clears the selection's marks.
5. Spell check: the menu turns it on, the button turns pressed, misspelt words get underlined; the menu shows
   "Detected: …" and its languages, and turning it off from the menu takes the underlines away.
6. ✓ ends Write mode.
