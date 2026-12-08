# 0143. A click beside a dialog closes it, unless something typed would be lost

- **Date:** 2026-12-08
- **Status:** Accepted
- **Decided by:** Chris, with Claude
- **Spec:** none; this record is the design

## Context

Every modal of the web app (about eighty: sheets, confirmations, forms, windows, pickers) goes through one hook, `useDialog`, for its focus trap and Escape. A click beside a dialog was each dialog's own business: a handful closed (the sheet, the palette, the graph, the emoji picker, light windows), most only closed with Escape or ✕, and robust windows (settings, the console, block editors) deliberately not at all. In daily use that is the one thing that grates: "I just click anywhere" works in some places and not in others (Chris, 2026-12-08).

## Decision

`useDialog` closes the topmost dialog on a click beside it, wherever it lands, for every dialog and every window kind. It counts a press that starts and ends outside the dialog; a click on a menu, a list, a tooltip or a toast floating over it, or on MathLive's keyboard, is not beside it. The click does what Escape does, except where the dialog names another action (`onOutside`): a sheet's step goes back on Escape, but the whole sheet closes on a click beside it, as before; the palette clears its query on Escape, but closes on a click.

Once something was typed into the dialog itself (a search or filter field aside) and not sent off since, a click beside it keeps it open and gives it a short shake (an outline without motion); Escape and ✕ still close it. A dialog that already asks before it throws a change away (a block editor, the query editor: `asks`) is not nudged: the click goes to its Cancel, which asks.

## Why

- One rule in one place: every dialog, present and future, behaves the same, and seven hand-made backdrop handlers go.
- Escape's action is already each dialog's safe way out (Keep, Stay, nothing while a move is pending), so a click beside it inherits that safety without a review of eighty dialogs.
- Keeping a typed draft open beats asking: a question needs a second dialog, its words in eleven languages and a second click to dismiss, for what is almost always a stray click. Keeping it costs nothing, and the deliberate ways out stay one press away. Lost against it: storing drafts per dialog (much more code for a rare case).
- A search field's text is not work: the palette, the folder picker and the emoji search close on a click as people expect.
- Typed text counts for the dialog it was typed in, not one opened over it, and a sent form counts as saved: otherwise a settings window would stop closing for good after one key change.

## Consequences

- The robust windows (settings, the console, the table and block editors) now close on a click on the dimmed notes too; a block editor with a change asks first, as its Cancel does.
- The inline formula popover no longer drops a typed formula on a stray click; it shakes, and Escape still cancels it.
- A new dialog gets the behaviour for free; one whose click beside it should differ from Escape passes `onOutside`, one that asks for itself passes `asks`. A new floating layer over dialogs (a portalled list) needs one of the roles the hook ignores.
