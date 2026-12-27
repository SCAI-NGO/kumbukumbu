# 0203. A drive is its person's alone and never leaves her Kumbu²

- **Date:** 2026-12-13
- **Status:** Proposed; superseded in part by [0227](0227-agents-read-a-drive-only-where-its-owner-allows-it.md) for what her agents may read
- **Decided by:** Chris
- **Spec:** [WebDAV drives](../superpowers/specs/2026-12-13-webdav-drives-design.md)

## Context

ADR 0175's "a mount vault never leaves its owner's Kumbu²" rested on Obsidian's lack of read-only and on mounted
content not being the person's to hand on. With 0201 a drive holds no content at all: every read goes through the
owner's credentials. Chris ruled on 2026-12-08: no shared mounts, "DIE Büchse der Pandora öffne ich nicht."

## Decision

A drive can't be shared, synced (Obsidian, keys, devices), copied offline by the browser, served over WebDAV, published,
or have its files copied or moved into a vault. Her own agents read it with a right on the drive, as on any vault; its
content counts as written by others.

## Why

- Each of these would let someone read through her password, or carry the remote's files to an audience the remote
  server's own sharing never granted.
- Four prohibitions, one reason: a drive is a view through her credentials. The rules follow from the model instead of
  fighting it.

## Consequences

- The refusals stay where the mount vaults put them (`VaultKinds.IsMount`), with a drive's sentence.
- Sharing a drive's files with others happens on the remote server, where its owner decides.
- Writing (1.2.0) inherits this: agent writes become proposals by default.
