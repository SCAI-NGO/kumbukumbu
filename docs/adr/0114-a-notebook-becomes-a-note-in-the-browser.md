# 0114. A notebook becomes a note in the browser, once, through Keep output's writer

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris (the maintainer), with Claude
- **Spec:** `docs/superpowers/specs/2026-12-07-jupyter-interop-design.md`

## Context

Jupyter users bring `.ipynb` files and want them as notes whose Python runs in Kumbu², and want to hand a note back to colleagues who use Jupyter. A notebook is JSON written by someone else, with outputs that include HTML and images.

## Decision

The web app converts both ways (`web/src/jupyter/ipynb.ts`). **Open as note** turns an uploaded notebook into a new note beside it once: Markdown cells as text, code cells as fenced blocks, outputs as kept output written by Keep output's own writer (ADR 0059, end marker of ADR 0079 without a time), figures as files next to the note; the notebook stays and the two are not kept in step. **Export as .ipynb** goes the other way, nbformat 4.5, in the page. HTML from a notebook is never written: a single table is read into cells of text, anything else falls back to plain text.

## Why

In the browser the conversion needs no new endpoint and no server parser of untrusted JSON, reuses `keptText` with its escaping and its removal of what nobody sees, and writes through the same file and note writes as Keep output, with the reader's rights. A server-side converter would also serve agents, but agents don't run Python blocks and can read the JSON; it can follow when one asks. A synced pair (Jupytext's paired notebooks) would make two sources of truth for one text; a one-time import keeps the note the source.

## Consequences

The kept-output format is now also an import format: a change to it (WS1's provenance, D1/D2) has to keep `notebookToNote` and `noteToNotebook` in step, and the round-trip test watches that. Outputs Kumbu² can't show (widgets, LaTeX, JavaScript) are lost on import. Notebooks before nbformat 4 are refused.
