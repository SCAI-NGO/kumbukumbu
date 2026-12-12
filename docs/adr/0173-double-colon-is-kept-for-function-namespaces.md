# 0173. `::` is kept for function namespaces

- **Date:** 2026-12-12
- **Status:** Accepted
- **Decided by:** the maintainer
- **Spec:** [Library functions](../superpowers/specs/2026-12-12-library-functions-design.md)

## Context

Table formulas call Python functions from the vault's own Library (ADR 0172). The maintainer's deferred design calls a function of another vault through a namespace an organisation's admin sets, stable when a person renames the vault: `SWE_Backend::fn(…)`. That design waits for real need; formulas written until then must not come to mean something else.

## Decision

In the Bases expression language of both engines (eidolon-core's parser and the server's `ExpressionParser`), any use of `::` is a syntax error that says it is kept for functions from other vaults and to copy the function into this vault's Library instead. A conformance case holds both engines to it.

## Why

- `::` is a syntax error today without a message of its own, so reserving it changes no formula that works.
- `::` reads as a namespace in C++, Rust and PHP, and can't be confused with a property (`.`) or a table (`tables.x`), which `SWE_Backend.fn` could.

## Consequences

- Postponed by the maintainer on 2026-12-12: not built in 1.1.0, for 2.0.0 or later.

- When namespaces come, `Namespace::fn` gains its meaning in a new record without breaking anything.
- Two parsers change for a token nothing uses yet; small, and held together by the conformance suite.
