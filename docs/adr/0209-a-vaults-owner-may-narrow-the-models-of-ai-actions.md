# 0209. A vault's owner may narrow the models of AI actions

- **Date:** 2026-12-22
- **Status:** Proposed
- **Decided by:** Chris (the policy, that it only narrows and binds everyone); the details with Claude
- **Spec:** [AI actions, deepened](../superpowers/specs/2026-12-22-ai-actions-deepened-design.md) §4

## Context

In a shared vault every member runs AI actions through providers of their own choice. An owner may have to say where the
vault's text may go: European providers only, or this server's own models. Adult mode (ADR 0186) already keeps makers out
of a vault, by a list in the code.

## Decision

The owner may set, sealed in the vault's meta, which providers and which model makers AI actions may use there: two lists of
what is allowed, each optional, neither ever empty. It binds everyone, own keys included. The level resolver applies it
as a second filter beside the adult one, before pins; what runs is what the server, adult mode, the policy and the
person all allow. A saved prompt brings its own vault's policy and adult mark with it. Where nothing is left, the run is refused with the
policy as its reason. Once makers are limited, a model by an unknown maker is out.

## Why

Lists of what is allowed fail closed: a provider added later stays out until the owner lets it in. One resolver for all
rules, because a second check elsewhere would drift from it. Only narrowing, so no owner can loosen the server's or
adult mode's rules.

## Consequences

A member whose providers are all ruled out has no AI actions in that vault, and is told why. The policy governs AI
actions, not what agents or semantic search send; the setting says so.
