# 0079. Keep output's end marker names the time of its run

- **Date:** 2026-12-06
- **Status:** Accepted
- **Decided by:** Chris (the maintainer), with Claude
- **Spec:** `docs/superpowers/specs/2026-12-06-python-read-mode-design.md` §3

## Context

Keep output (ADR 0059) writes a block's output into the note and ends it with `<!-- end of output -->`, so a second keep knows where to stop. Read mode is to show when a kept output was made, next to it, and the note is the only place that can say so for every reader and agent.

## Decision

The marker carries the time the run ended, in UTC to the second: `<!-- end of output, ran 2026-12-06T23:05:41Z -->`. A marker without it stays valid: it still ends the output, and the output shows without a time.

## Why

The marker is already ours, already a line nobody reads, and already the end a keep looks for; putting the time there adds no line and no second thing to keep in step. The fence's info string (` ```output 2026-… `) was the other option: other renderers would show it, and a hand-edited fence would lose it. The file's modification time says when the note last changed, not when the block ran.

## Consequences

A keep now changes the marker line every time, so two keeps of the same output differ in one line. Everything that finds the marker reads both forms (`endMarker` in `web/src/python/keepOutput.ts`); the skill `write-data-science-query` describes both.
