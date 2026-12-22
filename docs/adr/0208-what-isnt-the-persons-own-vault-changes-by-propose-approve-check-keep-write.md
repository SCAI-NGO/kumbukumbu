# 0208. What isn't the person's own vault changes by propose, approve, check, keep, write

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** Chris (2026-12-22, the principle); the details marked in the spec were decided in the run, for his review
- **Supersedes in part:** [0171](0171-agent-writes-into-shared-vaults-and-skills-wait-for-a-persons-approval.md), point 6 (a drive its owner declares theirs alone gets no trust either), and [0201](0201-a-drive-is-a-live-view-kumbu-keeps-only-its-listing-and-a-sealed-index.md), where a drive's file leaves no version (the versions a write replaces are kept, sealed; nothing else of its text is)
- **Spec:** [Changes outside the person's own vaults](../superpowers/specs/2026-12-22-changes-outside-own-vaults-design.md)

## Context

Kumbu² changes content that isn't the person's alone: vaults shared with others now, files on a drive next (ADR 0201,
writing comes with 1.1.0, not 1.2.0 as ADR 0203 and 0204 still say). Shared vaults have grown their safeguards one at a time (ADR 0171's proposals, version tokens,
the history, the trash). Drives have none of them and no way back of their own that we can count on: a WebDAV server may
or may not keep versions. Built apart, the two would differ in ways nobody chose, and each new way to write would raise
the same questions again.

## Decision

For everything that isn't the person's own vault, every change of content goes the same way:

1. **Propose.** The change is put down as what it would do, before and after, and nothing is written.
2. **Approve.** A person, signed in to the web app, says yes to it.
3. **Check.** It is applied only to the state it was made for; whatever changed meanwhile stands.
4. **Keep.** What it replaces or removes is kept first, where it can be brought back from.
5. **Write.**

Agents take all five steps; what can't be proposed is refused. People take the last three: their own act is the approval.
**Nothing is destroyed that Kumbu² can't bring back.** Trust given to a vault's people (ADR 0171) spares an agent the
first two steps, never the kept version. Drives know no such trust: an agent's change there is always a
proposal, not only by default as ADR 0203 has it.

The rule is held in one place per kind of target (the store for vaults, one writer for drives, and
the caller's right for skills), and
the table in the spec lists every way content can change against the five steps. A way that isn't in the table doesn't
ship: a test holds the server's routes, commands and tools against it, and a reviewer their subcommands and actions.

"The person's own vault" is one nobody else has a membership or an open invitation in. Skills count as outside it in
every vault, as ADR 0171 has it: they are instructions, not only text.

## Why

- One rule can be explained, tested and audited; five safeguards that happen to add up can't.
- The kept version is the step that never falls away, because it is the one that makes the others' mistakes harmless: a
  person approves the wrong thing sooner or later, and a trusted agent can be talked round.
- Rejected: the same five steps in a person's own vault. It is theirs, the history and the trash hold there
  already, and approving one's own agent's every note would make agents useless.
- Rejected: approval for people's own changes in shared vaults. It would turn a notebook into a review queue; what
  they replace is kept anyway.
- Rejected: only the written principle, with each feature seeing to itself. That is how the ways came to differ.

## Consequences

- Drives are writable only once all five steps exist for them.
- "Kept" has bounds, and they are part of the promise: ten versions of a note or file, thirty days in the trash, and for
  a drive's kept versions thirty days, or up to ninety if the person chooses. A few deliberate acts of a person destroy for good (emptying the trash, deleting a vault);
  the spec names each, and none is an agent's to do outside its person's own vault (once the spec's G2 is closed).
- A new endpoint, shell command or tool must be entered in the table, with its test, before it can be merged.
- A WebDAV share counts as a person, whatever program holds it (ADR 0171): it takes the last three steps only.
