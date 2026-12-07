# 0098. WebDAV reports SHA-1 and MD5 checksums the ownCloud way

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris
- **Spec:** [WebDAV checksums for rclone](../superpowers/specs/2026-12-07-webdav-checksums-design.md)

## Context

People sync a local folder with a vault through `rclone bisync` over WebDAV. With `vendor = other`, rclone gets neither a modification time it trusts nor a hash, so it misses edits on the Kumbu² side that keep a file's size, and it can't tell a rename from a removal and a new file.

## Decision

A `PROPFIND` that names `{http://owncloud.org/ns}checksums` gets `SHA1:<hex> MD5:<hex>` for every note and every file written from now on. A note's checksums are computed from its text when asked; a file's are computed as its bytes are written and kept in its sealed state. Modification times stay the server's own; `X-OC-Mtime` is not stored. rclone is configured with `vendor = owncloud`.

## Why

`vendor = owncloud` is the rclone setting that trusts the server's modification times (so every write is seen) and reads checksums from a `PROPFIND` (so `--track-renames` works), and it needs nothing else of the server. Both SHA-1 and MD5, because rclone's ownCloud setting claims both and picks MD5 when it needs a hash the local disk shares. Storing the client's modification time (`X-OC-Mtime`) would change every write path for nothing bisync needs. Computing files' checksums at listing time would read every file's bytes per listing. Fastmail's setting would give SHA-1 only. The checksums are sealed like the rest of a file's state, so the database confirms no known file; they decide nothing inside Kumbu².

## Consequences

rclone sees every change and renames arrive as `MOVE`s. Files written before this change have no checksum until their next write, which rclone treats as an unknown hash. Every write path of files goes through `AttachmentWriter`, which keeps computing them; a new path for bytes must too. Users of the old `vendor = other` switch the setting and run `--resync` once.
