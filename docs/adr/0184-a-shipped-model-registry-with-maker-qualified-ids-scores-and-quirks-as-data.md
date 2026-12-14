# 0184. A shipped model registry with maker-qualified ids, scores and quirks as data

- **Date:** 2026-12-12
- **Status:** Superseded in part by [0207](0207-only-curated-models-are-offered-except-on-the-admins-own-server.md)
- **Decided by:** Chris, with Claude
- **Spec:** [More AI providers](../superpowers/specs/2026-12-12-more-ai-providers-design.md)

## Context

Upstreams name models differently, models have oddities, and the adult rule needs to know who made a model.

## Decision

`models.json`, shipped and maintained in the repository: a canonical id with the maker in it, the maker, aliases per
upstream, kind, scores per level (0–10), efforts with defaults per level, quirks (`preamble`, `stripThink`,
`languageGuard`) and whether its weights are open; beside them the makers restricted in adult vaults. Upstream model
lists are matched to it by alias, then mechanically; unmatched models get score 0 and are never picked automatically.

## Why

Quirks as data keep code free of per-model branches; a maker-qualified id recognises the same model anywhere, which the
adult rule needs. Curation is a pull request to one file.

## Consequences

Each release carries the current scores; a model nobody scored stays pinnable but never automatic.
