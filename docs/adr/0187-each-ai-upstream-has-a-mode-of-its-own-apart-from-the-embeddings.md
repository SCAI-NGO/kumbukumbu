# 0187. Each AI upstream has a mode of its own, apart from the embeddings

- **Date:** 2026-12-12
- **Status:** Superseded by [0196](0196-connections-deliver-capabilities-and-each-pairing-has-a-server-key-and-an-own-key-switch.md)
- **Decided by:** Chris, with Claude
- **Spec:** [More AI providers](../superpowers/specs/2026-12-12-more-ai-providers-design.md)

## Context

An operator may share a provider such as TensorX with everyone for search by meaning, paying for the embeddings. LLM calls
through the same provider cost far more. Sharing one must not quietly share the other, and an operator needs a way to
keep an upstream out of AI actions altogether.

## Decision

Each upstream has a mode for AI actions, `Kumbu:AiActions:Upstreams:<id>:Mode`, set apart from the embeddings' settings:

- `Own` (default): each person adds their own key.
- `Shared`: the operator's key for AI actions (`…:Key` or `…:KeyFile`) serves everyone; a person's own key, if they add
  one, is used instead.
- `Off`: not offered, not even with a person's own key.

An embeddings key is never used for AI actions. A key is accepted only with `Shared`, and `Shared` refuses to start
without one.

## Why

Cost and consent: what the operator pays for is named once per capability, never inferred from another. `Off` is the
explicit counterpart, so an operator can rule an upstream out rather than merely not share it.

## Consequences

A shared upstream shows as connected for everyone, without a key's last four characters. A per-person allowance for
shared upstreams is open (spec §2.4).
