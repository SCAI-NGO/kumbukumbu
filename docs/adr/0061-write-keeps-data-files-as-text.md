# 0061. `write` keeps data files as text, besides notes

- **Date:** 2026-11-30
- **Status:** Accepted; superseded in part by [0152](0152-write-keeps-python-scripts-anywhere.md) for `.py` files
- **Decided by:** Chris (maintainer)
- **Spec:** none; this record and pull request are the design

## Context

The MCP `write` tool took notes, SVGs and a skill's text files; every other file went in with `upload`, whose one-time URL needs a shell that can reach the server. An agent without a shell (claude.ai's chat, many MCP clients) could therefore not hand its results to the data pipeline: `csv`, a note's table, Python's `kumbu.csv` and `kumbu.file` read files, and the agent could only write Markdown. The case that asked for it: the results of an experiment worked out in a chat, to be analysed in Kumbu² afterwards.

## Decision

`write` also creates and replaces **data files**: a path outside a skill's folder whose name ends in `.csv`, `.tsv`, `.json`, `.jsonl`, `.txt`, `.yaml`, `.yml`, `.toml` or `.xml` (any case). Such a file is an attachment of kind `file` like an uploaded one, written whole through the attachment writer: the same version tokens, history, trash, changesets, size bound (15 MB, so everything that reads text reads it) and rights. Its content is UTF-8 text; a NUL byte is refused, as the file would otherwise be kept as bytes. `edit` and `replace` refuse it and point to `write`, as for an SVG. A version's `message` is not kept, as for every file, and the answer says so. Inside a skill's folder the folder's own rule stays.

## Why

- An allowlist of data extensions, not every name: `write` to `/Work/plan` or `/Work/run.py` is far likelier a note with a wrong name than a file, and the refusal names what `write` takes. Scripts and pages (`.py`, `.html`, …) stay what a skill's folder holds; nothing in the pipeline reads them.
- No new store or kind: the file is exactly what `upload` would have made from the same bytes, so `csv`, tables, charts, Python and sync see it with no change, and the security model of files holds as it is (served as `text/plain` and only as a download, never rendered).
- It adds no right: a caller who may `write` a vault may `upload` into it already; only the transport is new.
- `edit` on a data file (appending rows, say) was left out: it needs the section and normalisation rules of notes reconsidered for files. A whole write is enough for results an agent computed.

## Consequences

- An agent in a chat can put a CSV next to a note and analyse it there.
- The refusal of `write` for other names grows longer, as it lists the data extensions.
- Part of the 0.8.0 security audit, as it widens what an agent without a shell can write.
