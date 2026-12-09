# 0139. A person watches notes and folders for others' changes

- **Date:** 2026-12-08
- **Status:** Accepted
- **Decided by:** Chris, with Claude
- **Spec:** [Watch a note or folder](../superpowers/specs/2026-12-08-watch-design.md)

## Context

Agents and other members write into a vault while its owner is elsewhere. To find what they changed she has to read the vault's activity or ask an agent to run `history --since` (gap report T3). She wants to pick a note or folder and later see how many changes she hasn't looked at yet.

## Decision

- Any note or folder inside a vault can be watched from its menu ("Watch for changes"). Watching is a switch.
- Watches are kept on the server, per person and vault, in `watches`. Each document has the vault's id in the clear, and the watches sealed under a key derived from her user key, as her favourites are. They are not written into the vault's Markdown.
- A change is a version in the note's history after she last saw it, written by anything but her own browser sessions. Her agents, her Obsidian device, WebDAV and other members all count. Quick writes of one writer are one version, as history already keeps them.
- What's on has a "Watched" section with one row per watch and its count. A folder's row unfolds to its changed notes, with "Mark all seen". The count also goes into What's on's badge, in the dock and on the vault switcher.
- Opening a note marks it seen. That clears its own watch and its place in every watched folder above it. Folder watches keep, per note, when it was last seen.
- A watch follows its note or folder when the moves on record say where it went. A deletion shows once, with "Deleted, so no longer watched", and the watch ends.
- Only sessions can read and set watches. API keys and apps cannot. A hidden discreet vault's watches are neither answered nor touched.
- There are no notifications (no mail, no push). There is no `sh watch` in 1.0.0: agents keep using `history --since last` (ADR 0129).

## Why

- Per person and on the server, not in the note: watching is personal, a member's watch is no one else's business, and it should not sync into Obsidian.
- Sealed under the user key: the database says only that she watches something in a vault, which her slots already say.
- Counted from the history the notes already carry, not from a log of its own: nothing new is written on every save, and a watch can be added late without missing anything that comes after.
- Her own browser sessions are left out because she knows what she typed. Her agents are counted because seeing what they did is the point.
- "Kept by id" in the spec's sense: notes have no lasting id beyond their path, so a watch follows the move records instead. They are kept 30 days, like the trash, and a watch that was not looked at for longer than that after a move is treated as deleted.

## Consequences

- Each look at What's on reads the watched notes. A folder watch reads only the notes written since it was last seen (their stamps say so first), and a person keeps at most 50 watches per vault.
- History that was pruned is not counted. The count is a floor, which is enough for "something changed".
- After a rotation of the user key, the watches no longer open and are gone, as favourites are.
- The watches go with the vault when it is deleted and with the account when that is deleted.
