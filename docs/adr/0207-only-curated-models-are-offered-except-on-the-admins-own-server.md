# 0207. Only curated models are offered, except on the admin's own server

- **Date:** 2026-12-14
- **Status:** Proposed
- **Decided by:** Chris, with Claude
- **Spec:** [More AI providers](../superpowers/specs/2026-12-12-more-ai-providers-design.md)

## Context

[0184](0184-a-shipped-model-registry-with-maker-qualified-ids-scores-and-quirks-as-data.md) listed every model an
upstream offers: what the registry doesn't know became a model of its own with score 0, never picked automatically but
pinnable. A provider such as TensorX offers dozens of such models, and trying the 1.1.0 pre-release, they crowded the
choice and confused more than they helped.

## Decision

A provider's models that the registry doesn't list are not offered at all: not shown, not pinnable, and a pin of one
saved before falls back to Auto. The models of the admin's own server (an Ollama endpoint) stay offered as they are, as
no registry can list them.

## Why

The curated set is the product: each model in it was tried and scored, has its price group and its efforts. An
uncurated model has none of these, so a person picking it gets a model nobody vouched for. Leaving them out keeps the
choice short. The admin's own server is different: the admin chose what runs there, and without its models an endpoint
would serve nothing.

## Consequences

A new model reaches people only with a release that curates it. The registry's mechanical matching still matters: it
maps a provider's name for a curated model to the registry's.
