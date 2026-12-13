# 0196. Connections deliver capabilities, and each pairing has a server-key and an own-key switch

- **Date:** 2026-12-13
- **Status:** Proposed
- **Decided by:** Chris, with Claude
- **Spec:** [External providers in the admin page](../superpowers/specs/2026-12-13-external-providers-admin-design.md)

Supersedes [0187](0187-each-ai-upstream-has-a-mode-of-its-own-apart-from-the-embeddings.md).

## Context

Providers cover several of the four capabilities (search by meaning, reading aloud, dictation, AI actions): TensorX does
embeddings and LLM. ADR 0187 kept a shared embeddings key out of AI actions with a mode per upstream and a separate AI key,
for LLM only and in `.env`. The admin page needs one model for all four, ready for organisations in 2.0.0.

## Decision

A **connection** is one configured service of a provider type (key or, for an endpoint type, an address); an admin may add
several of one type. For each capability its type can deliver, the connection has two independent switches: **the server
key serves** (off, everyone, or people picked in Admin › Users) and **people's own keys allowed**; and the row may have a
**key of its own**, else it uses the connection's. A person's own key wins over the server's. Voice is two capabilities,
reading aloud and dictation. Every record carries a scope, `instance` until 2.0.0.

## Why

Two axes, who owns the key and what it may do, are the actual question. Independent switches give all four combinations,
including the case behind 0187 (server key for embeddings only, own keys also for LLM), which "ticks per provider plus one
key-for-everyone per capability" could not. A key per row keeps 0187's separate keys, and with them separate limits at the
provider, without a rule in code.

## Consequences

0187's modes map onto the switches: Off = neither, Own = own keys only, Shared = both. Its environment settings were never
released and are removed.
