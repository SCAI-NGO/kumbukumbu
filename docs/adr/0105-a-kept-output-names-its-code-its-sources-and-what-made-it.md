# 0105. A kept output names its code, its sources and what made it

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris (the maintainer) approved the run's defaults; the details by Claude, in the spec
- **Spec:** `docs/superpowers/specs/2026-12-07-kept-output-and-runs-design.md` §2–§4

## Context

A kept output (ADR 0059) is a finding written into a note. Nothing says whether it still matches its code and its data, or what made it: the most-cited failure of notebooks is output nobody can reproduce or tell apart from stale. The end marker (ADR 0079) already names the run's time.

## Decision

The end marker gains, after the time and in this order, up to three fields: `code` (16 hex digits of SHA-256 over the block's code), `with` (Python, Pyodide and the browser's packages by version, from Pyodide's lock at build time) and `read` (each source the run read through `kumbu.*`: a note or file at the version the server answered with, a query by its path, the block's own note's tables by their hash). Read mode compares the code and the notes' and files' versions with the vault's version list and says the first difference in one line; Info shows what made the output. Older markers stay valid and say neither.

## Why

The marker is already the one line a keep owns, hidden in Obsidian and Read mode, read by agents in `cat` and carried by every copy and sync; a second line, a sidecar file or frontmatter would each have to be kept in step with it. Versions instead of content hashes: the vault's version list answers for every source at once, without reading a 50 MB file again. The stack comes from the build, not from the Worker, which runs the note's code and could claim anything. The note's own version can't be used for its own tables, as keeping the output writes the note; their hashes can. A query's rows depend on notes that may not exist yet, so its version would promise what it can't; it is named and not compared.

## Consequences

The marker line grows (one or two hundred characters for a typical block) and changes with every keep. Everything that finds it reads every form (`endMarker` in `web/src/python/keepOutput.ts`). A version list per vault is read while a note with such an output is open, at most every 30 seconds. Offline, or where the list can't be read, sources are not compared: no line rather than a wrong one. The skill `write-data-science-query` describes the fields for agents.
