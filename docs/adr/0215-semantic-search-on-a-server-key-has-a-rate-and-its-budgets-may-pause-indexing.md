# 0215. Semantic search on a server key has a rate, and its budgets may pause indexing

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** Chris, with Claude
- **Spec:** [Semantic search on a server key: a rate limit, and budgets that may pause indexing](../superpowers/specs/2026-12-22-embedding-limits-design.md)

## Context

[0198](0198-budgets-are-per-capability-in-its-own-unit-for-the-servers-keys-only.md) made the embeddings budgets warning
thresholds: nothing slows or stops what indexing spends on the operator's key. A runaway loop, an agent rewriting notes
all night, shows up on the bill, and an operator with a fixed budget has no stop.

## Decision

The admin may set two things, both off by default: **tokens per account and minute** for indexing, and whether a used-up
monthly budget **only warns (default) or pauses indexing**. Only indexing is ever held back, never a search, and only on
the page's server keys. What waits is ranked by its words, and the person is told why. No other model steps in.

## Why

The rate turns a loop into a trickle long before a monthly budget would notice. Whether a budget stops is the operator's
call: some would rather pay than search badly. Refusing searches would switch off everything already indexed, 0198's
reason against a hard stop, to save a few tokens. Falling back to the internal model was rejected: vectors of two models
don't compare, so it would embed each vault anew, overwrite the vectors already paid for, and pay for them again next month.

## Consequences

An instance that sets neither behaves as before. A budget may be exceeded by the notes under way, the rate by one note,
which is then paid off. The rate lives in memory; the stored monthly budget is the hard bound. In a held vault, pages of
a PDF not yet embedded and files of a drive aren't found by the combined search. Whoever may write to a shared vault
spends its owner's rate and budget, which is now felt in the owner's other vaults.
