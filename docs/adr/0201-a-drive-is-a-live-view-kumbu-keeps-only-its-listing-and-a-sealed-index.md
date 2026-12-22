# 0201. A drive is a live view: Kumbu² keeps only its listing and a sealed index

- **Date:** 2026-12-13
- **Status:** Proposed; superseded in part by [0208](0208-what-isnt-the-persons-own-vault-changes-by-propose-approve-check-keep-write.md) and [0209](0209-a-drive-is-written-through-one-path-that-keeps-before-it-writes.md) for the versions a write to a drive replaces
- **Decided by:** Chris
- **Spec:** [WebDAV drives](../superpowers/specs/2026-12-13-webdav-drives-design.md)
- **Supersedes:** [0175](0175-a-mount-vault-is-a-copy-that-never-leaves-its-owners-kumbu.md) for WebDAV (its "never
  leaves" part is carried on by [0203](0203-a-drive-is-its-persons-alone-and-never-leaves-her-kumbu.md))

## Context

ADR 0175 made a mount vault a copy: the source writes real notes into the person's vault, so every feature works without
a special case. After the external notes turned Wikipedia and Zotero into notes (ADR 0188), only WebDAV still stood on
it. A WebDAV server holds the files already, often hundreds of gigabytes of them, and Chris wants no second copy.

## Decision

A WebDAV drive is a **live view**: every read of a file goes to the server. For the folders the person picked, Kumbu²
keeps, sealed under the drive's vault key, only the **listing** (paths, sizes, times, ETags, the sync token), the
**embeddings** and the **link extracts** of the files it indexes (Markdown, text, PDFs). It keeps no text, no PDF
analysis, no images, no versions. Features that read every note's text at once leave drives out; search and links go
by the index; `rg` reads live within a cap.

## Why

- "No copies, so no offline": the files have one home, the server; a copy is a second place to secure and keep current.
- Search by meaning is what makes a drive part of the second brain (Chris: "die Embeddings will ich unbedingt haben").
  An embedding says something about the text, so it is sealed and goes with the drive.
- Rejected: live only (a file browser beside the brain); an encrypted cache (a copy by another name).

## Consequences

- The picker's sizes matter: what is picked is what gets indexed and counted against the person's storage.
- No offline reading of drives; an unreachable server means a file doesn't open, while search still finds it.
- Calendar, tasks, queries, tags, callouts, `replace` and the board don't reach drive files.
- The store routes a drive's paths to its listing and to live reads; nothing of a file's text may land in MongoDB, which
  a test keeps true.
