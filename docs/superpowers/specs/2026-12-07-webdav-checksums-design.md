# WebDAV checksums for rclone

- **Date:** 2026-12-07
- **Decided by:** Chris (option "Ja, für 1.0.0 (pre.4)" in the thread "Finish the rclone sync guide")
- **ADR:** [0098](../../adr/0098-webdav-reports-checksums-for-rclone.md)

## 1. Why

A power user replaced Obsidian with `rclone bisync` over a Kumbu² WebDAV share (manual draft "Sync a folder with rclone"). Reading rclone's source (`backend/webdav/webdav.go`, `cmd/bisync/compare.go`, `cmd/bisync/resolve.go`) shows two gaps with the configuration we document today, `vendor = other`:

1. **Edits on the Kumbu² side that keep a file's size are missed.** With `vendor = other` rclone's `Precision()` is `ModTimeNotSupported`, so bisync's `timeDiffers` is always false for the remote and only the size tells it that a file changed. Ticking a checkbox (`[ ]` → `[x]`) keeps the size: the change never reaches the computer, and the next local edit overwrites it.
2. **Renames on the computer arrive as a removal and a new file.** `--track-renames` needs a hash both sides share; plain WebDAV offers none. The note's history starts anew and links to it are not rewritten.

## 2. Goals and non-goals

- **Goal:** rclone with `vendor = owncloud` sees every change on the Kumbu² side and can track renames by hash, so that a rename on the computer reaches Kumbu² as a `MOVE` (history kept, links rewritten).
- **Non-goal:** storing a client's modification time (`X-OC-Mtime`). See decision 2.
- **Non-goal:** checking an upload against the `OC-Checksum` the client sends. rclone already compares size and hash after every upload.
- **Non-goal:** checksums for files written before this change. They get one with their next write.

## 3. Decisions

1. **`oc:checksums` as ownCloud gives it.** The live property `{http://owncloud.org/ns}checksums` holds one `oc:checksum` with `SHA1:<hex> MD5:<hex>`, on notes and attachments. *Why:* `vendor = owncloud` is the one rclone setting that reads checksums from a `PROPFIND` and needs nothing else from the server (no chunked uploads like `nextcloud`, no TUS like `infinitescale`). rclone's ownCloud quirks claim MD5 and SHA-1, and picks MD5 when it needs one hash both sides have (the local disk has all), so both are given; Fastmail's `ME:sha1hex` would give SHA-1 only.
2. **Modification times stay the server's.** `getlastmodified` remains the last write. `X-OC-Mtime` is ignored and not answered `accepted`. *Why:* what rclone needs is a modification time it trusts; `vendor = owncloud` gives it that (`Precision()` of one second), and the last write changes on every write, so bisync sees every change. Storing the client's time would touch every write path of notes and files for no gain bisync needs: it compares each side with its own previous listing, never one side's time with the other's. What rclone then does differently: after a server-side `MOVE` or `COPY` it sends a `PROPPATCH` of the time, which our `PROPPATCH` answers 200 without storing (WebDAV design §3.4); the next run sees the server's time and downloads that file once more. Harmless.
3. **Only when asked by name.** The property is in a `PROPFIND`'s answer only when the body names it (`prop`), like the quota properties; never in `allprop`. *Why:* a note's checksums are computed from its text when asked; Finder, Explorer and Dolphin list with `allprop` and should not pay for hashes they never read.
4. **Notes: computed; files: stored.** A note's checksums are those of its UTF-8 text as `GET` serves it, computed when a listing asks. A file's are computed once, as its bytes are written (`AttachmentWriter`: in memory for a small file, as they stream for a large one), and kept in its sealed state, beside its version token. *Why:* a note is at most 1 MiB and its text is already open for the listing; a file's bytes are not, and reading them for a listing would cost a download of the vault. Sealed like the rest of the state: a plain hash in the database would let anyone with it confirm that a vault holds a known file (as for `BlobDocument`'s keyed id).
5. **A file without stored checksums has no property.** It answers 404 for `oc:checksums` in its `propstat`, as for any unknown property. rclone treats a missing hash as unknown and falls back to size and time.
6. **SHA-1 and MD5 for interoperability only.** Nothing in Kumbu² decides anything by them: versions, blob ids and integrity stay with SHA-256, keyed hashes and AEAD.

## 4. Configuration and documentation

- The connect page's rclone block, the README and the manual draft say `vendor = owncloud`.
- The manual's recommended command adds `--track-renames`, and keeps `--conflict-resolve path2` (the conflict copy is then always the computer's, so Kumbu²'s note keeps its history and links).
- Existing users change `vendor` with `rclone config update kumbu vendor owncloud` and run once with `--resync`, because bisync's stored listings lack hashes.

## 5. Tests

- `PROPFIND` with rclone's own ownCloud body on a note, a small file and a large file (over 15 MB): the checksums are those of the bytes `GET` serves.
- `allprop` carries no `oc:checksums`.
- After a `PUT` that replaces a file, the checksums are the new bytes'.
