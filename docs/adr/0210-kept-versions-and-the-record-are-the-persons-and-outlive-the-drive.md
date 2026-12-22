# 0210. Kept versions and the record are the person's and outlive the drive

- **Date:** 2026-12-22
- **Status:** Proposed
- **Decided by:** Chris (30 to 90 days, sealed for the person, outliving the drive), Claude (the key)
- **Spec:** [Writing to drives](../superpowers/specs/2026-12-22-writing-to-drives-design.md) §7, §8

## Context

What a write replaced must stay recoverable after the drive is removed, and removing a drive deletes its vault key. The
record of writes must be readable by the person alone, not by the admin.

## Decision

Kept versions and the record are sealed under random keys of the person's own, a list sealed on her account under her
user key. When that changes, the list is re-sealed and gets a new key for all that follows; older keys stay for what
they sealed. A list that doesn't open is never replaced: writing is refused instead. Versions stay 30 days, up to 90 at
her choice, count against her storage, and can be deleted at once. The record stays as long as the account. No agent
reads either.

## Why

- The drive's vault key lost: the versions would go with the drive, when they may be needed most.
- The user key itself lost: changing it would mean sealing every kept file again, instead of one list.
- One key for good lost: whoever once got hold of it could read all later versions too.
- Agents stay out: a kept version may be a file that had to be deleted.

## Consequences

- Only a web session can write to a drive, as only it opens the keys: a second reason why no agent writes directly.
- A deleted file lives on in Kumbu² for up to 90 days unless she deletes the version; the privacy statement says so.
