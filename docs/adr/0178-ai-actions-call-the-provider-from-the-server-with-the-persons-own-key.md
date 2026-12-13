# 0178. AI actions call the provider from the server, with the person's own key

- **Date:** 2026-12-12
- **Status:** Proposed
- **Decided by:** Chris, with Claude
- **Spec:** [AI actions, block 1](../superpowers/specs/2026-12-12-ai-actions-design.md)

## Context

AI actions send a note to a language model and show the answer as a proposal. The key must not reach the browser, Not
for AI must hold whatever a client does, and more providers follow Claude.

## Decision

The server makes every call, with the key of the person who runs the action, sealed on their user document under the
user key like the TensorX and ElevenLabs keys, and streams the answer to the browser as NDJSON. Providers sit behind one
interface (`ILlmProvider`), each with a curated model list in the code and one fixed host; 1.1.0 offers Anthropic only.
The key is added in Settings › External › LLM with Add provider. No refusal fallback to another model.

## Why

Server-side keeps the key write-only and the CSP unchanged, and lets the server read the note itself, so Not for AI and
access are checked on what is actually sent. One interface with curated models makes a second provider curation, not a
rewrite. Fixed hosts keep ADR 0060's promise: no one can point the server at a host of their choosing. Rejected: calls
from the browser (key in the browser, CSP widened), an operator key (2.0.0, needs quotas), a floating "latest" model
(Anthropic has none, and a new model needs its quirks checked).

## Consequences

Every new model is a code change, on purpose. Every new provider adds a host to the server's outbound reach and to
`security-architecture.md`. The operator can read the keys as they can the other sealed service keys.
