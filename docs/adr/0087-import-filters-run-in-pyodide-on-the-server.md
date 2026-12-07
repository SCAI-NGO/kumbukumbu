# 0087. Import filters run in Pyodide on the server, one Deno process per run

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** the maintainer, on Claude's proposal
- **Spec:** [Import filters](../superpowers/specs/2026-12-07-import-filters-design.md)

## Context

Agents fetch data with `curl` on the server, and a source can bring 100,000 rows where a dozen matter. A filter, a Python script in the vault, should thin the data before it is written, without the model seeing it, and work the same on files already in the vault. Python so far runs only in the browser (ADR 0059), and the server has no sandbox for code people write.

## Decision

A filter runs on the server in Pyodide (the version the web app pins) under Deno, in a new process per run, with no permission but reading Pyodide's folder: no network, no writes, no environment, no subprocess, no FFI. The process gets an empty environment, its job on stdin and a time and memory limit, and is killed past either. The feature is off unless the operator sets `KUMBU_FILTERS=true`.

## Why

- **The same engine as the note's Python:** a filter tried in a block runs unchanged in `curl`, with numpy, pandas and scipy, which 100,000 rows need.
- **Not CPython for WASI in the .NET process (Wasmtime):** the tightest box, but the standard library only, so filters would be slow and different from the blocks.
- **Not in the browser only:** an agent's `curl` runs on the server with nobody's browser open, so the data would land unfiltered.
- **A process per run:** nothing of one person's run is left for the next, and killing it ends any loop. Starting Pyodide costs 2 to 4 s, acceptable next to a fetch.
- **Deno, not Node:** Node calls its permission model a seat belt against mistakes, not a sandbox; Deno's permissions are meant to confine code, and it counts them as one layer among several, which the others here (WebAssembly, an empty environment, a process of its own, limits) add to.

## Consequences

- The image carries Deno (about 95 MB) and a second copy of Pyodide's files with scipy (about 35 MB).
- A Deno or V8 escape would run as the server's user: it finds no secret in the environment, but could read the server's disk and connect out. That is why it is off by default. Before strangers share a server (the hosted release), a VM or gVisor boundary goes around the runner.
- Deno joins Dependabot's image updates; its version moves with security fixes.
- Filters read only their input; reading other notes or queries from a filter would need a bridge like the browser's and a decision of its own.
