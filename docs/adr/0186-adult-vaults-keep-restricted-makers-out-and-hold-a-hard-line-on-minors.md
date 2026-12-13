# 0186. Adult vaults keep restricted makers out and hold a hard line on minors

- **Date:** 2026-12-12
- **Status:** Proposed
- **Decided by:** Chris, with Claude
- **Spec:** [More AI providers](../superpowers/specs/2026-12-12-more-ai-providers-design.md)

## Context

Some people write explicit adult content. Some model makers' usage policies forbid it, and accounts can be closed over
it, whichever upstream resells the model.

## Decision

An instance switch `KUMBU_ADULT_MODE`, on by default. The owner marks a vault adult, for all its members. In an adult
vault every call gets an adult preamble (work with the content as written, no toning down or moralising) that includes a
hard line, not configurable: no sexual content involving minors or anyone described as a child, whatever age is
claimed; such a note gets a one-line refusal. Models by restricted makers (`anthropic`, `openai`) are never used there,
through any upstream. With the switch off, marked vaults have no AI actions. Not for AI wins over adult.

## Why

User protection: Kumbu² takes the care that a person's account isn't lost over a note. The mark describes content, so
it is the owner's and holds for everyone. The hard line is a limit, not a premise.

## Consequences

An adult vault with only Anthropic connected has no AI actions until an allowed upstream is added; the actions say so.
