# 0185. A level is Auto by score, or pinned

- **Date:** 2026-12-12
- **Status:** Proposed
- **Decided by:** Chris, with Claude
- **Spec:** [More AI providers](../superpowers/specs/2026-12-12-more-ai-providers-design.md)

## Context

ADR 0179 fixed each level to a model and an effort. With several upstreams the right model depends on what the person
has connected.

## Decision

Supersedes 0179 in part (the levels' contents; the names and the remembered level per action stay). A level is **Auto**
(the highest score for it among the allowed candidates, ties by upstream order) or **pinned** to a model and an effort.
Pins live in the person's base configuration and, per vault, in a personal override (Inherit, Auto or a pin). The adult
filter runs first. The operator's level defaults go: the registry is the one place for defaults.

## Why

Sensible levels without setting anything up, and every automatic choice can be overridden. Personal overrides, because
another member's providers and keys are theirs.

## Consequences

Changing scores in a release changes what Auto picks for everyone who didn't pin.
