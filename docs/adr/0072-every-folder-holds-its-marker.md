# 0072. Every folder holds its marker

- **Date:** 2026-12-04
- **Status:** Accepted
- **Decided by:** Chris, with Claude
- **Spec:** [UX package: menus, dialogs, History hub](../superpowers/specs/2026-12-04-ux-package-design.md), §2

## Context

Folders were derived from the paths of notes and files. The empty `.vaultkeep` marker kept a folder made with "New folder…" while it was empty, but a folder with notes in it had none: when its last file left, by the trash or a move, the folder vanished without a word. The folder menu of 0.9.0 trashes and restores folders as such, which needs a folder to exist on its own.

## Decision

Every folder below a vault's root holds its marker. The store writes it in the transaction of every write that puts a note or a file into a folder without one (a create, a move, a copy, an upload, a restore, sync and WebDAV alike, since they all write through it), as the write's own, with its writer and changeset. A vault written before gets the markers it lacks the first time it is opened after the upgrade, written by the server; the pass writes only what is missing, so it is idempotent, and it runs again on the next request if the vault took no write then.

## Why

- One invariant, simple to keep and to test: a folder exists because its marker does. Deleting the last file leaves the folder in place.
- The marker already existed: WebDAV, the tree, the console and the Obsidian plugin know it and hide it, and the plugin is frozen. Nothing new to teach them.
- Lost: a new `.folder.md` (folder properties in frontmatter, which nothing needs today, and a file every client would have to learn); a marker written only when a folder would otherwise vanish (two rules where one does, and a folder trashed without a marker would be found only by its files); a migration at start-up (the server can't open a vault without its owner's credential, so the pass waits for the first unlock).

## Consequences

- Moving, trashing and restoring a folder carry its marker along; the places that count or list files for people keep leaving markers out.
- A vault's change record, export and sync clients see a marker per folder.
- Every store write looks for unmarked folders among what it places, a set lookup per folder; the first open after the upgrade writes one batch per vault.
