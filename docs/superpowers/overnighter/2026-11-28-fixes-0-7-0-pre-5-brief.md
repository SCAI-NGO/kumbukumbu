# Overnighter brief: the fixes of 0.7.0-pre.5's hand tests

Hi, thank you for taking this one on! Kumbu² is a Markdown second brain served over MCP, written in C# (.NET 10) with a React/Vite web app, a TypeScript data layer for the browser (`packages/eidolon-core`) and a Node PDF sidecar, on MongoDB. 0.7.0 brings an offline mode: the web app keeps chosen vaults sealed in the browser and syncs them back. Today's hand tests of `v0.7.0-pre.5` found four faults in it; this run fixes them, so that `v0.7.0-pre.6` can be the release candidate.

It is a small run: four faults, one of them a release blocker (F-17). Fixes that are right and proven count for more than many. A fix that can't pass its review is dropped and reported, and that is a fine outcome.

Nobody is available to answer questions during this run, and that is intended: Chris has reviewed and approved the spec, decisions included. Everything after it is yours, from the plan to the pull request. The decision rules below tell you how to settle what the spec leaves open.

This run is **public only**: no security finding is part of it, so there is no private repository to touch.

## What to read, in this order

1. This brief.
2. **The spec:** `docs/superpowers/specs/2026-11-28-fixes-0-7-0-pre-5-design.md`. Approved; please don't edit it.
3. **The last runs' reports:** `docs/superpowers/overnighter/2026-11-27-follow-ups-0-7-0-report.md` and `2026-11-26-fixes-0-7-0-report.md` (environment, how the gates and the end-to-end suite ran, the flaky tests).
4. The design the faults touch: `docs/superpowers/specs/2026-11-22-offline-mode-design.md` (§3, §3a, §4.8 to §4.11), the ADRs in `docs/adr/`.
5. The code the spec names, with its line anchors.

## Where you run

- **The branch.** The session starts on the default branch, so first run `git fetch origin feature/fixes-0-7-0-pre-5 && git checkout feature/fixes-0-7-0-pre-5`. **Push only to `feature/fixes-0-7-0-pre-5`.**
- **Time:** have the pull request and the report pushed by **2026-11-29 04:00 UTC**. **No new fix after 02:00 UTC**: then the final gate, the end-to-end run, the report and the pull request.
- **Tools.** Install what you need without asking, and note it in the report. **Adding a dependency to the project is not allowed**: no new npm or NuGet package and no upgrade.
  - .NET 10 SDK as `global.json` says, with `DOTNET_CLI_TELEMETRY_OPTOUT=1`, **`MSBUILDDISABLENODEREUSE=1`**, `DOTNET_CLI_USE_MSBUILD_SERVER=0` and `UseSharedCompilation=false` (as environment variables), and `-nodeReuse:false` on every `dotnet build`: a build server left running holds the lock (below) for everyone.
  - Node 26: the cloud environment's setup script puts it in `/opt/node26`; `export PATH=/opt/node26/bin:$PATH` and check with `node --version`. If it isn't there, install Node 26 from the nodejs.org tarball into `/opt/node26`.
  - pnpm 10.32.1 (`npm install -g pnpm@10.32.1` if it's missing or older).
  - After any checkout, run `pnpm -C web install --frozen-lockfile` (the web app and the Eidolon core, one workspace with one `pnpm-lock.yaml` at the root). The PDF sidecar keeps its own: `pnpm -C pdf install --frozen-lockfile --ignore-workspace`, only for the gate.
- **Docker and MongoDB for the server tests:**
  ```sh
  dockerd > /tmp/dockerd.log 2>&1 &   # if it isn't running
  docker rm -fv kumbu-test-mongo 2>/dev/null
  docker run -d --name kumbu-test-mongo --network host --ulimit nofile=20000:20000 --log-opt max-size=20m mongo:9 \
    --replSet rs0 --bind_ip 127.0.0.1 --quiet \
    --wiredTigerEngineConfigString "file_manager=(close_idle_time=20,close_scan_interval=5,close_handle_minimum=250)"
  until docker exec kumbu-test-mongo mongosh --quiet --eval 'db.runCommand({ping:1})' >/dev/null 2>&1; do sleep 1; done
  docker exec kumbu-test-mongo mongosh --quiet --eval 'rs.initiate()'
  export KUMBU_TEST_MONGO="mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true"
  export TESTCONTAINERS_RYUK_DISABLED=true
  ```
  - The log cap matters: an uncapped log once filled the disk.
  - **Only one heavy run at a time** (a build, or a test run of more than one class): every heavy command under one lock, `flock -o /tmp/heavy.lock timeout 20m <command>`. `-o` keeps an idle build server from inheriting the lock. Tell every subagent so, with the command.
- **Test commands:**
  - build: `dotnet build --configuration Release --no-restore -nodeReuse:false` (after `dotnet restore --locked-mode`);
  - one core class: `dotnet test --project tests/Kumbu.Core.Tests --configuration Release --no-build -- --filter-class "Kumbu.Core.Tests.<Namespace>.<ClassName>"`; one server class: the same with `tests/Kumbu.Server.Tests`;
  - one web file: `pnpm -C web test --run <file>`;
  - the Eidolon core: `pnpm -C packages/eidolon-core test` (one file: `pnpm -C packages/eidolon-core exec vitest run test/<file>`) and `pnpm -C packages/eidolon-core build` (its `tsc` keeps DOM types out; its boundary test keeps React, `web/` and Obsidian out);
  - the service worker's tests are `web/sw/*.test.ts`, run with the web app's.
- **The end-to-end suite** (Docker with buildx; else `E2E_STACK=dotnet`): `E2E_PROXY_CA=/root/.ccr/ca-bundle.crt web/e2e/stack/run.sh --grep "@smoke|@offline|@devices|@sw|@graph|@similar|@synthesis|@overview" --grep-invert "@search"` from the repository root. **Never `E2E_SEARCH=1`, `pnpm e2e:0.7.0` or its `:tensorx`**: they fetch the model from huggingface.co or need TensorX. Install the browsers first: `pnpm -C web exec playwright install --with-deps chromium chromium-headless-shell firefox`. `run.sh` passes `--pass-with-no-tests`: a run with no passed test counts as not run. It deletes `web/e2e/.results` when it exits; keep evidence from the console, and keep the traces of a failing test (`--trace retain-on-failure`, copied out before the script exits). Test runs that call `shot()` overwrite PNGs under `docs/superpowers/overnighter/`: restore them with `git checkout` before committing.
- **Offline end-to-end tests:** the faults were found with a **quiet** network loss (every request refused with `context.route('**/*', r => r.abort('internetdisconnected'))`, no `setOffline`, so the app's heartbeat has to notice), which is how real Wi-Fi behaves in Chromium on Linux. A new end-to-end test for these faults uses that, tagged `@offline`, with a title that says what the app does.
- **Server tests fake the clock in 2037**, because MongoDB's TTL expires sessions by the real clock. Time in tests comes from the injected clock (`FakeTimeProvider`), never the wall clock.
- **Never test against a real host**: not staging, not production, not TensorX, not huggingface.co, not GitHub beyond reading and opening the pull request.
- If superpowers skills aren't available, emulate subagent-driven work with the plain Agent tool and say so in the report.

## Known state

- `master` at `f4c8b500` (#353). CI's **Web app** job failed there once on `src/note/MarkdownEditor.test.tsx > Offline in a vault this device doesn't keep > keeps text written when the connection went, and leaving asks Discard or Stay` (the log shows React's "Should not already be working." in `<LeaveDialog>`); it was rerun on 2026-11-28 to tell flaky from broken. Task 0 runs that file alone three times: green every time, it is flaky under load, record it in `open-items.md` and carry on; red alone, find out why, and fix it if it is a fault of the offline editor (it is the same area as F-18), else record it.
- Expected skips: the tests bound to the embedding model or a TensorX key, and the token-bound tests without `KUMBU_TOKENIZER`.
- Known flaky under load, each green alone: `web/src/routes/DeepLink.test.tsx`, `web/src/shell/split.test.tsx`, `SyncHubReviewTests.Signing_out_closes_the_tabs_socket_at_once`, `RekeyTests`; end-to-end: `gaps #15`, `gaps #7`, `gaps #12a` (`web/e2e/offline/gaps.spec.ts`) and "offline: idle, the copy locks…" (`web/e2e/offline/offline.spec.ts:270`, about 2 runs in 12). If one fails, run it alone three times, record the result, carry on.
- `docs/superpowers/open-items.md` is the open-items file.

## The Factory board

Report progress on the board in Kumbu² through the connector `Kumbu_Factory`, which reaches only the vault `Factory`. Read its rules first (`sh board /Factory`), add your card in `Running` titled "Fixes 0.7.0-pre.5" with the branch, this brief's path, the session's link, a `## Steps` checklist ("Task 0", "F-17", "F-18 and F-19", "F-20", "End-to-end suite", "Report and pull request") and a `## Log`, a log line at least every hour. At the end, move the card to Done with the pull request's link. If the connector isn't there, say so in the report and carry on.

## Open points for the run

All of these are yours to **decide**: settle each with the rules below and log it in the report.

1. **The order:** F-17 first (the blocker, and the core change the others don't touch), then F-18 with F-19 (one file, `web/src/note/nameFromHeading.ts`, tested in `web/src/note/nameFromHeading.test.ts`), then F-20 (find the cause first; write it into the report). F-17 and F-20 may be built in parallel in separate worktrees, at most two implementers at a time, cherry-picked one at a time after their review.
2. **Where F-17's cleanup lives:** at the copy's open (`VaultMirror`, when its entries are read) or at the engine's full check, whichever keeps `damaged()` and `removedHere()` true to their meaning and needs no new store; one place, not both.
3. **F-17's second path** (a deletion made here, then uploaded): if the test shows it leaves no ghost, say so and add nothing.
4. **A fix that turns out many times bigger than the spec suggests** (it needs a new store, or reworks the engine's decision table): leave it out, record why in `docs/superpowers/open-items.md`, carry on.
5. **The web types:** types by hand in the feature's API module; **don't regenerate `web/src/api/schema.d.ts`.**
6. **ADRs:** none expected. If a fix changes a lasting decision, a new record in `docs/adr/` (`template.md`, listed in `docs/adr/README.md`) that supersedes the old one, never an edit; the next free number on `master` that is **not 0026, 0027 or 0034 to 0041** (taken on `release/0.8.0`); 0042 to 0045 are taken.
7. **The Eidolon core's sync part** (`src/engine`, `src/api`, `src/live`) is vendored by the Obsidian plugin: change it here only, and list every changed file of it in the report so the plugin's copy can follow after the release. `src/store` and `src/read` are not vendored.

## Planning

1. Write the plan with `superpowers:writing-plans` as `docs/superpowers/plans/2026-11-28-fixes-0-7-0-pre-5.md` on the branch.
2. It starts with **Task 0: baseline**, about 15 minutes: build in Release, `pnpm -C packages/eidolon-core test`, `pnpm -C web test --run src/offline src/note src/shell sw`, the MarkdownEditor file alone three times (Known state); record the counts.
3. Every task stands alone: exact file paths with line anchors, the exact command for each test step with the expected pass or fail, then a red test, green, and every mutation on its own. No placeholders.
4. The final task repeats: do not merge.
5. Have the plan reviewed by a fresh subagent that gets the spec, this brief and the plan, not your conclusions. Fold in its findings, then commit the plan.

## How to work

- **Subagent-driven** (`superpowers:subagent-driven-development`): a fresh subagent per fault: red test, green, commit locally, then every mutation on its own (break, watch it fail, restore with `git checkout -- <file>`). Then a spec-compliance and code-quality review by a fresh subagent.
- Subagents never merge, push or switch branches. You commit and push.
- **Commit messages** are imperative and free-form, with no Conventional Commits prefix ("Let a note deleted in Kumbu² leave the offline copy"), and end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Stage files by name, never `git add -A`, `git add .` or `commit -a`.
- **Byte preservation:** every frontmatter write keeps every other byte.
- **The full gate**, as CI runs it, once at the end, each line under the lock:
  ```sh
  dotnet restore --locked-mode
  dotnet build --configuration Release --no-restore -nodeReuse:false
  dotnet test --project tests/Kumbu.Core.Tests --configuration Release --no-build
  dotnet test --project tests/Kumbu.Server.Tests --configuration Release --no-build -- --filter-namespace Kumbu.Server.Tests.Api --filter-namespace Kumbu.Server.Tests.Mcp --filter-namespace Kumbu.Server.Tests.Auth --filter-namespace Kumbu.Server.Tests.Net
  dotnet test --project tests/Kumbu.Server.Tests --configuration Release --no-build -- --filter-namespace Kumbu.Server.Tests.Accounts --filter-namespace Kumbu.Server.Tests.Sharing --filter-namespace Kumbu.Server.Tests.Welcome
  dotnet test --project tests/Kumbu.Server.Tests --configuration Release --no-build -- --filter-namespace Kumbu.Server.Tests.Vaults --filter-namespace Kumbu.Server.Tests.Skills --filter-namespace Kumbu.Server.Tests.Search --filter-namespace Kumbu.Server.Tests.Metrics
  dotnet test --project tests/Kumbu.Server.Tests --configuration Release --no-build -- --filter-not-namespace Kumbu.Server.Tests.Api --filter-not-namespace Kumbu.Server.Tests.Mcp --filter-not-namespace Kumbu.Server.Tests.Auth --filter-not-namespace Kumbu.Server.Tests.Net --filter-not-namespace Kumbu.Server.Tests.Accounts --filter-not-namespace Kumbu.Server.Tests.Sharing --filter-not-namespace Kumbu.Server.Tests.Welcome --filter-not-namespace Kumbu.Server.Tests.Vaults --filter-not-namespace Kumbu.Server.Tests.Skills --filter-not-namespace Kumbu.Server.Tests.Search --filter-not-namespace Kumbu.Server.Tests.Metrics
  pnpm -C web install --frozen-lockfile && pnpm -C web test --run && pnpm -C web build
  pnpm -C packages/eidolon-core test && pnpm -C packages/eidolon-core build
  pnpm -C web exec playwright install --with-deps chromium && pnpm -C web test:diagrams && pnpm -C web test:shell
  pnpm -C pdf install --frozen-lockfile --ignore-workspace && pnpm -C pdf test && pnpm -C pdf build
  ```
  The server changes nothing in this run, so the server lines are a regression check only. Then the end-to-end suite from a fresh stack. CI also runs WebDAV's `litmus` and the image build: check them on the pull request with `gh pr checks`; rerun a job that fails once for no reason of the change, and say so.
- **Style:** British English in code, comments, docs, commits and user-visible text; the UI is English. Match the surrounding code: its comment density, naming and idiom. New TypeScript and C# files start with `// SPDX-License-Identifier: AGPL-3.0-or-later`.
- **Names:** no customer or employer anywhere in the repository; use Alice, Bob, Carol, Dana, `Home` and `Work`. The one organisation it may name, where needed, is its owner: Second Circuit – Association for digital freedom of thought.
- **The changelog** of the version is kept by Chris in Kumbu²: write in the report one sentence per fault that changes something for people (F-17, F-18, F-20 do), which he takes over.

## Deciding without Chris

When the spec leaves something open, or something unforeseen comes up, choose the option that satisfies these, in this order:

1. **Breaks nothing.** Existing behaviour, data and interfaces keep working, apart from what the spec changes. No change waiting in a copy is ever lost or uploaded twice. Prefer the reversible change.
2. **True to the spirit of the application.** Campy: plain notes and frontmatter, no new stores. Human-centric. Honest: a button does what it says, nothing is hidden quietly, and what needs a connection says so, dimmed, not hidden.
3. **Opens no new security hole.**
4. **True to the spec.**

If a question can only be answered by changing the spec's scope, don't guess: leave that part out and record it in `docs/superpowers/open-items.md`. Log every decision you made this way in the report and in the pull request's description under **Decisions made without Chris**, with the options you saw and why you chose this one.

## A few things that matter to us

- Please don't merge, tag or deploy, and don't change the version.
- No secrets in logs, assertions or the report.
- **Security boundary:** spec §5. Hard: a change that needs what it marks "not touched" goes back undone.
- **At the end:** a row with the pull request's link in `docs/superpowers/open-items.md`, and A13's wording point (spec §3) as its own row. A hand-test checklist for what a person can see change (numbered steps, where to look, what passes, runnable on staging with a quiet network loss as above; "today", never a date) in the report.

## Out of scope

Spec §3 and §6, in full.

## The report

One pull request, not merged: from `feature/fixes-0-7-0-pre-5` to `master`, titled "Fix what the hand tests of 0.7.0-pre.5 found".

- **Its description:** each fault, what it was and what now passes; the cause of F-20; the decisions made without Chris; ending with the line `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- **Open the pull request before the report commit**, then push the report: a branch tip that is a docs-only commit may run no CI.
- **The report,** `docs/superpowers/overnighter/2026-11-28-fixes-0-7-0-pre-5-report.md`: the environment; Task 0, planned against measured, and the MarkdownEditor test's verdict; each fault with its test, output and mutations; the end-to-end run; the changed files of the Eidolon core's sync part; the decisions made without Chris; deviations and open points; the hand-test checklist; the changelog sentences; the pull request's link.

Never force-push: if something has to come out, use `git revert`.

## When you are done or stuck

Send a short message via `PushNotification` if it's available; otherwise the pull request is the signal. If you get stuck, push what you have, write down in the report where and why, and stop there. A clear account of being stuck is worth more than a guess. Good luck, and thank you!
