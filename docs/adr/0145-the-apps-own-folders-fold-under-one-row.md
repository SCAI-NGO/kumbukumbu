# 0145. The app's own folders fold under one row at the top of the tree

- **Date:** 2026-12-08
- **Status:** Accepted
- **Decided by:** the maintainer asked for a fold row with a count, not a toggle; Claude wrote it, for his review

## Context

The folders the app itself uses (Calendar, Board where it holds the board, Templates) stand first of a vault's folders
in every order, in the accent's colour. They are always found, but they also always take the top of the tree, above the
folders a person works in every day, and the tree has no way to put them aside.

## Decision

They fold under one row at the top of the tree, "Special folders (n)", where n is how many of them the vault has; a
vault with none shows no row. Open, the row shows them one step in beneath it, in their fixed order, above the person's
own folders. They start folded, as every folder does.

The fold is kept on this device, per vault, as other view choices are (`useDeviceState`); a discreet vault keeps it for
the page only. A note opened in one of them, Show current note on one, or a folder marked in one unfolds the row for
now, as it opens the folders on its way, without changing what the device keeps: only a click on the row does that.
While Find by name is at work, what it finds in them shows as it is, without the row.

## Why

- A fold row, not a setting: the folders stay one click away and the count says what is folded, so nothing seems lost;
  a switch in Settings would hide them where nobody looks for them.
- Kept per device: whether they are in the way depends on the screen, a phone's tree being short, a laptop's long.
- Unfolded for an open note without remembering it: opening today's note from the Calendar should show its row in the
  tree, but not undo the person's choice for every later visit.

## Consequences

- A folder the app starts using later (a prompts folder) joins the row by joining the list of special folders, and its
  count follows.
- The views above the tree (Calendar, Board) stay where they are: they open the views, the row only the folders.
