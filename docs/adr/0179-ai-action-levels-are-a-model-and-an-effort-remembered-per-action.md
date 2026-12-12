# 0179. AI action levels are a model and an effort, remembered per action

- **Date:** 2026-12-12
- **Status:** Proposed; superseded in part by [0185](0185-a-level-is-auto-by-score-or-pinned.md)
- **Decided by:** Chris, with Claude
- **Spec:** [AI actions, block 1](../superpowers/specs/2026-12-12-ai-actions-design.md)

## Context

People should not choose a model before every run, yet a result sometimes wants a stronger or cheaper one.

## Decision

Three levels, Quick / Balanced / Thorough, each a `provider/model` and an effort (defaults: Claude Haiku 5.5 low, Claude
Sonnet 5.5 medium, Claude Opus 5.5 high). Each action has a default level; Kumbu² remembers per person and per action the
level last used, server-side. Thinking stays on; effort is the control.

## Why

A level is a correction after seeing a result (Run again), not a choice before it. Names that don't collide with
effort's low/medium/high. Thinking can't be turned off on Opus 5.5 and Sonnet 5.5, effort works on all three.
Storing `provider/model` lets a second provider's models fit without a migration.

## Consequences

Which model is Quick when someone has two providers is open and gets its own design round.
