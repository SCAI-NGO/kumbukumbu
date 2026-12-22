# 0198. Budgets are per capability, in its own unit, for the server's keys only

- **Date:** 2026-12-13
- **Status:** Superseded in part by [0215](0215-semantic-search-on-a-server-key-has-a-rate-and-its-budgets-may-pause-indexing.md)
- **Decided by:** Chris, with Claude
- **Spec:** [External providers in the admin page](../superpowers/specs/2026-12-13-external-providers-admin-design.md)

## Context

The open question of 0187 (an allowance for shared upstreams) and the admin page need a way to cap what the server's keys
cost. Voice already counts characters and seconds per person and UTC month.

## Decision

Each capability has a monthly budget **per person** and for **everyone together**, in its own unit (tokens for LLM and
embeddings, characters for reading aloud, minutes for dictation), across all connections. Only the server's keys count;
own keys are never limited. Embeddings default to no limit, and their limits are warning thresholds, not stops. Kumbu² shows no money anywhere. Per-person exceptions live in Admin › Users.

## Why

An organisation thinks "this much speech per person, wherever it runs", not per provider. Money was rejected: it needs
maintained prices, and a figure that turned out wrong is a liability. A hard stop on embeddings would switch search off
for everyone, worse than the bill it saves.

## Consequences

Usage is counted per person, capability and month on the server; for embeddings it is charged to the vault's owner, who
chose the provider. Refusals say when the budget renews and point to the person's own key.
