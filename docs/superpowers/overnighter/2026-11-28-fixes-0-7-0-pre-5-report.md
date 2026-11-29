# Report: the fixes of 0.7.0-pre.5's hand tests

The overnighter of 2026-11-28, from the brief `docs/superpowers/overnighter/2026-11-28-fixes-0-7-0-pre-5-brief.md` and the spec `docs/superpowers/specs/2026-11-28-fixes-0-7-0-pre-5-design.md`. Plan: `docs/superpowers/plans/2026-11-28-fixes-0-7-0-pre-5.md`. Pull request: https://github.com/SCAI-NGO/kumbukumbu/pull/354 (this branch, `feature/fixes-0-7-0-pre-5`), not merged.

## Environment

- **Machine:** 4 CPUs, 15 GB RAM, Linux 6.18, the clock in UTC. No container restart during the run.
- **.NET SDK 10.0.404** (`global.json` asks 10.0.100, roll forward), with `DOTNET_CLI_TELEMETRY_OPTOUT=1`, `MSBUILDDISABLENODEREUSE=1`, `DOTNET_CLI_USE_MSBUILD_SERVER=0`, `UseSharedCompilation=false` and `-nodeReuse:false`. **Node 26.13.1** in `/opt/node26` and **pnpm 10.32.1**, both already there. **Docker** started by hand (`dockerd`), buildx 0.39.0; MongoDB 9 as the brief says, with the log cap. Installed: Playwright's Chromium, headless shell and Firefox (`playwright install --with-deps`). No dependency added or upgraded; `web/src/api/schema.d.ts` not regenerated.
- **One heavy run at a time** under `flock -o /tmp/heavy.lock`; single test files ran without it, as the brief allows.
- **Superpowers:** loaded. The plan was written with `writing-plans`, reviewed by a fresh subagent with the spec, the brief and the plan (1 must-fix, 16 should-fix, 5 nits, all folded in, `fa4f111`). The work ran subagent-driven: an implementer per fault in its own worktree (at most two at a time), a fresh reviewer per fault that got the spec, the plan and the code, not the implementer's reasoning, and each review's findings back to the same implementer as a follow-up commit, checked again by the same reviewer. I cherry-picked only what a review had confirmed, one at a time, and pushed; subagents never pushed, merged or switched branches.
- **The Factory board:** no `Kumbu_Factory` connector is attached to this session (a tool search found none), so there is no card; this report is the account.
- **Nothing ran against a real host.**

## Task 0: the baseline

- **Planned:** about 15 minutes. **Measured:** 15:51 to 15:57 UTC, about 6 minutes, at `f4c8b500`'s code (the branch's first commit is the brief).
  - Build (Release): 0 errors.
  - Eidolon core: 32 files, 828 passed.
  - Web, `src/offline src/note src/shell sw`: 101 files, 1,796 passed.
  - `src/note/MarkdownEditor.test.tsx` alone, three times: 82 of 82 each time.
- **The MarkdownEditor test's verdict:** green alone every time, so flaky under load, not a fault of the offline editor; recorded in `docs/superpowers/open-items.md`. It passed in every run of this night too (82, then 89 tests as the file grew).

## The faults

### F-17: notes deleted or moved in Kumbu² stayed in the copy as ghosts (release blocker)

**Cause, confirmed** (a probe before the plan, then the red tests): the spec's. `MirrorFiles.removeIf` marks the entry `{ path, deleted: true }`, `VaultMirror.change` keeps it while the path has a base, the engine then drops the base and saves the state, and the entry stays for good. The second path (trashed here, uploaded) leaves one too, `{ path, remote, deleted: true }` without a base, which `treeOf` listed as "Not on this device yet" until the next full check; so does a note edited here, uploaded, then trashed here (its recorded remote is the older version).

**Fix** (`packages/eidolon-core/src/store/vault.ts`, the store, not vendored): one rule, `settled(entry, bases)`: no bytes here, the mark of a deletion made here, no base. Applied
- **at the state save** (`stateStore().save`): for each path whose base this save drops (against the stored state), the stored entry is removed in the same write when it is settled, and the `changed` message names it, so the copy's other tabs drop it too; and
- **at the copy's open** (`VaultMirror.open`): entries left behind by an earlier Kumbu² are removed in one write under the lock the open already holds, never remembered; only against a state that was read (a missing or older state has no bases, and every deletion waiting would look settled). No request to the server; `waiting()`, `damaged()` and `removedHere()` are unchanged (all need a base, which a settled entry lacks).

**Tests** (`packages/eidolon-core/test/store.engines.test.ts`, "a note deleted or moved in Kumbu²"; `store.damage.test.ts`):

| Test | Red (before the fix) | After |
|---|---|---|
| a note moved in Kumbu² leaves no ghost of its old name in the copy (spec §4) | `expected [ 'Ghost.md', 'Untitled.md' ] to deeply equal [ 'Ghost.md' ]` | passes |
| a note trashed here leaves the copy once the deletion is in Kumbu², in the copy's other tabs too | `expected [ 'a.md' ] to deeply equal []` (the tree) | passes |
| a copy that holds the ghost of a deleted note drops it when it opens, asking Kumbu² nothing | `expected [ { path: 'Old.md', deleted: true } ] to deeply equal []` | passes |
| a note edited here, then trashed here, leaves the copy once both are in Kumbu², after a reopen too | `expected [ { path: 'a.md', remote: { kind: 'note', version: '0c2f81f868de' } } ] to deeply equal []` | passes |
| an older state put back under a deletion waiting to upload: the deletion is kept, not taken for a settled one (`store.damage.test.ts`) | pins a guard (red only under mutation g) | passes |

**Mutations**, each alone, each restored with `git checkout`:

| Mutation | Caught by |
|---|---|
| (a) the save prunes nothing | the moved and trashed-here tests |
| (b) the open heals nothing | the copy-that-holds-a-ghost test |
| (c) the rule without `deleted === true` | `store.choice.test.ts` "an evicted file is as one never downloaded…" (`expected undefined to match object { remote: { kind: 'image' } }`) |
| (d) the rule without the base check | `store.damage.test.ts` "a note deleted on the device is still deleted in Kumbu²" and the folder-marker deletion test |
| (e) the save posts `paths: []`, the open posts nothing | the other-tab assertions of the trashed-here and copy tests |
| (f) the open's rule against the empty in-memory state | as (d) |
| (g) the open's state guard removed | the older-state test (`expected undefined to match object { path: 'a.md', deleted: true }`) |
| (h) the "newer remote" clause put back | the edited-then-trashed test |

Core suite with the fix: 32 files, 833 passed; build clean.

### F-18: naming from the heading ran offline, and its failure stuck

**Fix** (`web/src/note/nameFromHeading.ts:170`): `renameNow` returns at once while offline writes are on (`offlineWrites()` not null), checked when the rename runs, so a rename queued online that runs after the connection went isn't tried either. No request, no sentence, the tree query untouched; the `renaming` flag is cleared as before.

**Test** (`web/src/note/nameFromHeading.test.ts`, "renameFromHeading"): "offline, Done on an untitled note sends nothing, says nothing and leaves the tree as the copy answers it". Red: `expected "vi.fn()" to not be called at all, but actually been called 1 times` (and the rename problem set to "Couldn't name the note from its heading: The server can't be reached right now. Try again in a moment."). Green. **Mutation:** the guard removed: the same assertion fails. File: 40 of 40.

### F-19: a note made offline kept its untitled name

**Test, a pin** (the same file): "an untitled note given a Done offline is named from its heading at its first Done online": after the offline Done, offline writes off, Done again: the move `{ from: "/Home/Untitled.md", to: "/Home/Offline new.md", keepLinks: false, exact: true }`. It passes before and after the F-18 guard: the rule already holds on `master`, and nothing else changed.

### F-20: after an offline reload, a note's actions were gone instead of dimmed

**Cause, confirmed:** the `["vaults"]` query (`web/src/api/notes.ts:139`) has no offline answer; without a reload the list read online stays in the cache, after an offline reload the query has no data, `levelOf(undefined)` answers `"read"`, and every place that asks the level hides the change actions: the note's ⋯ menu (`useNoteActions.tsx`), the note's bar (`Pane.tsx` `useNoteAccess`), **the tree's row menu** (`TreeDrawer.tsx`, `levelOf(active)` straight from the list; the menu the spec's "Seen" describes, found by the review) and the note view (`NoteView.tsx`: Add property, click to write, task checkboxes). Confirmed in the real app too: gaps #17 on the code before the fix fails at "F-20: Delete note after a reload" (no such item in "Actions for Plan"), in both browsers.

**Fix:**
- `useKeptWritable(vault)` (`web/src/offline/writing.ts`): offline, the copy's `canWrite` for a vault kept here, else null.
- `useLevel` (`web/src/api/notes.ts`): only while the list has **no data** and the vault is kept here, the level is `"write"` if the copy may write, else `"read"`; never more than `"write"` (the board's structure and the owner's actions wait for the list), and nothing for a list read without the vault (removed, or a discreet vault hidden).
- The tree's row menu and the note view take the same rule (`TreeDrawer.tsx`, `NoteView.tsx`); `useNoteAccess` counts a kept vault as known, so a read-only member's Write and task checkboxes stay off after a reload.
- `NoteBar` gets `renameNeedsConnection`: offline, Rename or move is dimmed with "Needs a connection", Delete stays enabled in a kept vault (`Pane.tsx` passes `useOffline()`).

**Tests** (`web/src/note/MarkdownEditor.test.tsx`, "Offline after a reload, in a vault kept here" and "Offline in a vault kept here, without a reload"; a real copy from `offlineCopy()`):

| Test | Red | After |
|---|---|---|
| offers Delete note, which trashes into the copy, and dims the server's actions with Needs a connection (`waiting()` 1, no DELETE) | no menuitem "Delete note" | passes |
| gives a read-only member no change actions, and Write stays off (task checkbox disabled too) | Write enabled; the checkbox enabled | passes |
| offers Delete note in the tree's row menu too, Rename or move dimmed with Needs a connection | no menuitem "Delete note" | passes |
| gives a read-only member no change actions in the tree's row menu | pin | passes |
| opens Add property… where the copy may write | no dialog "Add property" | passes |
| gives no change actions in a vault the list was read without | pin | passes |
| without a reload: dims the bar's Rename or move with Needs a connection, and Delete note stays | Rename enabled | passes |

**Mutations**, each alone: the fallback removed (the Delete tests fail); the fallback always `"write"` (the read-only tests fail); `renameNeedsConnection` not passed (the bar's Rename assertions fail); Delete following it (the bar's Delete assertions fail); the `listed` change reverted (Write stays on: fails); the fallback for a list without the vault (the "list read without" test fails); TreeDrawer back to `levelOf` (the row-menu test fails); NoteView's `mayWrite` and `changes` back to `!!vaults.data` (Add property and the checkbox fail). Runs: the file alone 89 of 89; `src/note src/shell src/calendar src/attachments` 1,887 of 1,887.

## The end-to-end test

`gaps #17` (`web/e2e/offline/gaps.spec.ts`), spec §4 with a quiet network loss (`quietNetwork`, no `setOffline`), in desktop Chromium and offline-firefox: two untitled notes downloaded by the copy, named from their headings online; the network gone without an event; the tree lists `Ghost one`, `Ghost two`, `Plan` and no `Untitled` (F-17); a new note `# Offline new`, Done: no alert, the tree stays, one change waiting (F-18); reload and unlock: the tree row's and the note's ⋯ menu offer Delete note, Rename or move dimmed with "Needs a connection", the bar the same (F-20); Plan trashed, two changes waiting; the network back: both upload; the new note, Write, Done: `Offline new.md` (F-19).

| Run | Code | Result |
|---|---|---|
| before F-20 | `9992a26` | 2 failed (both browsers at "F-20: Delete note after a reload"), setup passed |
| F-17 red | the tip with every F-17 change to `vault.ts` reverted | 2 failed at "F-17: no ghost of the old names" (`Expected: 0, Received: 2`) |
| the fixes | the tip `578c5dd` | 3 passed (setup, desktop, Firefox) |

## The gate and the end-to-end run

**The gate**, each line under the lock, at `e9b8592` (the commits after it change only the end-to-end spec and `open-items.md`):

| Step | Result |
|---|---|
| `dotnet restore --locked-mode`, build (Release) | 0 errors |
| Core tests | 3,987 total, 3,917 passed, 0 failed, 70 skipped (the model, TensorX and tokenizer tests: expected) |
| Server: Api, Mcp, Auth, Net | 1,081 passed, **1 failed**: `SyncHubReviewTests.Signing_out_closes_the_tabs_socket_at_once`, the known flaky one; its class alone three times: 11 of 11 each |
| Server: Accounts, Sharing, Welcome | 883 passed |
| Server: Vaults, Skills, Search, Metrics | 893 total, 881 passed, 12 skipped |
| Server: the rest | 1,318 passed, 3 skipped, **1 failed**: `DiscreetSocketTests.A_reveal_timer_that_finds_the_reveal_still_shown_waits_for_its_end`; this run changes no server code; its class alone three times: 10 of 10 each |
| Web: install, tests, build | 252 files, 4,665 passed; build clean |
| Eidolon core: tests, build | 32 files, 833 passed; build clean |
| Diagrams, shell | 4 and 2 passed |
| PDF: install, tests, build | 10 files, 218 passed; build clean |

**The full end-to-end suite**, from a fresh stack at `1a7e115`, `E2E_PROXY_CA=/root/.ccr/ca-bundle.crt web/e2e/stack/run.sh --grep "@smoke|@offline|@devices|@sw|@graph|@similar|@synthesis|@overview" --grep-invert "@search" --trace retain-on-failure`, 16:48 to 17:21 UTC on the container's clock: **114 passed and 3 failed** in the first phase (setup, desktop, phone, offline-firefox), **7 passed** in the serial one. `gaps #17` passed in desktop Chromium. Traces of the failures were copied out while the run went.

- **`gaps #17` (Firefox):** timed out (60 s) waiting for the copy's version list that names the renamed note, under load. Alone, with the other two, 3 times in each browser: **6 of 6 passed**.
- **"offline: a quiet network loss shows the bar within 20 seconds without a click, and a quiet return takes it away"** (`web/e2e/offline/offline.spec.ts:228`, Firefox): the bar stayed for 60 s after the return. Alone: **6 of 6 passed**.
- **"offline: an edit, a new note and a trashed note upload when back, and the bar counts them, the network lost with the browser's events"** (`web/e2e/offline/offline.spec.ts:183`, desktop): its first Done left "Not saved — retry"; the trace shows the save sent to the server (`PUT … -1`) while the bar already said offline, so offline writes weren't on yet. Alone: 1 of 3 failed in desktop, 3 of 3 passed in Firefox. **On `master` (`f4c8b500`), 15 runs: 6 failed** the same way; on the branch 9 of 15. Not this branch's: nothing here changes when the copy opens or where a save goes. Likely the test cutting the network before the tab has unlocked its copy online (it doesn't wait for that after loading the note). In `open-items.md`; not fixed here (no item of this run).

CI on the pull request, at `9f94d4c`: every job green, the WebDAV `litmus` job and both image builds included, after one rerun of **Web app**, which had failed in `src/note/MarkdownEditor.test.tsx > Offline in a vault this device doesn't keep > keeps text written when the connection went, and leaving asks Discard or Stay` (4,664 of 4,665 passed; the page showed "This didn't load" instead of the Discard dialog). That is the test the brief's Known state names, failing the same way in CI on `master`; on the branch the file passed 89 of 89 alone five times. Said so on the pull request.

## The Eidolon core's sync part

No file of `packages/eidolon-core/src/engine`, `src/api` or `src/live` changed: the only core source file changed is `src/store/vault.ts`, which the Obsidian plugin doesn't vendor. The plugin needs no follow-up from this run.

## Decisions made without Chris

- **The order:** F-17 and F-20 built in parallel in two worktrees, F-18 with F-19 in the slot F-20 freed, then the end-to-end test; each picked on its own after its review.
- **Where F-17's cleanup lives** (brief, open point 2): the cleanup of ghosts already in a copy is at the copy's open (one place); the engine's full check was the other option, but it needs a connection while the ghosts show offline, and it is in the vendored engine. Beside it, the state save stops new ghosts at the moment a deletion's base goes, which the spec's §4 test (no reopen) needs: prevention, not a second cleanup.
- **F-17's second path** (open point 3): the test showed it leaves a ghost until the next full check, so the save's rule covers it (the trashed-here test).
- **No clause for a "newer remote"** at the save: the plan's review proposed keeping an entry whose recorded remote differs from the dropped base; the code review showed the recorded remote is stale after this device's own upload (an edit here, then a trash here, left a ghost), and no path drops a base while a newer remote is recorded. Dropped, with a test of that case; recorded in the plan.
- **F-20's fallback only while the list has no data, never above `"write"`:** options were the copy's role for any vault the list doesn't name, or keeping the vault list in the copy. A list read without the vault means the vault was removed or a discreet vault is hidden (spec §5); keeping the list in the copy would be a data-format change past the freeze. So `canWrite` from the copy, `"write"` at most.
- **The tree's row menu and the note view follow the same rule** as the note's menu and bar: the spec's "Seen" is the tree's row menu, and "the same as offline without a reload" covers both.
- **Publish… and Mark unpublishable stay missing after an offline reload:** they need the list's owner and the server's marks, which the copy doesn't hold; showing them would mean guessing ownership, so owner actions could show to members. Recorded in `open-items.md` with the owner's `Board/Board.md` and Add to favourites.
- **The heartbeat window** (F-18): a rename that runs before the heartbeat notices a quiet loss still fails and says so; outside the spec's decision (offline writes on), recorded.
- **No ADR:** no lasting decision changed.

## Deviations and open points

- **Task 0 took 6 minutes**, not 15.
- **The F-17 tests' wait for the copy's other tab** needed `vi.waitFor` instead of `delivered()`: the other tab's crypto takes longer than its 20 rounds.
- **Mutation (c) of F-17** is caught by `store.choice.test.ts`, not the budget test the plan named (the engine lists the attachment again after its eviction).
- **The F-17 copy test's "no request" assertion** documents only: no engine runs in the reopened tabs.
- **F-20 after an offline reload**, still different from offline without one: Publish… and Mark unpublishable missing; an owner or maintainer can't write `Board/Board.md` and is told "You can only read this note."; Add to favourites waits for the server's list. In `open-items.md`.
- **F-18's heartbeat window:** in `open-items.md`.
- **A13's wording** (spec §3): its own row in `open-items.md`.

## Hand-test checklist

On staging, once `v0.7.0-pre.6` is there, in Chromium on Linux. "Offline" below means a quiet loss: Wi-Fi off (or, in the developer tools, Network, request blocking of `*`), without the browser's offline switch, and waiting until the bar says "You're offline." (up to about 15 s).

1. **No ghost after a rename online (F-17).** Keep Welcome offline (Settings, Offline). Online, make a new note, write `# Ghost one`, press Done: it becomes `Ghost one`. Wait half a minute, go offline. Passes: the tree lists `Ghost one` and no `Untitled`; Settings, Offline counts no change waiting.
2. **A copy that already holds ghosts heals (F-17).** On a browser that kept a copy under `v0.7.0-pre.5` and showed an `Untitled` ghost offline: after the update, sign in once, go offline, reload, unlock. Passes: the ghost is gone from the tree, and no change is waiting.
3. **A note trashed here leaves the tree (F-17).** Online, trash a note through ⋯, Delete note; go offline at once after the bar's upload is done. Passes: the note is not in the tree (not "Not on this device yet").
4. **Done offline names nothing and says nothing (F-18).** Offline, make a new note, write `# Offline new`, press Done. Passes: no "Couldn't name the note from its heading…"; the tree stays the tree (in the narrow layout too); the bar counts one change.
5. **After an offline reload, a note can still be trashed (F-20).** Still offline, reload, unlock with the password. Open a note's ⋯ menu, and the tree row's ⋯ menu. Passes: Delete note is there and enabled; Rename or move, Flag, History are dimmed with "Needs a connection"; the note's bar has Rename or move dimmed (its tooltip "Needs a connection") and Delete enabled. Trash the note: the bar counts two changes.
6. **A read-only member after an offline reload (F-20).** As a member who can only read a shared vault kept offline: offline, reload, unlock, open one of its notes. Passes: no Delete note, no Rename or move, Write dimmed, task checkboxes not tickable.
7. **Back online, the note made offline is named at its next Done (F-19).** Go online; wait until the bar has gone (both changes uploaded). Open the `Untitled` note made in step 4, press Write, then Done. Passes: it becomes `Offline new`.
8. **Online, nothing changed.** Online, Rename or move and Delete note in the note's bar are enabled; naming from the heading at Done works as before.

## Changelog sentences

For Chris's version note, in public words:

- **No ghost notes in the offline copy.** A note renamed, moved or deleted elsewhere (or deleted on this device and uploaded) no longer stays listed offline as "Not on this device yet"; copies that already hold such entries drop them the next time they open.
- **No naming errors offline.** Done on an untitled note while offline no longer tries to name it from its heading and shows no error; the note is named at its next Done online.
- **A note's actions after an offline reload.** After reloading and unlocking offline, Delete note is there again in a note's menus and bar, and what needs a connection, Rename or move among it, is dimmed with "Needs a connection" instead of missing.

## The pull request

https://github.com/SCAI-NGO/kumbukumbu/pull/354
