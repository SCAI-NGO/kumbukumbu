# The fixes of 0.7.0-pre.5's hand tests

Status: approved by Chris, 2026-11-28, decisions included.

## 1. Goal and decisions

Chris's hand tests of `v0.7.0-pre.5` and Claude's instrumented Playwright run on staging (both 2026-11-28) found four faults in offline mode. They are recorded with their evidence in Kumbu² (`/SWE/Kumbu/Tests/Test list 0.7.0-pre.5.md`, section "Found", "Chris and Claude, 2026-11-28") and summarised here, so this spec stands alone. This run fixes them, so that `v0.7.0-pre.6` can be the release candidate.

Decisions, each with its reason:

- **One run for the four.** They all sit in offline mode's last mile (the copy's entries, naming from the heading, the menus offline); one run means one review and one pre-release to test.
- **Fixes only, no new behaviour or notice.** A point that would need one is recorded for later (it needs a UX review first). Why: 0.7.0 is past its feature freeze.
- **Existing copies heal by themselves.** Copies on people's devices already hold ghost entries (F-17); a fix that only stops new ones would leave them there until the copy is removed. Why: honesty: the tree must not list notes that are not there.

Kumbu²'s principles hold: campy (notes are files and frontmatter, no stores beside them), human-centric, honest (nothing is hidden quietly), and offline: what needs a connection says so before, dimmed, not hidden.

## 2. The faults and what passes

### F-17: notes deleted or moved in Kumbu² stay in the copy as ghosts (release blocker)

**Seen:** offline, the tree lists `Untitled.md` beside the notes it was renamed to (named from their heading online); opening it says "Not on this device yet. It comes when you're back online." Online it is gone, offline back. Nothing is lost; nothing reaches the server.

**Cause, confirmed:** the server's delta lists the old path in `deleted` correctly. In the copy, the engine's `trashLocal` (`packages/eidolon-core/src/engine/engine.ts:832`) goes through `MirrorFiles.trashIf` → `removeIf` (`packages/eidolon-core/src/store/vault.ts:634`), which marks the entry `deleted: true`, the mark of a deletion made on this device. `VaultMirror.change` keeps such an entry while the path has a base (`vault.ts:422`, `entry.deleted && this.state.bases[path] !== undefined`); the engine then drops the base (`engine.ts:839`), and `{ path, deleted: true }`, with neither local nor remote nor base, stays for good. `treeOf` (`packages/eidolon-core/src/read/tree.ts:75`) skips only `removedHere` paths (which need a base), so it lists the ghost. Any deletion in Kumbu² of a note this device had downloaded leaves one: a rename, an agent's `rm`, a trash in another browser. The run checks whether a deletion made here (offline trash, then `deleteRemote` and the base dropped at `engine.ts:847`) leaves one the same way, and fixes it too if so.

**Passes:**
- An entry with no bytes here, nothing listed by Kumbu² and no base is gone from the copy: never in `list()`, never in the tree, whichever path led there (deleted in Kumbu², deleted here and uploaded).
- A copy that already holds such entries drops them the next time it opens (or at the engine's next full check), without a request to the server and without counting them as changes waiting.
- `damaged()` and `removedHere()` keep their meaning: a path with a base and no bytes is still damage or a deletion waiting to upload, never silently dropped.
- Red first: the core test in §4 fails on `master` with `Untitled.md` in `treeOf`, and passes after.

### F-18: naming from the heading runs offline, and its failure sticks

**Seen:** Done on an untitled note while offline shows "Couldn't name the note from its heading: The server can't be reached right now. Try again in a moment.", which stays after the connection is back (watched for 30 s online, and while opening other notes); in the narrow layout the file tree showed that error instead of the tree.

**Cause:** `renameFromHeading` (`web/src/note/nameFromHeading.ts:159`) runs whatever the mode; `renameNow` fetches the tree straight from `/api/vaults/{vault}/tree` (`:174–180`), past the offline source, so offline it fails, the failure lands in the `["tree", vault]` query, and the rename problem is said and left.

**Decision:** while offline writes are on (`offlineWrites()` not null), no rename from the heading is tried and nothing is said: renaming needs a connection (offline design §3, "no move or rename while offline"), and the note's heading still names it at its next Done online (F-19). Why: an error for something the person didn't ask for and can't change is noise, and it hid the tree.

**Passes:** offline, Done on an untitled note with a heading sends no request, leaves no alert and leaves the `["tree", vault]` query as the offline source answers it; online, the behaviour is today's. A test in `web/src/note/nameFromHeading.test.ts` shows both.

### F-19: a note made offline keeps its untitled name

**Seen:** a note made and written offline uploads as `Untitled 2.md` and keeps that name online.

**Decision:** the note is named from its heading at its next Done online, as every untitled note is today; no rename is triggered by the reconnect itself. Why: a move the person didn't make, while they may be reading the note on another device, surprises more than an untitled name; and it is the rule the app already has.

**Passes:** a test (or the F-18 test's second half) shows that an untitled note with a heading, written while offline writes were on, is renamed at its first Done once they are off. If that already holds on `master`, the test pins it and nothing else changes.

**Changed in 1.1.0:** the note still stayed `Untitled 2.md` in use, as a Done given offline (or online while the changes were still uploading, with offline writes still on) was dropped, and nothing asked for another one. Now such a Done is kept in memory and the note is named from that heading once offline writes are off, every change uploaded, with no Done again; the checks of every rename still hold (write permission, a session, nobody else editing it, the note still where it was). Why: the person asked for the name with their Done, and only the connection was missing; the move the person didn't make, which this decision avoided, is one they did make. A reload in between forgets it, and the next Done online names it, as before: keeping the note's path on the device outside the sealed copy would say more than it should.

### F-20: after an offline reload, a note's actions are gone instead of dimmed

**Seen:** offline, after a reload and the unlock, the ⋯ menu of every note shows only Open beside, Open graph…, Copy file path, Copy link, Copy markdown link; Rename or move, Publish…, Mark unpublishable, Flag, Add to calendar… and **Delete note** are missing, and the note's bar holds only Split view. Without a reload (offline noticed by the heartbeat), the same menu is right: the server's actions dimmed with "Needs a connection", Delete note available. So after an offline restart no note can be trashed (offline design §3 promises "Editing, new notes, trashing"), and "dimmed, not hidden" fails.

**Cause:** to be confirmed by the run. Suspected: `levelOf` answers `"read"` for a vault the vault list doesn't hold (`web/src/api/notes.ts:37–38`); the menu takes that level (`noteChanges = mayChange(noteLevel, path)`, `web/src/shell/useNoteActions.tsx:53,108`) and so does the note's bar (`useNoteAccess().changes`, `web/src/shell/Pane.tsx:26`), both through `useLevel`; after an offline unlock the vault list is empty or lacks the vault. (`useMayChange`, `notes.ts:94`, already answers `true` while the list is unknown, so it isn't the cause.) The fix must not let a read-only member's level fall back to more than it is.

**Passes:** after an offline reload and unlock, the menu and the note's bar are the same as offline without a reload: Delete note works and the trash counts as a change waiting; the server's actions are dimmed with "Needs a connection". Beside it: the note bar's **Rename or move** is dimmed offline with "Needs a connection", like the menu's (today it stays enabled); **Delete stays enabled** offline in a kept vault. Today one `needsConnection` prop dims both (`web/src/shell/NoteBar.tsx:44–48`), so Rename needs a flag of its own. A read-only member still sees no change actions. A test pins the reload case.

## 3. Not in this run

- A13's wording (the bar says "You're offline…" for a few seconds while the change is already uploading): within the 15 s a mode holds, as designed; a different sentence needs a UX review. Recorded in `open-items.md`.
- The failing web test on `master` (§6) is the run's Task 0 matter, not a fix of this spec, unless it is a real fault of the offline editor.

## 4. End-to-end example

Alice keeps Welcome offline in Chromium. Online she makes two notes and names them from their headings (`Ghost one`, `Ghost two`); the copy downloads each `Untitled.md` before it is moved. The network goes away without a browser event; within about 15 s the bar says she is offline. The tree lists `Ghost one`, `Ghost two` and the other notes, and no `Untitled` (F-17). She makes a new note, writes `# Offline new`, presses Done: no alert, the tree stays (F-18); the bar counts one change. She reloads, unlocks, opens a note's ⋯ menu: Delete note is there, Rename or move dimmed with "Needs a connection" (F-20); she trashes `C21 202611261743`; the bar counts two changes. The network comes back: both changes upload; she opens `Untitled` (the new note), presses Write, then Done: it becomes `Offline new.md` (F-19).

The core test for F-17, in the shape of `packages/eidolon-core/test/store.engines.test.ts`: seed `Untitled.md` on `servers.get("Work")!` (a `FakeServer`), `engines.refresh(true)` until the mirror holds it, `servers.get("Work")!.move("Untitled.md", "Ghost.md")`, `engines.refresh(true)` until it holds `Ghost.md`; with `const { mirror, servers, engines } = await setup([work])`, `await engines.start()` first, `vi.waitFor` around each "until", the vault `mirror.vault(work.id)!`, and `await engines.stop()` at the end: `treeOf(vault, "Work").root.notes.map((n) => n.name)` equals `["Ghost.md"]` (on `master`: `["Ghost.md", "Untitled.md"]`, the entry `{"path":"Untitled.md","deleted":true}`; `test/read.test.ts:68` asserts names the same way).

## 5. Security boundary

Not touched: authentication, sessions and their cookies, the key derivation, sealing and wrapping of the offline copy, sharing and roles, discreet vaults. F-20 changes what the UI offers, never what the server allows: the server refuses what a role may not do, and a read-only member's copy still queues no write. No new dependency, no upgrade.

## 6. Out of scope

- The Obsidian plugin's copy of the Eidolon core (it follows after the release; list the changed sync files in the report).
- Every other finding of the test list (they are fixed, decided or in the backlog).
- The documentation that lands with the release.
