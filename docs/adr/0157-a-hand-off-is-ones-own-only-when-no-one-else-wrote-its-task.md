# 0157. A hand-off is one's own only when no one else wrote its task

- **Date:** 2026-12-10
- **Status:** Accepted
- **Decided by:** Claude, fixing finding S10-05 of the 2026-12-10 security audit; confirmed by Chris (2026-12-10)
- **Spec:** [2026-12-07-agent-handoff-design.md](../superpowers/specs/2026-12-07-agent-handoff-design.md)

## Context

ADR 0100 lists the caller's own hand-offs apart from those of others in a shared vault, and its agent acts on her own without asking. Who asked was the newest writer of the `handoff` line. A line goes to whoever last changed it, so when the owner moves a note that a member's task links to, or her `replace` touches it, the rewritten line became hers and the member's task passed for her own.

## Decision

A hand-off counts as the caller's own user's only when every writer of its task's lines is her own and no other user set or changed the task in a version the note's history still keeps. Who asked, as shown, stays the newest writer of the line. This supersedes ADR 0100 in that part.

## Why

- **As skills do:** a skill counts every writer, not only the newest (decided 2026-11-19), for the same reason: text another user wrote must not pass for the caller's after a rewrite around or in it.
- **The history, not just the record:** a rewrite of the line removes the member's write from the record of who wrote what; the kept versions still show who set the task.
- Lost: ignoring move and `replace` writes when looking for the asker (the record doesn't say which tool wrote a line, and restores would still slip through); counting every writer of the whole note (an owner's own task in a note a member once edited would never be hers).

## Consequences

- A safe failure: an owner's task in a note a member set a task in lately is listed under "From others", and her agent asks before doing it.
- A version that has aged out of the history (ten kept) is no longer asked: after ten later versions of the note, a rewritten member's task can count as the owner's again.
