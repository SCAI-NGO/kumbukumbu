# 0077. Seal the write counts under the vault key, one document per vault

- **Date:** 2026-12-06
- **Status:** Accepted
- **Decided by:** the maintainer
- **Spec:** [Activity chart](../superpowers/specs/2026-12-04-activity-chart-design.md)

## Context

This supersedes ADR 0075, which kept the activity chart's counts in the clear: per vault and UTC day a document with, per hour, the agents',
the owner's and each member's count, for 90 days. Everything else the database shows in the clear about a vault's writing
is a snapshot (sizes, revisions, move and deletion times); no note records when it was written outside its seal. The
counts were the one place where a single dump or backup held a timeline: hour by hour for three months, per vault, a
discreet one included, telling when its person writes, sleeps and works, how the work splits between her and agents, and
how many members are active. An audit before 1.0.0 found this to be a metadata side channel.

## Decision

The counts move into `write_counts`: one document per vault, `{ _id: vault id, rev, blob }`, the blob sealed with
AES-256-GCM under `HKDF(vault key, "kumbu/v1/write-activity", vault id)`, bound to the vault id and the revision. Inside,
the hours (UTC) with their counts as before. The plaintext is padded to steps of 4 KiB. A count reads, adds and writes
the document after the write commits, still under the vault's gate; hours older than the kept days are dropped then. A
re-keying's finish seals the document again under the new key, in its transaction. 0.9.0's `write_activity` is dropped,
and the chart starts again.

## Why

Writes already hold the vault key and run under the vault's gate: the read-modify-write that ADR 0075 wanted to avoid is
one small read and one small write in a moment nothing else may change the vault, not a new lock. Under the gate a count
never races another, and a re-keying, which holds the gate, never meets one sealed under the old key. One document per
vault rather than per day shows no days with or without writes; padding hides how busy the vault was below the step.
Keeping the count after the commit, not in the transaction, keeps counting best effort: a lost count never fails a write.

Options weighed: counting per day without the persons' split, in the clear (loses the viewer's local days and "you" and
"others", and still leaks the days); a sealed document per counted write (no read-modify-write, but their number and
creation times are the timeline again); keeping 0075 and documenting it (the leak stays).

## Consequences

The database shows that a vault has counts, their revision (how many counted writes since the vault's counts began, as a
note's revision does), and their size in 4 KiB steps. A live observer of the database still sees writes as they happen,
as with every collection. Each counted write costs one more read and write under the gate. The counts no longer outlive
the vault key: counts that don't open (put back from an older revision, say) start afresh. A member's tag inside the seal
stays the hash of her writer id, so her counts survive re-keying.
