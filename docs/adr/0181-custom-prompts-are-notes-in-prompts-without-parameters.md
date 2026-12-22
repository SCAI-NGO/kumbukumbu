# 0181. Custom prompts are notes in Prompts/, without parameters

- **Date:** 2026-12-12
- **Status:** Proposed; superseded in part by [0213](0213-a-prompt-others-can-change-runs-once-its-exact-text-is-accepted.md) (own vaults only)
- **Decided by:** Chris, with Claude
- **Spec:** [AI actions, block 1](../superpowers/specs/2026-12-12-ai-actions-design.md)

## Context

People want their own actions ("meeting minutes") beside the built-in ones.

## Decision

A custom prompt is a note in `Prompts/` (frontmatter `kumbu-prompt: 1`, `mode`, `level`; body = prompt; file name =
name). No parameter language: a variant is a copy, or an edited prompt run once unsaved. Only prompts from the person's
own vaults are listed; they run on any note the person may run actions on.

## Why

YAGNI and campy: copying a prompt is the parametrisation. Own vaults only, because prompts from shared vaults need a
trust check we don't build in 1.1.0. `kumbu-prompt: 1` leaves room to add keys later.

## Consequences

Prompts from shared vaults come later, with a "last changed by" trust check.
