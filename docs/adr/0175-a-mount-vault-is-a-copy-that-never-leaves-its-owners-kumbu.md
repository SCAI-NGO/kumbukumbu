# 0175. A mount vault is a copy that never leaves its owner's Kumbu²

- **Date:** 2026-12-12
- **Status:** Proposed
- **Decided by:** Chris
- **Spec:** [mount vaults](../superpowers/specs/2026-12-12-mount-vaults-design.md) §2, §3

## Context

Kumbu² is to take in content from sources outside it: Wikipedia now, WebDAV servers and Zotero libraries later. The idea
of 2026-12-08 saw mounts as a pass-through ("mount offline: shown as offline, no stale copy"). Chris wants folders of
his own in such a vault, a selective sync like the Nextcloud desktop client's, and the content usable offline.

## Decision

A mount vault is a vault whose kind names its mount type (`wikipedia`; later `zotero`, `webdav`), holding **copies**: the source writes real
notes into the owner's encrypted vault. It is **user only**: it is never shared, never synced to Obsidian, never served
over WebDAV, and none of its notes is published; the server refuses each. The browser's offline copy is allowed, and
agents reach it as her other vaults. This supersedes the pass-through of the 2026-12-08 idea for mount vaults.

## Why

- A copy makes search, links, the graph, synthesis, queries, offline and agents work without a special case; a
  pass-through needs one in each and gives up offline. Folders of her own follow from a copy and are only a view of a
  pass-through.
- User only (Chris): Obsidian has no read-only, so every change there would come back as a conflict; and externalising
  mounted content is structurally a problem for him. Whoever reads a mount reads it as its owner, so no one reads through
  someone else's credentials (the 2026-12-08 "no shared mounts").
- The browser's offline copy is fine: Kumbu² enforces read-only there itself.

## Consequences

- The server writes a mount only while it is unlocked: updates happen when its owner is there (by hand for Wikipedia).
- Mount content takes storage and embeddings like any note: a reason for the admin's per-type switch and, for WebDAV,
  selective sync.
- A new vault kind joins `skills`; the deferred Root vaults would be another.
