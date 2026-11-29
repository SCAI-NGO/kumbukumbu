# Report: the fixes of 0.7.0-pre.5's hand tests, round 2

The overnighter of 2026-11-28, from the brief `docs/superpowers/overnighter/2026-11-28-fixes-0-7-0-pre-5-round-2-brief.md` and the spec `docs/superpowers/specs/2026-11-28-fixes-0-7-0-pre-5-round-2-design.md`, stacked on the first round (#354, branch `feature/fixes-0-7-0-pre-5`). Pull request: https://github.com/SCAI-NGO/kumbukumbu/pull/356 (this branch, `feature/fixes-0-7-0-pre-5-round-2`, into `feature/fixes-0-7-0-pre-5`), not merged.

## Environment

- **Machine:** 4 CPUs, 15 GB RAM, Linux 6.18, the clock in UTC. No container restart during the run.
- **.NET SDK 10.0.404** (`global.json` asks 10.0.100, roll forward), with `DOTNET_CLI_TELEMETRY_OPTOUT=1`, `MSBUILDDISABLENODEREUSE=1`, `DOTNET_CLI_USE_MSBUILD_SERVER=0`, `UseSharedCompilation=false` and `-nodeReuse:false`. **Node 26.13.1** in `/opt/node26`, **pnpm 10.32.1**, both already there. **Docker** started by hand (`dockerd`); MongoDB 9 as the brief says, with the log cap. Installed: Playwright's Firefox (it was missing; Chromium and the headless shell were there). No dependency added or upgraded; `web/src/api/schema.d.ts` not regenerated.
- **One heavy run at a time** under `flock -o /tmp/heavy.lock`; single test files ran without it.
- **Superpowers:** loaded. The plan was written with `writing-plans` and lives in the private repository, since it names S7-23; a fresh subagent reviewed it with both specs and the brief (2 must-fixes, 9 should-fixes, 8 nits, all folded in before any code). The work ran subagent-driven: an implementer per item in its own worktree (at most two at a time), a fresh reviewer per item that got the spec, the plan and the code, not the implementer's reasoning, and each review's findings back to the same implementer as a follow-up commit, checked again by the same reviewer. I cherry-picked only what a review had confirmed, one item at a time, and pushed; subagents never pushed, merged or switched branches.
- **The Factory board:** no `Kumbu_Factory` connector is attached to this session (a tool search found none), so there is no card; this report is the account.
- **The first round's branch** got no commit during the run; nothing was merged in.
- **Nothing ran against a real host.**

## Task 0: the baseline

- **Planned:** about 15 minutes. **Measured:** 20:20 to 20:26 UTC, about 6 minutes, at `923121c`.
  - Build (Release): 0 errors.
  - Eidolon core: 32 files, 833 passed.
  - Web, `src/offline src/shell src/api src/routes`: 97 files, 1,190 of 1,191. The one failure, `src/shell/MobileShell.test.tsx` "shows the vaults at / when no note was opened yet, and opens one in the drawer", failed in both runs of the four directories (a find timed out at 1 s) and passed alone three times (84 of 84). It failed in CI too; its cause, a race between two tests, was found and fixed (see the gate section).
  - Server: the classes the items touch, green.
  - `Sharing.MembershipApiTests` alone three times: 26, 26, 26, green each time.

## The items

### F-21: once offline, the sign-in page never went online again (release blocker)

**Fix.** The mode machine learns what each tab knows of its own session: a new input `{ type: "session", tab, state }` with `state` one of `"nobody"`, `"signedIn"`, `"unknown"` (`packages/eidolon-core/src/mode/mode.ts`). The sign-in page says `"nobody"` while it is shown; a tab with a user (the offline sign-in's included) says `"signedIn"`; anything else, a page still reading its session among it, is `"unknown"`. With some tab on the sign-in page, no tab signed in and no request failing since the last one that reached Kumbu², Kumbu² counts as reachable without a socket: offline mode ends after the hold with nothing waiting, and with changes waiting the phase is "sign in to upload" (`signIn`). Signed in, a socket decides, as before. `SharedMode` repeats each tab's state to a new lead tab (`shared.ts`). The host follows the session store (`web/src/offline/mode.ts`), the sign-in page tells when it is shown (`web/src/routes/SignIn.tsx`), and the form opens the copy only while Kumbu² can't be reached (phase `offline`), so in phase `signIn` it signs in with the server; the "You're offline" line and Keep me signed in follow the same. On the sign-in page the offline bar no longer offers a second Sign in of its own (`OfflineBar.tsx`: only while a person's session is known), so its dialog can't open with no name.

**Why not `sessionLost`** (spec §2.1 left the choice open): it makes Kumbu² count as reachable even while every request fails (a 401 came from it), so a sign-in page opened with no network would leave offline mode after the hold with nothing reachable.

**Tests** (`packages/eidolon-core/test/mode.test.ts`, "nobody signed in"; `web/src/offline/mode.test.tsx`, "who is signed in"; `web/src/routes/SignIn.test.tsx`, "back online"):

| Test | Red (before the fix) |
|---|---|
| with nobody signed in, a request that reaches Kumbu² ends offline mode after the hold, with no socket | `expected { offline: true … } to match { offline: false, phase: 'online' }` |
| with nobody signed in and changes waiting, Kumbu² reached asks to sign in | expected phase `signIn` |
| a new lead tab hears what each tab knows of its session | `expected true to be false` |
| with nobody signed in and no network, offline mode stays; signed in, an answer alone doesn't end it (a socket decides); a tab left on the sign-in page doesn't change the rule of a signed-in tab; a page still loading counts as no one known; once the sign-in page's tab closes, an answer alone no longer ends offline mode | pins of the rules kept (green before, red under their mutations) |
| the host: on the sign-in page with nobody signed in, an answer from Kumbu² ends offline mode after the hold; signed in, offline too, a socket decides | `signInShown is not a function` |
| with changes waiting and nobody signed in, the form signs in with Kumbu², then with a socket up the phase leaves `signIn` | expected phase `signIn`; then `Found multiple elements with the role "button" and name "Sign in"` (the bar's own) |

**Mutations**, each alone: `!failing` dropped; the nobody clause out of `reachable`; the `signIn` phase without it; `observations()` without the session; `gone` keeping the tab; the form on `offline` again; the page never saying it is shown; the "no tab signed in" clause dropped; `unknown` counted as nobody; the host never sending `signedIn`; the bar's `known` condition removed: each turns a test red.

**End to end:** `gaps #18` (`web/e2e/offline/gaps.spec.ts`), "the sign-in page goes online again once Kumbu² answers, and signing in reaches it", tagged `@offline`, with a quiet loss (`quietNetwork`): a fresh sign-in page, the network gone without an event, "You're offline"; the network back, the line goes within 30 s; signing in as Alice sends `POST /api/session` (200) and opens the app. Green in desktop Chromium and offline-firefox; with the nobody clause removed, both red at "F-21: the page goes online again" after 30 s.

Core 32 files, 841 passed; build clean.

### F-22: after an offline start the vault list was empty (release blocker)

**Where the phone's "No vault yet" came from:** not from an empty list; none is ever answered. After an offline start the `["vaults"]` query fails (queries run with `networkMode: "always"`, `web/src/App.tsx:23`; the service worker sends `/api/*` to the network, `web/sw/shell.ts:50`): the overview shows a blank while it retries, then "The server can't be reached right now. Try again in a moment.". The words "No vault yet" are the file tree's heading, `web/src/shell/TreeDrawer.tsx:838` (`activeVault ?? "No vault yet"`): the phone picks its active vault only from the list's data (`web/src/shell/MobileShell.tsx:448` before the fix), which never arrived.

**Fix.** A hook beside `useVaults`, `useShownVaults()` (`web/src/api/notes.ts`): only while offline, with the copy unlocked and the list without data, it answers one entry per vault the copy holds with a name: `id`, the name as the list last gave it, `level` `write` where the copy may write else `read`, `canWrite`, not discreet, not pending, and `fromCopy: true`; nothing else (owner, sharing, counts, members, embeddings stay unknown). It is never written into the `["vaults"]` cache, which the discreet vaults' logic reads. `useVaults` and its other readers (about 30, `useMayChange` among them) are unchanged. Readers:
- **The phone's overview** (`MobileShell.tsx`): the vaults kept here as one list headed "On this device", no count, no owner line, "Read only" where the copy may only read; a tap opens the tree from the copy.
- **The phone's and the docked file tree:** the active vault is picked from the same answer, so the tree names the first vault kept here instead of "No vault yet" (`MobileShell.tsx:463–465`; the check of the kept vault still reads the server's list).
- **The desktop switcher** (`VaultSwitcher.tsx`): one list "On this device", without "Shared with me" and without the rename of a shared vault's name.
- **Settings, Vaults:** left as it is: every row there needs the count, and its actions (Re-encrypt, Delete) are the owner's and need a connection.
- **`useLevel`:** left as the first round wrote it; its copy rule already gives the same level.

**Tests** (`web/src/shell/VaultOverview.offline.test.tsx`, a real copy holding Work (writable), Team (read-only) and a vault without a name):

| Test | Red (before the fix) |
|---|---|
| the phone's overview lists the vaults kept here, by name, without counts or owners, and opens their trees, fetching nothing and writing nothing into the vault list's cache | `Unable to find role="list" and name "On this device"` |
| the switcher lists them as one list | `Unable to find … role "list" and name "On this device"` |
| the first vault kept here is the active one, and the file tree names it | `expected null to be 'Team'` |
| on a wide screen, the docked file tree names the first vault kept here | `Unable to find role="heading" and name "Team"` |
| online, a list that can't be read says so; offline after it was read, the overview keeps showing it | pins (red under their mutations) |

**Mutations**, each alone: no answer from the copy; the answer written into the cache (`expected [ { id: 'v-team', … } ] to be undefined`); every entry `write`; nameless vaults kept; the answer also online; the answer also when the list has data; the active vault picked from the server's list again: each red.

**End to end:** `gaps #19`, "after an offline start on a phone, the vault overview lists the vaults kept here and opens them", `@offline`, at 390×844 in desktop Chromium and offline-firefox, a quiet loss: Alice keeps Work offline, reload, unlock; the overview lists Work under "On this device", a tap opens its tree, a note opens. Green in both; with no answer from the copy, both red at "the vaults kept here, from the copy".

Web `src/shell src/api src/offline src/discreet src/routes src/note`: 141 files, 2,357 of 2,358 (the one failure: the MarkdownEditor test the first round names as flaky under load; alone 89 of 89, twice).

### The start screen: no empty page while the app starts offline

**Fix.** From the first paint until the sign-in form, the notes or the consent page are there, the page shows "Kumbu²" and "Opening your notes…" in the sign-in page's layout, no spinner, and not before about 300 ms since the page's start:
- `web/index.html`: a static copy in `#root` with `AuthScreen`'s classes, shown after 300 ms by a zero-length CSS animation; React's first render replaces it. It covers the wait for a sign-out made offline (`main.tsx`, up to 5 s offline).
- `web/src/components/Opening.tsx` (new): the same in React, timed from `performance.now()`; at `RequireSession`'s session read (`router.tsx:101`), the router's first load (`HydrateFallback`, `:145`), the consent page's lazy load (`:125`) and the consent page's own read of its request (`routes/Consent.tsx:92`: reached from an app's sign-in, it is where Kumbu² starts). `AuthScreen`'s title is optional for it.
- Not shown inside the app (later lazy loads, the overview's own wait), nor offline with the copy open (the copy shows at once).

**Tests:** `web/src/components/Opening.test.tsx` ("shows nothing in the first 300 ms of the page, then the app's name and that the notes are opening"; shown at once when rendered later; "is what the page shows before the app's first render, after the same 300 ms", reading `index.html`), `web/src/routes/RequireSession.test.tsx` ("says the notes are opening while the session is read"; red: `Unable to find role="status"`), `web/src/routes/Consent.test.tsx` ("says the notes are opening while the request is read"). Three existing tests that waited for the first status on the page now wait for theirs by its text (`Skills.test.tsx:77`, `NoteView.jump.test.tsx:66`, `:157`). **Mutations:** no delay; the session read's `null` back; the consent page's `null` back; the line's text changed in `Opening.tsx`; the text changed in `index.html`; the delay removed from `index.html`: each red. **In the built app** (Playwright against `vite preview`, the API refused, 390 px): the static copy invisible at about 200 ms, shown at about 1 s; React's copy replaces it with no second line; once the session read failed, offline mode and the sign-in form.

### S7-23

Done. Its details stay private until the release.

## The gate and the end-to-end run

**The gate**, each line under the lock, the server lines at `c3d67db` and the rest at `8a3b655` (the commits after `c3d67db` change only the web app; `8a3b655` and `723f97b` only tests):

| Step | Result |
|---|---|
| `dotnet restore --locked-mode`, build (Release) | 0 errors, 0 warnings |
| Core tests | 3,987 total, 3,917 passed, 0 failed, 70 skipped (the model, TensorX and tokenizer tests: expected) |
| Server: Api, Mcp, Auth, Net | 1,082 total, 1,081 passed, **1 failed**: `SyncHubReviewTests.Signing_out_closes_the_tabs_socket_at_once`, the known flaky one; its class alone three times: 11 of 11 each |
| Server: Accounts, Sharing, Welcome | 894 passed |
| Server: Vaults, Skills, Search, Metrics | 893 total, 881 passed, 12 skipped |
| Server: the rest | 1,322 total, 1,319 passed, 3 skipped |
| Web: install, tests, build | 255 files, 4,697 passed; build clean |
| Eidolon core: tests, build | 32 files, 841 passed; build clean |
| Diagrams, shell | 4 and 2 passed |
| PDF: install, tests, build | 10 files, 218 passed; build clean |

**CI on the pull request** (`gh pr checks` isn't available here; read through the GitHub tools): at `4c67bc0` and `8a3b655`, **Web app** failed on `src/shell/MobileShell.test.tsx` "shows the vaults at / when no note was opened yet, and opens one in the drawer", the test that had failed under load in Task 0 on the base too. Its cause, found from CI's DOM dump (the note `roadmap` open at `/`) and reproduced with an injected delay: the test before it ("opens the last note at /") could still be keeping its last note as it ended; `keepLastNote` awaits a digest before it writes, so the write landed after the global `afterEach` had cleared local storage, and the next test opened that note. Fixed in `723f97b`: the tests' `startOver()` counts the page load, and a read or write begun in an earlier one is dropped (nothing calls it in the app). `8a3b655` gave the sign-in test's fake copy its `held()`, which the shell now asks for (it logged an error, no failure). At `723f97b` the MobileShell test passed; **Web app** failed once on the first round's known flaky `MarkdownEditor.test.tsx` test ("keeps text written when the connection went, and leaving asks Discard or Stay"), and passed when rerun once. **All seven jobs green at `723f97b`**, WebDAV (`litmus`) included. Said on the pull request. The image build (`docker.yml`) runs only on pull requests into `master`, so it didn't run on this stacked one.

**The full end-to-end suite**, from a fresh stack at `723f97b`, `E2E_PROXY_CA=/root/.ccr/ca-bundle.crt web/e2e/stack/run.sh --grep "@smoke|@offline|@devices|@sw|@graph|@similar|@synthesis|@overview" --grep-invert "@search" --trace retain-on-failure`, 23:37 to 23:59 UTC: **117 passed and 4 failed** in the first phase (setup, desktop, phone, offline-firefox), **7 passed** in the serial one. `gaps #18` and `gaps #19` passed in desktop Chromium and offline-firefox. Traces of the failures were copied out while the run went. Each failure alone, three times in each browser:

| Test | In the suite | Alone, 3 × 2 |
|---|---|---|
| `gaps #7` (offline search; on the brief's flaky list) | desktop failed | 2 of 6 failed (desktop at `gaps.spec.ts:568`, Firefox in the setup's `turnOn`) |
| `gaps #16` (two vaults swap names) | desktop failed | 6 of 6 passed |
| `gaps #17` (the first round's test) | Firefox timed out waiting for a version list | 1 of 6 failed, desktop, in the setup's `turnOn` ("every note of Work is on this device") |
| "a note changed elsewhere meanwhile keeps both" (`offline.spec.ts:251`; in `open-items.md` as flaky under load) | desktop failed | 6 of 6 passed |

On the first round's tip (`2a1156d`, the base of this pull request), the same two, three times in each browser: **`gaps #7` failed 2 of 6**, at the same assertion (`gaps.spec.ts:566` there, `:568` here): not this branch's. `gaps #17` passed 6 of 6 there; at this tip it passed 6 of 6 in a second round of three per browser, so **1 of 12 alone**, in the setup's first download of the copy (`turnOn`, which this run doesn't touch), plus the suite's Firefox timeout, the same one the first round's report records under load. Recorded as flaky in `open-items.md`.

## The Eidolon core's sync part

No file of `packages/eidolon-core/src/engine`, `src/api` or `src/live` changed. The core files changed are `src/mode/mode.ts` and `src/mode/shared.ts`, which the Obsidian plugin doesn't vendor. The plugin needs no follow-up from this run.

## Decisions made without Chris

- **The order:** two implementers at a time; F-22 took a slot once F-21 was built, the start screen the next free one while F-22's review ran. F-22 and the start screen touch different files of the shell (`MobileShell.tsx`, `VaultSwitcher.tsx`, `notes.ts` against `index.html`, `router.tsx`, `form.tsx`), so the brief's "one after the other" was kept for the files, not the clock. Each item was picked after its review.
- **F-21's signal:** a new per-tab input with three states, not `sessionLost` (see F-21). Options weighed: `sessionLost` (counts as reachable without the network); a per-tab "nobody signed in" from the session store alone (a page still reading its session would count as nobody, and one tab left on the sign-in page would switch off the socket rule of a signed-in tab, as the mode is shared by every tab).
- **F-21, the bar on the sign-in page:** its own Sign in is offered only while a person's session is known; on the sign-in page the form is the way in. The other way, a bar without its line there, would hide that changes wait.
- **F-21, known behaviour:** after the form's sign-in with changes waiting, the bar reads "You're offline" for the moment until the tab's socket is up (a phase change, not held 15 s): signed in, a socket decides, as the spec keeps.
- **F-22 beside `useVaults`, not inside it** (spec §2.2 allowed both): inside, the copy's entries would reach about 30 readers, among them `useMayChange` (read-only controls would go), the grouping by owner (a shared vault listed as her own) and `isPrivate` (sharing unknown read as "nobody else"). Beside it, only the screens that list vaults to open them read it.
- **F-22, "On this device":** the copy's entries are listed under "On this device" on the phone's overview and in the switcher, not under "Your vaults", since who owns a vault is not known offline; the spec's one new sentence is the start screen's, so these two words are new UI text beyond it, for Chris to keep or change.
- **F-22, Settings, Vaults unchanged** (brief, open point 3): it can't work without the counts and the owner's actions.
- **F-22, the active vault:** picked from the copy's answer after an offline start, so the tree names a vault (the "No vault yet" the hand test saw). The copy doesn't know a vault's kind, so a held Skills vault could be the one picked; no guess is made.
- **The start screen on the consent page's own wait:** beyond the plan's list, as without it the screen went from the start screen to blank and then to the consent page.
- **The start screen also shows on a first visit to `/join`, `/share` and `/skills/add`** (the router's first load): "Opening your notes…" is slightly off for an invitee with no notes yet; it shows only after 300 ms, so kept.
- **The tests' race fixed in `web/src/shell/lastNote.ts`, not in the test:** the test before ("opens the last note at /") is not the only one that can end while a last note is being kept; a counter of the tests' page loads in the module stops any such read or write. The app never calls `startOver()`, so the counter never moves there.
- **No ADR** in this pull request.

## Deviations and open points

- **Task 0 took 6 minutes**, not 15.
- **The end-to-end setup refuses to start within half an hour of midnight in Vienna** (`web/e2e/global.setup.ts:84`); one rerun of `gaps #19` waited for it.
- **The static start screen in a light scheme:** before the app's script runs, the static copy shows in the dark colours (the page's background already did); once `initScheme()` runs, before any wait, it takes the chosen scheme. A fix would need an inline script, which the page's policy rightly forbids. Kept.
- **If the app's script never loads** (offline without the service worker's cache), "Opening your notes…" stays where the page used to stay blank.
- **`quietNetwork`** refuses `**/api/**` (the first round's helper), not `**/*` as the brief words it; the app's shell comes from the service worker either way.
- **F-21's unlock of the copy after the form's sign-in** is not pinned in a web test (jsdom there has no IndexedDB); it rests on the existing `openCopy` flow, and `gaps #18` shows the sign-in opening the app.
- **The MobileShell overview test's race** (CI), fixed in `723f97b`; see the gate section.
- **Flaky under load, green alone:** `src/routes/Keys.test.tsx` "Back with a key on show asks…" (34 of 34 alone, twice), `UserKeyRotationTests.A_password_change_racing_a_rotation_fails_and_changes_nothing` (40 of 40 alone, twice), and the first round's `MarkdownEditor.test.tsx` test.

## Hand-test checklist

On staging, once `v0.7.0-pre.6` is there, in Chromium on Linux and on a phone with the installed app. "Offline" means a quiet loss: Wi-Fi off (or, in the developer tools, Network, request blocking of `*`), without the browser's offline switch, waiting until the bar says "You're offline." (up to about 15 s).

1. **The sign-in page goes online again (F-21).** Sign out. Go offline: within about 15 s the page says "You're offline. Signing in opens the notes kept on this device.", and Keep me signed in is gone. Come back online. Passes: within about 30 s the line goes and Keep me signed in is back; signing in opens the app (not the copy: the bar says nothing of offline).
2. **Signing in with changes waiting (F-21).** Signed in, keep a vault offline. Go offline and change a note; meanwhile end this session from another device (Settings, End other sessions); come back online. Passes: the bar asks to sign in to upload; on the sign-in page the bar offers no second Sign in; the form signs in with Kumbu², and the change uploads (the bar counts down to nothing).
3. **The phone's vaults after an offline start (F-22).** On the phone, keep Work and a shared vault offline. Flight mode on, close and open the app, sign in offline. Passes: the overview lists both under "On this device", by name, with no note counts or owners, a read-only vault marked "Read only"; a tap opens its tree; the file tree's heading names a vault, never "No vault yet".
4. **The desktop switcher after an offline reload (F-22).** On the laptop, offline, reload, unlock. Passes: the vault switcher lists the vaults kept here under "On this device"; picking one opens its tree.
5. **Online, nothing changed (F-22).** Online, the overview and the switcher show "Your vaults" and "Shared with me" with counts and owners, as before.
6. **No empty page at the start (start screen).** Offline, close and open the installed app (or reload the tab). Passes: within a second the page shows "Kumbu²" and "Opening your notes…", then the sign-in form; no spinner. Online with a fast connection: the line doesn't flash before the app.

## Changelog sentences

For Chris's version note, in public words:

- **The sign-in page comes back online.** After the connection went and came back, the sign-in page no longer stays "offline": within seconds of Kumbu² answering it signs in with the server again, and changes made offline upload after the sign-in.
- **Your vaults after an offline start.** Opened offline, the app lists the vaults kept on the device (on the phone's overview and in the vault switcher) and opens them, instead of an empty list.
- **No empty screen at the start.** While the app opens, offline especially, it says "Opening your notes…" instead of showing an empty page.
- **S7-23.** Its sentence follows with the release.

## The pull requests

- Public: https://github.com/SCAI-NGO/kumbukumbu/pull/356
- Private: https://github.com/SCAI-NGO/kumbukumbu-security/pull/17
