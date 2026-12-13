# 0190. Clients without per-file read-only don't see external notes

- **Date:** 2026-12-13
- **Status:** Proposed
- **Decided by:** Chris
- **Spec:** [external notes](../superpowers/specs/2026-12-13-external-notes-design.md) §6

## Context

External notes (ADR 0188) are read-only, written by their source. Obsidian and WebDAV clients (Finder, Nextcloud,
Explorer) have no read-only for a single file: an edit there would come back as a refused write or a conflict.

## Decision

**A ground rule for every such client** (Chris: "A in allen solchen Fällen"): a client that can't keep a single file
read-only doesn't see external notes. The sync API leaves them out of what it serves an API key (Obsidian's devices
among them; the server can't tell those from agents', and agents read through `sh`), and a WebDAV share of a vault
leaves them out of its listings and refuses their paths. The web app's offline copy, a session, keeps them. A file such
a client uploads to the path of an external note is refused without a conflict copy.

## Why

- Obsidian is a migration path (ADR 0189); a client that fakes read-only isn't worth building for articles.
- Clicking a link to an unknown note in Obsidian creates an empty file at its path; refusing it quietly keeps that from
  turning into conflict copies.
- One rule for all such clients instead of a decision per client.

## Consequences

- In Obsidian, links to external notes show unresolved, and its graph and backlinks lack them; over WebDAV the folders
  look as if the articles weren't there.
- No plugin change is needed; the leaving out and the refusals are the server's.
- A checkpoint seals which of its notes were external notes, so that what it holds of an article that has left the
  vault since stays out of such a client's reach too, and a restore doesn't bring it back as an ordinary note.
