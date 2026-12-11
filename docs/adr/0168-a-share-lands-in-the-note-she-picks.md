# 0168. A share lands in the note she picks

- **Date:** 2026-12-11
- **Status:** Accepted
- **Decided by:** Chris, with Claude
- **Spec:** [Share to a chosen note](../superpowers/specs/2026-12-11-share-target-note-design.md)

## Context

ADR 0124 sends everything shared to Kumbu² into the chosen vault's `Inbox.md`. Much of what is shared already has a home, and moving it there afterwards is a second trip.

## Decision

The `/capture` page offers, below the vault, the note the share goes to: the vault's Inbox (always), up to 5 notes used for it before on this device, any note found through the vault's folders, or a new note. The last one used is preselected, else the Inbox. The share's entry goes at the end of that note, as it did in the Inbox; its files still go to the vault's `Inbox/`. The recent targets are kept per device and forgotten at sign-out, like the vault chosen; saving still needs a tap (ADR 0162). This amends ADR 0124 in "text and links into `Inbox.md`".

## Why

- The vault stays a choice of its own (Chris): it is central to how the vaults are used; one picker over all vaults made the Inbox ambiguous.
- Recent notes and folders are enough to find a target on a phone; search would add a third way for little gain.
- Files stay in `Inbox/`, so shared files don't scatter across project folders.

## Consequences

- The device remembers note paths of the vaults it was used with, until sign-out.
- A note picked as target can be written by a share like any edit, against its version, never overwriting a change made meanwhile.
