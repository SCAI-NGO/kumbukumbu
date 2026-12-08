# 0144. A vault can be marked Not for AI, as advice that warns

- **Date:** 2026-12-08
- **Status:** Accepted
- **Decided by:** Chris
- **Spec:** [Not for AI](../superpowers/specs/2026-12-08-not-for-ai-design.md)

## Context

People keep vaults they don't want an AI to read. Access is given per vault, but nothing marks a vault as off limits
for AI in a way agents, owners and members all see, and the AI actions of 1.1.0 will send note text to language models.

## Decision

A vault can be marked Not for AI by its owner, for everyone (in the vault's sealed meta; agents see it in `ls /` and
the server instructions), and by a member, for herself (a sealed list on her user document, resealed with her user
key). The marks add up. They warn, in the warning colour, wherever an agent is given the vault and where an external
embedding provider is chosen for it; they lock nobody out. Only the built-in AI actions (1.1.0) will refuse a marked
vault.

## Why

A hard lock-out would clash with real needs (an agent for a shared vault, embeddings at an external provider) and
promise more than it can keep: whoever reads the vault can copy it. Advice that agents see and people are warned about
is honest and still effective with agents that follow their instructions. The member's own mark is sealed under her
user key like the discreet vaults, so the server can't tell, at rest, which shared vaults she keeps from AI; the price is
that her agents can't see it, only her own web app warns.

## Consequences

`VaultMeta` gains `NotForAi`, the user document `notForAiVaults`; user-key rotation reseals the list. Every place that
gives an agent a vault, or sends its text out, has to show the warning. The AI actions must check both marks.
