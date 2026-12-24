# 0225. What the sync makes anew stays Not for AI

- **Date:** 2026-12-24
- **Status:** Accepted
- **Decided by:** Claude (security review of 1.1.0), for Chris to confirm
- **Spec:** [Not for AI on files](../superpowers/specs/2026-12-08-not-for-ai-files-design.md), §3

## Context

A new file starts unmarked (ADR 0148), as whoever makes or copies one does it on purpose. The sync makes two kinds of
file that nobody chose to make, and that hold the text of one there was: a **conflict copy**, when a file changed on two
devices, and a file **put back**, when a device changed one that was trashed or moved elsewhere meanwhile.

## Decision

Such a file has the marks Not for AI of the one whose text it holds, the owner's and every member's. The server knows

- a conflict copy by its name (`<name> (conflict <device> 2026-10-27 10-15).md`), and
- a file put back by what the client says (`again`), after its write with the version it had was answered that the file is gone.

That file may itself have been moved or trashed, and another may have its name by now: the marks of all that has or had
the name add up, here, where its moves lead and in the trash. Read-only marks stay behind.

## Why

- **A conflict copy by its name**, which only the sync gives: the plugins installed already then need no update. Rejected: the client says what it copied, exact, but only for new clients.
- **A file put back not by its path alone:** in Obsidian every new note is `Untitled.md` first, so each would have the marks of an earlier one. That the client had the file is known only to the client.
- **Only for a person's text** (a session or a paired device), not for an agent's, nor for an agent's proposal a person approved: whether the agent can still read its own file afterwards would tell it which files are marked.

## Consequences

- The name's form is shared between `conflictCopyPath` in the Eidolon core and `CopyNames.ConflictOriginal` on the server: a change of one needs the other.
- A file put back by a plugin from before this record starts unmarked, until the plugin is updated.
- A rename that doesn't reach the server as a move (made offline, or of a file that has gone there meanwhile) still arrives as a removal and a new file, which starts unmarked: left to a later version, which keeps a list of such renames.
- A file whose original has left the trash, or moved more than 30 days ago, starts unmarked.
- A file can be marked because of one that only had the same name once, within the last 30 days: too much rather than too little.
- Lifting the mark of the original later doesn't lift the new file's.
