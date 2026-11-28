# Overnighter brief: the fixes of 0.7.0-pre.5's hand tests, round 2

Hi, thank you for taking this one on! Kumbu² is a Markdown second brain served over MCP, written in C# (.NET 10) with a React/Vite web app, a TypeScript data layer for the browser (`packages/eidolon-core`) and a Node PDF sidecar, on MongoDB. 0.7.0 brings an offline mode: the web app keeps chosen vaults sealed in the browser and syncs them back. Today's hand tests of `v0.7.0-pre.5` found faults in it; a first run fixed four of them (pull request #354, open, not merged). This second run fixes what was found after it started, stacked on the first, so that `v0.7.0-pre.6` can be the release candidate.

It is a small run: three faults of the offline start and sign-in, and one point of the security review. Fixes that are right and proven count for more than many. A fix that can't pass its review is dropped and reported, and that is a fine outcome.

Nobody is available to answer questions during this run, and that is intended: Chris has reviewed and approved both specs, decisions included. Everything after them is yours, from the plan to the pull requests. The decision rules below tell you how to settle what the specs leave open.

## Two repositories, and what goes where

The repository you start in (`SCAI-NGO/kumbukumbu`) is **public**. The security point's details live in the **private** repository `SCAI-NGO/kumbukumbu-security`. None of them may reach the public repository before the release: no branch name, commit message, test name, comment, plan, report or pull request. This brief is public too, so it names the point by its id only (S7-23). **Never pair the id with a file, feature or pull request in anything public**, not even in a log line.

- **Public, branch `feature/fixes-0-7-0-pre-5-round-2`** (on `feature/fixes-0-7-0-pre-5`, the first round's branch): the code of every item, each with a behaviour test worded as what the code must do, never how it could be abused, under a neutral commit message; the public report; one pull request **into `feature/fixes-0-7-0-pre-5`** (stacked on #354).
- **Private, branch `fixes/0-7-0-pre-5-round-2`** (on `fixes/0-7-0-follow-ups`, private pull request #16, open): the plan; S7-23's record in `audits/2026-11-26-0.7.0.md`; its proof; one pull request into `fixes/0-7-0-follow-ups`.

## What to read, in this order

1. This brief.
2. **The public spec:** `docs/superpowers/specs/2026-11-28-fixes-0-7-0-pre-5-round-2-design.md`. Approved; please don't edit it.
3. **The private spec:** `specs/2026-11-28-0.7.0-pre-5-round-2-design.md` on the private `fixes/0-7-0-pre-5-round-2`. Approved; please don't edit it. Its §1 policy builds on `specs/2026-11-26-0.7.0-fixes-design.md` §1.
4. **The first round:** its spec `docs/superpowers/specs/2026-11-28-fixes-0-7-0-pre-5-design.md` and report `docs/superpowers/overnighter/2026-11-28-fixes-0-7-0-pre-5-report.md` (F-20's fix is where F-22 starts: `useKeptWritable`, `useLevel`; the environment and gates as they ran today); its brief, `docs/superpowers/overnighter/2026-11-28-fixes-0-7-0-pre-5-brief.md`, for the environment's details below.
5. **The private findings file:** `audits/2026-11-26-0.7.0.md`, its "Summary" and the sections on S7-xx, for the record's shape and the severity scale.
6. The design the items touch: `docs/superpowers/specs/2026-11-22-offline-mode-design.md` (§3, §3a), the ADRs in `docs/adr/`, `docs/security-architecture.md`.

## Where you run

- **The branches.**
  - The session starts on the public repository's default branch, so first run `git fetch origin feature/fixes-0-7-0-pre-5-round-2 && git checkout feature/fixes-0-7-0-pre-5-round-2`.
  - The private repository is set up as a second repository of the session. If it isn't beside the first one, clone it (`git clone https://github.com/SCAI-NGO/kumbukumbu-security`) and check out `fixes/0-7-0-pre-5-round-2` there.
  - **Push only to `feature/fixes-0-7-0-pre-5-round-2` (public) and `fixes/0-7-0-pre-5-round-2` (private).** Nothing to the first round's branch, `master` or any other.
  - The first round's branch may still get a commit (a CI rerun note) while you run. If it does, don't merge it in; say so in the report.
- **Time:** have both pull requests and the reports pushed by **2026-11-29 06:00 UTC**. **No new item after 04:00 UTC**: then the final gate, the end-to-end run, the reports and the pull requests.
- **Tools, Docker and MongoDB, the test commands, the end-to-end suite:** exactly as the first round's brief says (`docs/superpowers/overnighter/2026-11-28-fixes-0-7-0-pre-5-brief.md`, "Where you run"), every line of it except its branch, push-only and time lines, which this brief replaces: the environment variables and `-nodeReuse:false`, Node 26 from `/opt/node26`, pnpm 10.32.1, `pnpm -C web install --frozen-lockfile` after any checkout, the MongoDB container with the capped log, **one heavy run at a time under `flock -o /tmp/heavy.lock timeout 20m`**, the test commands per class and file, the end-to-end command (never `E2E_SEARCH=1`, `pnpm e2e:0.7.0` or `:tensorx`), traces of failing tests kept, `shot()`'s PNGs restored, the clock faked in 2037, never a real host. **Adding a dependency to the project is not allowed.**
- **Offline end-to-end tests** use a **quiet** network loss (`context.route('**/*', r => r.abort('internetdisconnected'))`, then `unrouteAll`; no `setOffline`), tagged `@offline`, with a title that says what the app does. The first round's `quietNetwork` helper in `web/e2e/offline/gaps.spec.ts` is there to reuse. F-22 needs a narrow viewport (the phone's vault overview).
- **S7-23's proof** runs against a server you start yourself in the session, never staging.
- If superpowers skills aren't available, emulate subagent-driven work with the plain Agent tool and say so in the report.

## Known state

- The first round's tip `2a1156d` (#354). Its CI: every job green except **build (accounts)** on `2a1156d`, which failed on `Sharing.MembershipApiTests.Last_use_is_the_use_on_this_vault_not_the_keys_global_one` (Expected 1, Actual 0) and was green one commit earlier; it is listed as flaky in `docs/superpowers/open-items.md` since 2026-11-07: run it alone three times in Task 0 and keep it green.
- The first round's report names its own flaky tests and open points; they hold here too.
- `docs/superpowers/open-items.md` is the open-items file.

## The Factory board

If the connector `Kumbu_Factory` is there: read its rules (`sh board /Factory`), add a card in `Running` titled "Fixes 0.7.0-pre.5, round 2" with the public branch, this brief's path, the session's link, a `## Steps` checklist ("Task 0", "F-21", "F-22", "Start screen", "Security point", "End-to-end suite", "Reports and pull requests") and a `## Log`, a line at least every hour, **never a detail of the security point**. At the end, move it to Done with the public pull request's link. If it isn't there, say so in the report and carry on.

## Open points for the run

All of these are yours to **decide**: settle each with the rules below and log it in the report.

1. **The private repository is unreachable.** Then do the public items only, and say so in the public report and pull request, with the id only.
2. **The order:** S7-23 in the order its private spec gives; then F-21 (core, small), F-22, the start screen. At most two implementers at a time in separate worktrees, cherry-picked one at a time after their review; F-22 and the start screen both touch the web shell, so one after the other.
3. **F-22's fields:** where a screen needs a field of the vault list the copy doesn't hold (owner, members, counts, embeddings), it shows nothing for it; never a guess. If a screen can't be made to work without such a field, leave that screen as it is and record it.
4. **S7-23's open choices:** see the private spec.
5. **A fix that turns out many times bigger than its spec suggests:** leave it out, record why (public items in `docs/superpowers/open-items.md`, S7-23 in the private file's "Open for Chris"), carry on.
6. **The web types:** types by hand in the feature's API module; **don't regenerate `web/src/api/schema.d.ts`.**
7. **ADRs:** none expected. If a fix changes a lasting decision, a new record in `docs/adr/` (`template.md`, listed in `docs/adr/README.md`), never an edit; the next free number on the first round's branch that is **not 0026, 0027 or 0034 to 0041** (taken on `release/0.8.0`); 0042 to 0045 are taken. A record about S7-23 waits for the release: write it in the private repository and say so.
8. **The Eidolon core's sync part** (`src/engine`, `src/api`, `src/live`) is vendored by the Obsidian plugin: change it here only, and list every changed file of it in the report. `src/mode`, `src/store` and `src/read` are not vendored.

## Planning

1. Write the plan with `superpowers:writing-plans` **in the private repository**, as `plans/2026-11-28-0.7.0-pre-5-round-2.md` on `fixes/0-7-0-pre-5-round-2`. It names S7-23, so it must not be in the public repository.
2. It starts with **Task 0: baseline**, about 15 minutes: build in Release, `pnpm -C packages/eidolon-core test`, `pnpm -C web test --run src/offline src/shell src/api src/routes`, the server test classes the private spec names, and the flaky `MembershipApiTests` class alone three times; record the counts.
3. Every task stands alone: exact file paths with line anchors, the exact command for each test step with the expected pass or fail, then a red test, green, and every mutation on its own. No placeholders.
4. The final task repeats: do not merge.
5. Have the plan reviewed by a fresh subagent that gets both specs, this brief and the plan, not your conclusions. Fold in its findings, then commit the plan to the private branch.

## How to work

- **Subagent-driven** (`superpowers:subagent-driven-development`): a fresh subagent per item: red test, green, commit locally, then every mutation on its own (break, watch it fail, restore with `git checkout -- <file>`). Then a spec-compliance and code-quality review by a fresh subagent, and for S7-23 the fix review of the private spec's policy, which also checks the public commit messages and test names against the publication rule.
- Subagents never merge, push or switch branches. You commit and push.
- **Commit messages** are imperative and free-form, with no Conventional Commits prefix, and end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. **On the public branch, S7-23's commits carry no id, no "security"**: a subject that says what the code now does, in neutral words, and a body that says no more than the subject.
- **Keep the public tree clean.** Confidential notes and the proof live in the private clone or a scratch copy outside every public worktree. Stage files by name, never `git add -A`, `git add .` or `commit -a`. Before every public push, `git diff origin/<branch> --stat`. **Before anything public is pushed at the end** (report, pull request description, `open-items.md`): a fresh reviewer gets the public texts and the private record's summary and checks that nothing points to the confidential point.
- **The full gate**, as CI runs it, once at the end: the command block in the first round's brief ("How to work"), the commands only (its sentence that the server changes nothing doesn't hold here), each line under the lock. Then the end-to-end suite from a fresh stack. CI also runs WebDAV's `litmus` and the image build: check them on the pull request with `gh pr checks`; rerun a job that fails once for no reason of the change, and say so. A stacked pull request runs CI too: if it doesn't, say so.
- **Style:** British English in code, comments, docs, commits and user-visible text; the UI is English. Match the surrounding code: its comment density, naming and idiom. New TypeScript and C# files start with `// SPDX-License-Identifier: AGPL-3.0-or-later`.
- **Names:** no customer or employer anywhere in the repository; use Alice, Bob, Carol, Dana, `Home` and `Work`. The one organisation it may name, where needed, is its owner: Second Circuit – Association for digital freedom of thought.
- **The changelog** of the version is kept by Chris in Kumbu²: write in the public report one sentence per item that changes something for people (F-21, F-22, the start screen do; S7-23 in neutral words only), which he takes over.

## Deciding without Chris

When a spec leaves something open, or something unforeseen comes up, choose the option that satisfies these, in this order:

1. **Breaks nothing.** Existing behaviour, data and interfaces keep working, apart from what the specs change. No change waiting in a copy is ever lost or uploaded twice. Prefer the reversible change.
2. **Gives nothing away.** Nothing about an unreleased weakness on a public branch.
3. **True to the spirit of the application.** Campy: plain notes and frontmatter, no new stores. Human-centric. Honest: a button does what it says, nothing is hidden quietly, and what needs a connection says so, dimmed, not hidden.
4. **Opens no new security hole.**
5. **True to the specs.**

If a question can only be answered by changing a spec's scope, don't guess: leave that part out and record it (public in `docs/superpowers/open-items.md`, S7-23 in the private file's "Open for Chris"). Log every decision you made this way in the report and in the pull request's description under **Decisions made without Chris**, with the options you saw and why you chose this one, without any security detail in public.

## A few things that matter to us

- Please don't merge, tag or deploy, and don't change the version.
- No secrets in logs, assertions or the reports.
- **Security boundary:** public spec §4 and private spec §4. Hard: a change that needs what they mark "not touched" goes back undone.
- **At the end:** a row with the public pull request's link in `docs/superpowers/open-items.md`. A hand-test checklist for what a person can see change (numbered steps, where to look, what passes, runnable on staging with a quiet network loss; "today", never a date) in the public report; S7-23's checklist in the private pull request.

## Out of scope

Public spec §5 and private spec §5, in full.

## The report

Two pull requests, neither merged.

1. **Private**, in `SCAI-NGO/kumbukumbu-security`, from `fixes/0-7-0-pre-5-round-2` into **`fixes/0-7-0-follow-ups`**, titled "Round 2 of the 0.7.0-pre.5 fixes": the plan, S7-23's record and rating, its proof before and after, the places marked, what stays open.
2. **Public**, in `SCAI-NGO/kumbukumbu`, from `feature/fixes-0-7-0-pre-5-round-2` into **`feature/fixes-0-7-0-pre-5`**, titled "Fix what the hand tests of 0.7.0-pre.5 found, round 2".
   - **Its description:** each public item, what it was and what now passes; S7-23 by id and done or not only; the decisions made without Chris; ending with the line `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
   - **Open the pull request before the report commit**, then push the report: a branch tip that is a docs-only commit may run no CI.
   - **The report,** `docs/superpowers/overnighter/2026-11-28-fixes-0-7-0-pre-5-round-2-report.md`: the environment; Task 0, planned against measured; each public item with its test, output and mutations; S7-23 by id and state only; the end-to-end run; the changed files of the Eidolon core's sync part; the decisions made without Chris; deviations and open points; the hand-test checklist; the changelog sentences; the pull requests' links (the private one by its URL only).

Never force-push: if something has to come out, use `git revert`.

## When you are done or stuck

Send a short message via `PushNotification` if it's available; otherwise the pull requests are the signal. If you get stuck, push what you have, write down in the report where and why, and stop there. A clear account of being stuck is worth more than a guess. Good luck, and thank you!
