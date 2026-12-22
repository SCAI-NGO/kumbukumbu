# 0222. Several proposals are decided together once each was shown

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** Chris (tick several proposals and decide them at once), Claude (every one shown first; deletions stay single)
- **Spec:** [Writing to drives](../superpowers/specs/2026-12-22-writing-to-drives-design.md) §5

## Context

An agent's write to a drive is one proposal per file (ADR 0212), so ten changed files are ten approvals. The design of
agent proposals ruled out approving across proposals, as that "gets clicked by reflex"; ADR 0171 lets a person approve only
after she saw before, after and the links out.

## Decision

The list of agent changes has a checkbox per proposal. The ticked ones open on one page, each shown as on its own page.
There she rejects or approves all that are still ticked, approving after one more question. The app then sends one
ordinary request per proposal, one after the other, with the revision and the versions that page showed. One that is
refused stops no other, stays waiting where nothing was written, and says why. One that changes while the page is open
loses its tick until she ticks it again, and nothing is decided while one of them is still loading. A deletion can be rejected together with
others, but is approved only on its own page.

## Why

- Approving from the list itself lost: it would approve texts and links nobody was shown.
- An endpoint for several lost: each proposal is checked on its own anyway, and one request per proposal leaves the checks,
  and what an agent's credential can't reach, as they are.
- Deletions were to be approved one by one (Chris, ADR 0212), and ticking several was asked for about changes.

## Consequences

- "No approving across proposals" in the design of agent proposals no longer holds; seeing each change first does.
- There is no "select all". It can come if ticking turns out to be the tedious part.
