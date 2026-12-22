# 0216. Background jobs are read from where they run and never recorded

- **Date:** 2026-12-22
- **Status:** Proposed
- **Decided by:** Chris asked for the view (2026-12-16); the way was decided in the run, for his review
- **Spec:** [Background jobs](../superpowers/specs/2026-12-22-background-jobs-design.md)

## Context

People can't see what the server is doing for their vaults: what is still to be embedded, which PDFs are being read, why
something waits. Several parts of the server work in the background, each with a queue of its own, some in memory, some
stored, all rebuilt from the vault's content when it is unlocked.

## Decision

The list of background jobs is put together when it is asked for, from the state each part holds anyway. No job is written down
for it, no history of finished ones is kept, and file names are told only to a session that can list the vault. A job
that a person starts and whose result she waits for (a PDF turned into notes) keeps its own record, sealed, and is added to the
list.

## Why

- The queues can't be wrong about themselves; a second record of them could.
- A stored list of jobs would hold names of notes outside the vault, or need sealing and a life cycle of its own.
- Rejected: one job system that all background work moves to. It would rebuild five things that work, for a list.
- Rejected: a history of what was finished. What is still open, and why, is what a person wants to know.

## Consequences

- A new part that works in the background for a person's vault has to be added to `BackgroundJobs`, or nobody sees it.
- After a restart the list is empty until the vaults are open again, as are the queues.
- A file that failed is known only until the next unlock, which tries it again.
