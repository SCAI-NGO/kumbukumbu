# 0208. A drive is written through one path that keeps before it writes

- **Date:** 2026-12-22
- **Status:** Proposed
- **Decided by:** Chris (the rule, the scope, the order of steps), Claude (a writer apart from the note store)
- **Spec:** [Writing to drives](../superpowers/specs/2026-12-22-writing-to-drives-design.md)

## Context

Drives were a read-only live view without copies (ADR 0201), so history, trash and `restore` don't reach them. Chris wants
them writable in 1.1.0. Other people and programs change the same files at any time, unseen by Kumbu².

## Decision

Kumbu² destroys nothing on a drive that it can't bring back. One class, `DriveWriter`, makes every change: it checks the
file's ETag, stores the current content, and writes with `If-Match` and the ETag that came with that content; a new file
goes with `If-None-Match: *`. If the content can't be kept, nothing is written. After a lost answer it looks and never
retries blindly. New files of any type may be uploaded, `.md` and `.py` changed, single files deleted; nothing is moved or
renamed. The note store goes on refusing every write to a drive.

This supersedes ADR 0201 in one point: Kumbu² keeps a copy of what it changes or deletes, for a limited time.

## Why

- The ETag of the kept content, not an earlier one: otherwise a change made between keeping and writing is lost without a
  copy.
- Writing through the note store was weighed and lost: its batches move, rename and touch many notes at once, and every
  case a drive must refuse would be one more to forget.
- A local copy synced out later lost too: it is the copy ADR 0201 rules out, and finds conflicts after "saved".

## Consequences

- A change costs a few requests and the file's size in storage for 30 to 90 days.
- Files without a strong ETag stay read-only, as do texts that aren't UTF-8.
- The rule guards against loss, not against disclosure.
- Any new way to change a drive goes through `DriveWriter`; a test holds this.
