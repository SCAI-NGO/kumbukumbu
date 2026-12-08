# 0126. A changeset is reverted in one transaction, around later changes

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris picked T2 for Run 1 with its scope ("notes changed since by someone else named and left alone"); Claude settled the details
- **Spec:** [2026-12-07-teamwork-design.md](../superpowers/specs/2026-12-07-teamwork-design.md) §2

## Context

Letting an agent loose on a vault is only safe if its session can be taken back as easily as it was made. Today each note can be restored to a version and a folder to a checkpoint, but a session that touched twenty notes, deleted two and renamed one needs twenty-three steps, and nothing says which of them someone else changed in the meantime.

## Decision

A changeset (one row of Activity, with an id) can be reverted: a preview lists every file and what happens to it, and the apply writes all of it in one `NoteBatch`, or nothing. A file goes back only while it is still in the state the changeset left; a file changed, moved or deleted since, or whose earlier state the history no longer keeps, is named and left as it is. Changed files get their content before, added ones go to the trash, deleted ones come back from the trash with their history, renamed ones move back. The revert is recorded as a restore without a changeset, so it is one row of its own and each note keeps the state it replaced. It needs a session with write access, and maintain where it would write a structural file. The batch learns to bring notes back from the trash, as it already does attachments.

## Why

- **Around later changes, not over them.** Overwriting someone's later edit to undo an agent would trade one surprise for another; naming it lets the person decide, with the note's own restore at hand.
- **One transaction.** Half a revert, some notes back and others not, is worse than none; the store's batch already gives all or nothing, and the plan's versions make the apply refuse when the preview is out of date.
- **As a restore.** A revert joining the person's open changeset would mix it with her own edits; a row of its own is what she expects to see.
- **Not a suggestion mode.** Reviewing every write of an agent before it lands is what people tried and gave up on; an undo after the fact keeps agents fast and the vault safe.

## Consequences

- The preview reads the whole vault's history, as Activity does, and is rate-limited the same way.
- A revert can itself be undone only file by file (restore) or by a checkpoint: its row has no changeset id.
- Both stores gain note restores in a batch; a test pins that a batch restoring a note whose trash entry went meanwhile writes nothing.
