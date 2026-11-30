# 0062. `edit` appends lines to a data file

- **Date:** 2026-11-30
- **Status:** Accepted
- **Decided by:** Chris (maintainer)
- **Spec:** none; this record and pull request are the design
- **Supersedes:** the point of [0061](0061-write-keeps-data-files-as-text.md) that `edit` refuses a data file

## Context

With ADR 0061 an agent writes a data file (a CSV of results, say) whole with `write`, and `edit` refused one. An experiment that runs in steps then resends the whole file for every row it adds.

## Decision

`edit` without `old_text`, a section or `replace_section` appends `new_text` to a data file: on a new line if the file doesn't end in one, and ending in a line break. It needs the file's version, as every edit, and makes a new version of the file through the attachment writer, as `write` does. Any other edit of a data file is refused and points to `write`; so is a file kept as bytes (a CSV uploaded with a NUL byte, or over 15 MB) and new text with a NUL byte. `replace` still changes notes only.

## Why

- Appending is what a run of results needs; replacing a passage in a CSV (a row, a cell) is rare, and `write` does it whole.
- The line break at the end keeps every append a whole row, whatever the agent sends, so a CSV never gets two rows on one line.
- No section rules for files: a CSV has no headings, and notes' normalisation (line endings, blank lines between sections) has no meaning there.

## Consequences

- An agent adds rows without resending the file, each append a version in the file's history (coalesced within a changeset, as for every write).
- Each append reads the whole file and stores it whole again, as a file is one blob and a version its bytes: a one-line append to a file of 15 MB costs 15 MB of work. The copies between the versions a history keeps are not kept, but their blobs stay until the blob sweep (minutes) and count against the owner's space until then (0.8.0 security audit, L8-23).
- Part of the 0.8.0 security audit with ADR 0061.
