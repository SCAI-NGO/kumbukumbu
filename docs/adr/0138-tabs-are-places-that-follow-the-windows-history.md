# 0138. Tabs are places of the editor area that follow the window's history

- **Date:** 2026-12-08
- **Status:** Accepted
- **Decided by:** Chris (Run 2 defaults; one history for the window, 2026-12-08)
- **Spec:** [Tabs for open notes](../superpowers/specs/2026-12-08-tabs-design.md)

## Context

On a laptop Kumbu² showed one note, or two in the split view; every other note was a search or a tree away. Tabs were the gap report's U7. A web page has one history, and the browser keeps Ctrl+Tab, Ctrl+W and Ctrl+T for itself.

## Decision

From the `lg` width on, the editor area has tabs. A tab is a place, as the address names it: a note, the split view, a vault's calendar or board, the vault list. Only the active tab is mounted; the others are remembered with their mode, focused pane and scroll. Ctrl/⌘+click and middle-click open a note in a new tab in front; opening a note already open in a tab switches to it. The row shows from two tabs on. Alt+PageDown and Alt+PageUp switch tabs. The tabs follow the window's single history: each entry is tied to its tab by the router's entry key, a switch is a step, and Back to another tab's step brings that tab forward. Tabs are kept per device and user in local storage, never a discreet vault's.

## Why

- **One history, the tabs following it (Chris).** A history per tab would need entries faked and skipped behind the browser's back, which breaks Forward and can carry Back out of the app.
- **A place, not a note.** The split view and the vault's views stay what they are inside a tab, so nothing else had to change.
- **Remembered, not mounted.** A tab costs a small record; a mounted editor per tab would cost memory and keep saves in the background.
- **Considered and left:** tabs per pane as in Obsidian (two rows of tabs for a split that already says what it shows); Alt+1…9 (Chrome on Linux switches its own tabs with them); a row always shown (chrome for people who never open a second tab).

## Consequences

- The editor store tells the tabs of moves and deletions; a tab switch goes through the editor store first, as `useOpenNote` does, so Write mode's guard saves before leaving.
- Note openers that are buttons carry `data-opens-note` so a middle-click reaches them.
- The phone has no tabs; its back stack stays.
