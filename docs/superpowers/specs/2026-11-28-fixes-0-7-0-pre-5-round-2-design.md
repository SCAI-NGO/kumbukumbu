# The fixes of 0.7.0-pre.5's hand tests, round 2

Status: approved by Chris, 2026-11-28, decisions included. Stacked on the first round: branch `feature/fixes-0-7-0-pre-5-round-2` on `feature/fixes-0-7-0-pre-5` (pull request #354, open, not merged), spec `2026-11-28-fixes-0-7-0-pre-5-design.md`, report `docs/superpowers/overnighter/2026-11-28-fixes-0-7-0-pre-5-report.md`.

## 1. Goal and decisions

After the first round had started, the hand tests of `v0.7.0-pre.5` on the phone and in the laptop's browser (B18) found three more faults of offline mode's start and sign-in. They are recorded in Kumbu² (`/SWE/Kumbu/Tests/Test list 0.7.0-pre.5.md`, section "Found", "Chris and Claude, 2026-11-28, B18 and the sign-in page") and summarised here, so this spec stands alone.

Decisions, each with its reason:

- **A second run, stacked on the first** (Chris, 2026-11-28): its branch starts from the first round's, and its pull request goes into that branch. Why: F-22 shares its likely cause with the first round's F-20, so two runs side by side would collide; stacked, nothing has to be merged tonight and this run sees the first round's fixes.
- **Fixes only, no new feature.** The start screen's line (§2.3) is the one new sentence; it says what happens, in the words the offline bar uses.

Kumbu²'s principles hold: campy, human-centric, honest (nothing is hidden quietly), and offline: what needs a connection says so before, dimmed, not hidden.

## 2. The faults and what passes

### 2.1 F-21: once offline, the sign-in page never goes online again (release blocker)

**Seen:** the laptop's browser showed "Your session has ended. Please sign in again." and "You're offline. Signing in opens the notes kept on this device." with the network there; signing in jumped back to the sign-in page each time. Reproduced with Playwright on a fresh sign-in page: network refused, "You're offline" after 13 s; network back, still offline after 60 s.

**Cause, confirmed in the code:** once offline, the mode machine goes online only with a socket up or a 401 seen (`packages/eidolon-core/src/mode/mode.ts:133–135`, `reachable = up || this.sessionLost`); a request that reaches Kumbu² (`reached`, `:88–92`) clears the failure and brings back only sockets that were up before. Without a session there is no socket, so the page stays offline, and the form keeps opening the copy instead of signing in with the server.

**The signal:** the mode machine knows no "nobody signed in" today: `sessionLost` comes only from a 401, and on a sign-in page nobody asks with a cookie. The run gives it one (an input the host sends while no session exists, through `packages/eidolon-core/src/mode/shared.ts` like the others), or reuses `sessionLost` if it means the same; its choice goes into the report.

**Passes:** with nobody signed in (no socket can come), a request that reaches Kumbu² (the heartbeat's included) ends the offline mode after the hold (`HOLD_MS`) as today, with nothing waiting; with changes waiting and nobody signed in, the phase is today's "sign in to upload" (`signIn`), and the form signs in with the server, after which the changes upload; signed in, the rule stays as it is (a socket decides, so a flaky network doesn't flip the bar). A core test in `packages/eidolon-core/test/mode.test.ts` shows both, red first; an end-to-end test tagged `@offline` on the sign-in page with a quiet loss (`context.route('**/*', r => r.abort('internetdisconnected'))`, then `unrouteAll`) shows the page online again and a sign-in with the server working.

### 2.2 F-22: after an offline start the vault list is empty (release blocker)

**Seen:** on the phone (installed app, every vault kept offline, flight mode, app closed and opened, signed in offline): "No vault yet". On the desktop after an offline reload: a note's change actions gone (the first round's F-20).

**Cause, confirmed by the first round** (its report, F-20): the `["vaults"]` query (`useVaults`, `web/src/api/notes.ts:153`) has no offline answer. Without a reload the list read online stays in the cache; after an offline start the query has no data. The first round made the level come from the copy while the list has no data (`useKeptWritable`, `useLevel`), so a note's actions are right again on the desktop; it deliberately didn't answer the list itself (it took "keeping the vault list in the copy" for a data-format change past the freeze). The phone's vault overview (`web/src/shell/MobileShell.tsx:91–110`) reads the list itself, gets none, and says "No vault yet"; the desktop's vault switcher and Settings, Vaults show the same gap.

**Decision:** offline, the vault list is **answered from the vaults the copy holds**, not stored: `mirror.held()` gives each held vault's id, its name as the vault list last gave it (the meta `name` that `nameVaults` keeps, `web/src/offline/source.ts:109`) and `canWrite` from the last contact. No new field, no change to the copy's data format. Why: it is the same move as the first round's level, one step further, and it shows only what the copy already holds.

**Where:** derived inside `useVaults` (or a hook beside it the screens use), **never written into the `["vaults"]` query's cache**: the discreet vaults' logic reads that cache (`followVaults`, `web/src/discreet/state.ts:70–80`; `web/src/discreet/hideAgain.ts:158,322`), and a made-up answer there would feed `setFromVaults` and forget hidden names. **A held vault without a name** (`VaultMirror.name` is optional, `packages/eidolon-core/src/store/vault.ts:72,229`) is left out of the list, as offline paths can't name it either. **First find out where the phone's `[]` comes from:** `VaultOverview` prints "No vault yet" only for `data.length === 0` (`web/src/shell/MobileShell.tsx:103`); with no data it shows a blank or an error, so something answered an empty list; the report names it.

**Passes:** offline with the copy open and the list not read (an offline start), `useVaults` answers one entry per vault the copy holds: its name, `level` `write` where the copy may write else `read` (never more), not discreet, nothing the server alone knows (owner, members, counts, embeddings) beyond what the screens need to show the vault and open it; where a screen needs such a field, it shows nothing rather than a guess. The phone's overview lists the vaults and opens their trees; the desktop's switcher lists them; nothing is fetched. Online, or offline after the list was read online, nothing changes. A web test pins the phone's overview after an offline start; the first round's end-to-end test (`gaps #17`) or a new `@offline` one shows it on a narrow screen with a quiet loss.

### 2.3 The empty screen while the app starts offline

**Seen:** for a few seconds after opening the installed app offline, only the page's background shows.

**Passes:** from the first paint until the sign-in form or the copy is there, the page shows the app's name and one line, "Opening your notes…", in the sign-in page's layout; no spinner of its own. If the start takes less than 300 ms, the line doesn't show at all (no flash).

### 2.4 S7-23, one point of the security review

One further point, found in the hand tests of 2026-11-28, is fixed in this run as well (Chris, 2026-11-28: "not critical enough for a run of its own"). Its details stay private until the release, as with every security point: the private spec in `SCAI-NGO/kumbukumbu-security` describes it (`specs/2026-11-28-0.7.0-pre-5-round-2-design.md` on the branch `fixes/0-7-0-pre-5-round-2`, on `fixes/0-7-0-follow-ups`); this spec names it by its id only: **S7-23**. The run works on both repositories as the run of 2026-11-27 did: public code and behaviour tests worded as what the code must do, under neutral commit messages; the record, the proof and the plan in the private repository.

## 3. End-to-end example

Alice keeps Work and Team offline in the installed app on her phone. Flight mode on, the app closed and opened: "Opening your notes…", then the sign-in form; she signs in offline and sees Work and Team in the overview, opens Work, reads a note, trashes another (Delete note is there). Flight mode off: within about 15 s the bar says she is back and the trash uploads. On the laptop she had signed out while offline; the sign-in page said "You're offline"; the network comes back and within about 15 s the line goes, and her sign-in reaches the server and opens the app.

## 4. Security boundary

Not touched: authentication, sessions and their cookies, the key derivation, sealing and wrapping of the offline copy, sharing and roles, discreet vaults. S7-23's boundary is in the private spec. F-21 changes when the app counts as online, never what the server allows; a sign-in online still goes through the server's checks. F-22 shows offline only what the copy holds, at the level its last contact gave. No new dependency, no upgrade.

## 5. Out of scope

- Everything of the first round.
- "Keep me signed in" offline: hidden by design (A11); offline there is no server session to keep.
- The Obsidian plugin's copy of the Eidolon core (`src/mode` isn't vendored; list any change to `src/engine`, `src/api`, `src/live` in the report).
