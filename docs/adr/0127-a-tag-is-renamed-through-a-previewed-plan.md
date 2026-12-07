# 0127. A tag is renamed through a previewed plan

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris picked U6 for Run 1; Claude settled the details
- **Spec:** [2026-12-07-teamwork-design.md](../superpowers/specs/2026-12-07-teamwork-design.md) §3

## Context

Tags drift: `#projekt` and `#project`, a nested tree that grew the wrong way. Find and replace can't do it safely: it would also change `#project` inside code, a word in a sentence, or miss the frontmatter's list.

## Decision

Rename tag… rewrites a tag and every tag nested below it, in the text as `TagReader` reads tags and in the frontmatter's `tags`, in one vault or folder, ignoring case as Obsidian does. Renaming into an existing tag merges them, a frontmatter list keeping each tag once. It works like find and replace: a preview of every line, a plan kept an hour for the caller's account, an apply that refuses when a note changed since, written in one batch under the caller's changeset.

## Why

- **The reader's rules, not a regex.** Only what Kumbu² counts as a tag is renamed, so the tag list and the rename agree.
- **The replace plan's shape.** People know its preview and its conflict answer already; it keeps big renames reviewable and safe against a race.
- **One changeset.** It shows as one row in Activity and can be reverted in one step (ADR 0126).

## Consequences

- One vault at a time: a tag used in several vaults is renamed in each.
- Board.md is left out below maintain and named, as find and replace does.
