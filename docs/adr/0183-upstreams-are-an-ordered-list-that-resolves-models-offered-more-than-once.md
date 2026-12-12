# 0183. Upstreams are an ordered list that resolves models offered more than once

- **Date:** 2026-12-12
- **Status:** Proposed
- **Decided by:** Chris, with Claude
- **Spec:** [More AI providers](../superpowers/specs/2026-12-12-more-ai-providers-design.md)

## Context

The same model is often offered by several upstreams (Claude by Anthropic, Nano-GPT and OpenRouter).

## Decision

A person's connected upstreams are one list they order and switch on or off. A model offered by several is taken from
the first in the order. The order is per person and holds in every vault. Base URLs of named upstreams are fixed in code.

## Why

One simple rule the person controls, instead of per-model routing settings. Rejected: cheapest-first (prices change and
aren't known), per-model choice (too much to set up).

## Consequences

Moving an upstream up moves every model it shares with those below it.
