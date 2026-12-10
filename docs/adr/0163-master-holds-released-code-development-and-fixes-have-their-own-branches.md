# 0163. `master` holds released code; development and fixes have branches of their own

- **Date:** 2026-12-10
- **Status:** Accepted
- **Decided by:** Chris, with Claude
- **Spec:** none; this record is the branch model

## Context

Until 1.0.0, `master` was the next version in progress. Every pull request went there, pre-releases were tagged on it, and `maintenance/X.Y` was cut from it after a release, for fixes nobody had needed so far. From 1.0.0 on, people install Kumbu² from a clone (`AGENTIC-INSTALL.md` sends agents to the newest release tag, but a person may well pull `master`), and work on 1.1.0 starts while 1.0.0 is still being tested and fixed. Both need a `master` that holds what was released and audited, and somewhere else for the next version.

## Decision

From the 1.0.0 release (2026-12-13) on:

| Branch | Role |
|---|---|
| `master` | Released, audited code, kept equal to the current `maintenance/X.Y`. Stays GitHub's default branch. |
| `maintenance/X.Y` | The released line. Changes come in only by pull request from `fixes/X.Y.Z`. Branches are cut from it, never committed to directly. |
| `fixes/X.Y.Z` | The next patch release of a released version, e.g. `fixes/1.0.1`: its fix pull requests land here. |
| `development/X.Y.Z` | The next minor or major version, e.g. `development/1.1.0`: every other pull request lands here. |

- **Pull requests of threads, agents and Dependabot target `development/X.Y.Z`**, never `master`. Topic pull requests are squash-merged as before.
- **Between the long-lived branches, merge commits, never squash:** `fixes/X.Y.Z` → `maintenance/X.Y` → `master` (the sync), the forward merge into `development/X.Y.Z`, and `development/X.Y.Z` → `master` at its release. A squash there would leave the branches with different histories, and every later merge would meet its own changes again as conflicts.
- **Every fix goes forward:** once `fixes/X.Y.Z` is merged into `maintenance/X.Y`, it is merged into the current `development/…` too, so an old bug can't come back with the next version. The version files (`version.txt`, the project file, `web/package.json`) conflict there each time; the development branch's side wins.
- **A patch release** (1.0.1): the release pull request (versions and `CHANGELOG.md`) goes into `fixes/1.0.1`; then `fixes/1.0.1` → `maintenance/1.0`, the tag `v1.0.1` on that merge commit, `maintenance/1.0` → `master`, and `fixes/1.0.1` forward into `development/1.1.0`.
- **A minor or major release** (1.1.0): the release pull request goes into `development/1.1.0`; then `development/1.1.0` → `master`, the tag `v1.1.0` on that merge commit, and `maintenance/1.1` and `development/1.2.0` (or whatever comes next) cut from it. The previous maintenance branch goes on the maintainer's yes.
- **Pre-releases** are tagged on the branch they try: `v1.1.0-pre.N` on `development/1.1.0`, `v1.0.1-pre.N` on `fixes/1.0.1`.
- **Moving image tags follow the version, not the order of tags:** `:latest` and `:X` move only to the highest stable version there is, `:prerelease` only to the highest version of all, a pre-release below its release. So `v1.0.1` after `v1.1.0` gets `:1.0.1` and `:1.0` but leaves `:latest`, `:1` and `:prerelease` where they are; a server for 1.0 follows `:1.0`.
- **Tags are set and pushed by the maintainer** (annotated, as before); cloud sessions can't push tags, so agents hand over the exact command.
- **Until the 1.0.0 release** `master` is still 1.0.0 in progress: its fixes land on `master` as before, and `master` is merged into `development/1.1.0` after them and at the release. `maintenance/1.0` is cut from `v1.0.0`.

## Why

- `master` is what people and agents get without asking for a branch, so it should be what was released and audited, never work in progress.
- A branch per stream keeps 1.0.x fixes and 1.1.0 work apart while both run, and says by its name where a pull request belongs.
- `master` stays the default branch rather than `development/…`: it doesn't have to move each release, links and clones keep working, and the default is the safe choice.
- Squash for topics and merge commits between long-lived branches is the usual split: readable history per change, and branches that can be merged again and again.
- `:latest` by highest version rather than by the newest tag: with real patch releases of an older line, "newest tag" would roll production servers back.
- Rejected: a single `master` with release branches cut late. It keeps work in progress on the default branch, which is what the model sets out to end.

## Consequences

- `master` changes only at releases and fix syncs. Development pushes no longer build `:master` images; a development build is tried through a pre-release tag (and `:prerelease` on staging).
- **Protection is needed, and is the maintainer's to set** on GitHub: `master` and `maintenance/*` merge only by pull request and can't be deleted or force-pushed, and `development/*` can't be deleted either. The repository deletes a head branch after its merge, so without protection merging `maintenance/1.0` into `master` or `development/1.1.0` into `master` would delete the branch it came from.
- Dependabot reads its configuration from the default branch only, so `.github/dependabot.yml` on `master` names the current `development/…` as `target-branch`. It moves to the next one in the minor release's pull request: the one change of `master` that is about the next version.
- Every forward merge is one more pull request, and the version files conflict in it each time.
- The site (`pages.yml`) still deploys from `master`, so it shows what was released; the next version's site changes wait for its release.
- CLAUDE.md and the README's "Images and releases" describe the model; this record supersedes the "Maintenance branches" paragraph of the release process in the maintainer's notes.
