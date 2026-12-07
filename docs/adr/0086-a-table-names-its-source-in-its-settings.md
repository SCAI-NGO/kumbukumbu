# 0086. A table names its named source in its settings, and Update from source replaces its rows

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** the maintainer
- **Spec:** [Update a table from its source](../superpowers/specs/2026-12-07-update-tables-from-source-design.md)

## Context

Agents fetch data into the vault with `curl` and named sources (ADR 0060); people keep and compute data in tables (ADR 0052, 0058). A person wants a table that fetches its data again with one press, without an agent, and without a second way to reach the web that the security model would have to cover again.

## Decision

A table that is fed from the web names a **named source note** in a `source` section of its settings comment (`note:` its path in the table's vault, other entries the table's parameter values), never a URL. **Update from source** fetches it through the server, as `curl` does, with the person's sites and keys, and replaces the table's rows: the columns become the source's, the table's formula columns follow; formats, formulas, summaries and the chart stay by column name. The note is written once, at the version shown. A source another member last wrote runs only once the person confirmed that version, from her session too.

## Why

- **One way to the web.** The named source already carries what fetching needs: the person's allow-list, the confirmation of another member's source, parameters, the fetch log, the error that leads to the fix. A URL in the table would need each of them again.
- **The settings comment** travels with the table and is kept by every editor (ADR 0052); front matter can't tell two tables apart.
- **Rows from the source, presentation from the table**: the same split as raw values and formats.

## Consequences

- Moving a source note leaves tables naming its old path; the button says so.
- The person's session now checks the confirmation of a source another member wrote, which it skipped before (no session ran sources).
- Import filters will sit on the server between the fetch and the answer, without a change to the table's settings.
