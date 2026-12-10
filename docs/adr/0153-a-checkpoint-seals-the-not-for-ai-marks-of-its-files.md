# 0153. A checkpoint seals the Not for AI marks of its files

- **Date:** 2026-12-10
- **Status:** Accepted
- **Decided by:** Claude, for Chris's review (security audit finding S10-02)
- **Spec:** [Not for AI on files](../superpowers/specs/2026-12-08-not-for-ai-files-design.md)

## Context

ADR 0148 hides a file marked Not for AI from agents, checkpoints included. The marks live in the file's own payload and
travel with it, so a checkpoint could only ask the file at its path now. A file moved, removed or unmarked since the
checkpoint left its content then open to an agent there, and a checkpoint's attachments weren't filtered at all.

## Decision

When a checkpoint is made, each of its notes and attachments carries the Not for AI marks it has then (`nfai`,
`nfaiBy`, sealed beside its path in the checkpoint's payload). For an agent the checkpoint leaves a file out when those
marks hide it from her, or when the marks of the file at that path now do. Leaving it out covers listing, reading,
downloading, `diff` and restore; an agent's restore also leaves alone what is at a withheld path now, rather than
trashing it as made since.

## Why

The content a checkpoint holds is the content as it was then: the marks of then are the ones that fit it, wherever the
file went since. Sealing them costs a few bytes per marked file and no lookup at read time. Following the vault's moves
and trash from the checkpoint's path to wherever the file is now was weighed and lost: the trash is emptied after 30
days and a move chain can be cut, so it would fail open exactly where it matters, and it is more code. The mark at the
path now still counts, so marking a file after a checkpoint hides it there too, as long as it hasn't moved.

## Consequences

- Checkpoints made before this carry no marks: for them only the file at the path now decides, so a file marked, then
  moved or removed, before the upgrade can still be read from such a checkpoint by an agent. Removing those checkpoints,
  or making new ones, closes it; nothing migrates them, since their marks then are not known.
- A file marked after a checkpoint and then moved is visible to agents in that checkpoint: its marks then said nothing.
- Clearing a mark doesn't reopen what a checkpoint holds from before; that copy stays hidden from agents until the
  checkpoint is removed.
