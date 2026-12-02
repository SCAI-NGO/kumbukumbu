# 0069. Turned-down synthesis links are marked, not left as proposed

- **Date:** 2026-12-02
- **Status:** Accepted
- **Decided by:** Chris (maintainer)
- **Spec:** none; this record and pull request are the design
- **Supersedes in part:** [0055](0055-synthesis-ends-with-the-users-yes-to-its-links.md), where a link the user turns down stays in the report as proposed

## Context

[0055](0055-synthesis-ends-with-the-users-yes-to-its-links.md) let a link the user turns down stay in the synthesis report as proposed, so a no left no trace. In the hand test of 0.8.0 on staging (2026-12-02) an agent wrote "Proposed, turned down 2026-12-02" into the report, unasked.

## Decision

A link the user turns down is marked in the report as turned down, with the date, and stays there. The rest of 0055 stands: the run ends by offering the links, and only a yes adds one.

## Why

- A no is a decision too, and belongs in the report as its audit trail, as the history keeps every change.
- The link stays, so the user can still say yes later.
- A later run sees that the link was declined and doesn't offer it again; left as proposed, it would look open and be offered once more.

Lost: nothing worth keeping; "proposed" for a link already answered was simply untrue.

## Consequences

- A report shows each link as proposed, added or turned down, each answer with its date.
- The hand-test list for synthesis should check the mark on a turned-down link.
