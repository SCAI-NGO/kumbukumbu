# 0101. A published copy may follow its notes

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris, with Claude
- **Spec:** [Automatic updates of a published copy](../superpowers/specs/2026-12-07-publish-auto-update-design.md)

## Context

A publication was a snapshot (publish spec §3.1, Publish 2.0 decision 4): only Update copy changed it. For a note people follow while it is being written, the owner had to remember to update after every change.

## Decision

The owner may let a publication follow its notes, per publication and at any time: the server then updates the copy 2 minutes after its notes were last written (trailing, at most 30 minutes after the first write of a burst), with whatever anyone with write access wrote, and only while the walk takes exactly the notes the copy holds. Off by default. Turning it on takes the publishing right and the password window; turning it off takes nothing.

## Why

- A snapshot stays the default: nothing the owner writes goes out unless she says so, now once for all later writes of that copy.
- A wait of minutes, not seconds: an update is a whole copy, a transaction, a log entry and a kept version; a copy mid-sentence serves nobody.
- Only the notes the copy holds: a newly linked note going out unseen would break "what was seen is what goes" (Publish 2.0 decision 2). Following the new walk without a preview lost for that reason.
- Only writes by writers who may publish: weighed and dropped. A copy would then wait on the next such write and show some writers' edits but not others', which no reader could make sense of.

## Consequences

- An edit by a member or an agent without "May publish" reaches readers of a following copy. The control says so.
- The server copies an open vault only; a lock or restart postpones an update to the next unlock.
- Automatic updates within an hour fold into one log entry and one vault event.
- This partly supersedes "snapshot, not live" for following publications only; every other publication stays a snapshot.
