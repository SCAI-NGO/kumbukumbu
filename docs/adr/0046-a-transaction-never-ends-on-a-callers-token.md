# 0046. End no transaction on a caller's cancellation token

- **Date:** 2026-11-29
- **Status:** Accepted
- **Decided by:** Chris, from the flaky `RekeyTransitionTests` of 2026-11-29
- **Spec:** none; the reasons are here and at `src/Kumbu.Server/Transactions.cs`

## Context

Every one of the server's 31 `WithTransactionAsync` calls passed the request's or the run's token, and one commit by hand (a re-keying batch) did too. With that token cancelled, the MongoDB driver (3.13) sends neither the commit, which it then counts as done, nor the abort, while the transaction stays open on the server with its locks until MongoDB's lifetime limit (60 s); every write to its documents waits meanwhile. `$currentOp` showed it after a re-keying cancelled in its transaction, every time; the test read that hung for 60 s once in CI was waiting for a resumed run stuck behind those locks. Outside the tests, a person closing a tab at the wrong moment could leave their user document, a vault or a key locked for a minute.

## Decision

The server ends no transaction on a caller's token. Transactions run through `RunTransactionAsync` (`src/Kumbu.Server/Transactions.cs`), which gives the caller's token to the callback only, checks it once more before the commit, and lets the driver commit or abort with `CancellationToken.None`. A commit or an abort by hand takes `CancellationToken.None`. A test (`TransactionsTests.The_server_ends_no_transaction_on_a_callers_token`) fails on any other call.

## Why

- A caller who gave up still gets an abort sent, so nothing waits a minute for locks of a transaction nobody will finish.
- The check before the commit keeps "cancelled means not committed": a run given up after its last write is aborted, as before, instead of committing late.
- One wrapper with the driver's own signature over 31 edits of the same kind: the call sites only change their name, and the rule lives in one place with its reason. A banned-API analyser would say the same at compile time, but brings a package for one rule; the test does it without.
- Waiting for an upgrade of the driver: not known to come, and the locks are taken today.

## Consequences

- A commit, once its turn comes, is sent and awaited even if the caller left; it is short, and the driver's own limits still bound it.
- New code that opens a transaction uses `RunTransactionAsync`; the test points it out otherwise.
