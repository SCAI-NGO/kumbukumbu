# 0076. Embeddings can come from the operator's Ollama, over plain http in its own network

- **Date:** 2026-12-05
- **Status:** Proposed
- **Decided by:** the maintainer
- **Spec:** [Embeddings from the operator's Ollama](../superpowers/specs/2026-12-05-ollama-embeddings-design.md)

## Context

Operators ask for good embeddings that run on their own infrastructure. Qwen3-Embedding, the model we use at TensorX, runs in Ollama. Ollama speaks plain http, and an Ollama in the LAN usually has no key. Until now, external providers had to use https and carry a key, except on loopback (ADR 0010, `docs/security-architecture.md` §5.5).

## Decision

An admin can switch on an Ollama mode with `KUMBU_OLLAMA_URL`, `KUMBU_OLLAMA_MODEL` (`0.6b`, `4b`, `8b`) and an optional `KUMBU_OLLAMA_TOKEN_FILE`. Ollama then becomes the default provider of every vault whose owner never chose one. Only the internal model and Ollama are on offer: other configured providers, TensorX among them, and BYOK are ignored, and vaults that chose one of them follow Ollama.

- **Plain http is allowed** to any host in this mode only. At startup, the server logs a warning for a host that isn't loopback.
- **A bearer token goes only over https**, or to loopback. Otherwise the server refuses to start.
- **Owners can still move a vault back to the internal model**, discreet vaults included, which follow the default like any other vault.

## Why

Ollama is part of the operator's own infrastructure, as the server is: an admin providing embeddings for everyone, as a company does with its own models.

- **The owner's choice stays.** "Err on the side of caution" when it costs nothing: keeping the choice is today's behaviour, and forcing Ollama would need special cases.
- **Plain http in the LAN** is how Ollama is run. Refusing it would push operators into setting up TLS just for this, or into a relay.
- **A token, though, means a relay.** A relay speaks https, and a token over plain http would leak it.
- **Ollama replaces TensorX.** Once the operator provides embeddings for everyone, there is no reason left to send notes to another service.
- **Rejected: loosening http for every provider.** For an internet service such as TensorX, plain http is plainly wrong.

## Consequences

- Note text and search queries of vaults on Ollama can cross the operator's network unencrypted. The README, §5.5 and the startup log say so.
- The http exception is tied to the Ollama mode's settings, so it can't spread to other providers by accident.
- Switching the model re-embeds every vault on Ollama, as any change of model does.
