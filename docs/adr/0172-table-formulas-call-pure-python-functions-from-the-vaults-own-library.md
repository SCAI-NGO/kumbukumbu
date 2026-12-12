# 0172. Table formulas call pure Python functions from the vault's own Library

- **Date:** 2026-12-12
- **Status:** Accepted
- **Decided by:** the maintainer (scope: the vault's own Library, sharing by copying, pure functions), on Claude's proposal (notes as modules, running on render)
- **Spec:** [Library functions](../superpowers/specs/2026-12-12-library-functions-design.md)

## Context

Table formulas speak the Bases language (ADR 0058), which has no place for a rule of one's own, used by many tables. Python runs in the browser for a note's blocks, in a Worker that connects nowhere (ADR 0059). The maintainer weighed a larger design on the same day (Root vaults inheriting through hierarchical groups, organisation-wide function namespaces) and chose the smallest useful one.

## Decision

The notes directly in a vault's `Library/` folder are Python modules, made of their ` ```python ` blocks. Their public top-level functions can be called by name from the table formulas and summaries of the same vault, and from nowhere else: not from another vault, not from a base. A function gets its arguments' values and nothing else: it runs in a Python of its own per vault, in the same Worker sandbox as a block, to which the page answers no `kumbu` bridge call. Because it can read nothing, it runs whenever a note's tables are computed, Read mode included, without a Run button; results are cached by the Library's hash, the function and its arguments. A value that couldn't be computed (pending, too slow, Python off) is never written into a cell. A built-in function wins over a Library function of the same name.

## Why

- **Same vault, sharing by copying:** no one else's code runs in your browser with your tables unless you copied it in, and a copy can't change under you. The maintainer: the Occam's razor solution; the bigger design waits for real need.
- **Notes, not `.py` files:** the web app edits notes, with the Python block editor; it can't edit a `.py`. A note keeps the explanation beside the code, and its blocks run as a notebook to try a function.
- **Pure, so it may run on render:** ADR 0059 makes a block wait for a click because it reads the reader's data through the bridge. A Library function reads nothing and connects nowhere, so the worst a hostile writer can do is spend its time bound or compute a wrong value, which writing the table already allows. Read mode must compute formulas (ADR 0058), so a function that waited for a click would leave a table wrong until someone pressed it.
- **Never write an unavailable value:** ADR 0058 writes an error as an empty cell; a slow phone or a server with Python off must not empty what another device computed.
- **Built-ins win:** a working formula must not change meaning because someone added a Library note.

## Consequences

- Postponed by the maintainer on 2026-12-12: not built in 1.1.0, for 2.0.0 or later.

- Blocks still run only on a click (ADR 0059 stands); Library functions are the one kind of Python that runs on its own, and only without the bridge.
- The engine stays synchronous: a missing result is *unavailable* for a pass, the calls go as one batch, and the pass runs again (at most 16 passes).
- Agents don't run Library functions; they read the values a person's device wrote.
- A shared vault's Library is code every member's browser runs; the sandbox and the time bound carry that, and the security audit covers it.
- Functions from other vaults, if they come, are a new record that builds on ADR 0173's reserved `::`.
