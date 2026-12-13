# 0199. Models carry hand-assigned price groups, and server keys reach up to one

- **Date:** 2026-12-13
- **Status:** Proposed
- **Decided by:** Chris, with Claude
- **Spec:** [External providers in the admin page](../superpowers/specs/2026-12-13-external-providers-admin-design.md)

## Context

A token budget treats a token of the most expensive model like one of the cheapest. People set their levels themselves,
so a budget alone can't keep the server's keys away from frontier models.

## Decision

Each LLM model in the registry carries a hand-assigned `priceGroup` (almost free, cheap, low, medium, high, frontier); no
prices are stored. The admin sets the highest group the server's keys reach; Auto picks only within it on a server key, a
pin above it is greyed with the reason, and own keys reach every group. A model without a group never runs on a server
key; models of the admin's own endpoints always may.

## Why

Groups are static enough to curate by hand with a narrow model set, and need no price upkeep. Groups computed from prices
were rejected for the same reason as budgets in money.

## Consequences

Curation adds one field per model. The page lists each group's models so a limit names what it means.
