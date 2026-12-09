# 0151. Agents learn to program Kumbu² from `help --code`

- **Date:** 2026-12-09
- **Status:** Accepted
- **Decided by:** the maintainer, with Claude
- **Spec:** none; the guide is `src/Kumbu.Core/Sh/Commands/CodeGuide.cs`

## Context

An agent can write tables with formulas, queries, Python blocks and import filters for its user, but what each surface offers was spread over `help query`, `help filter`, `help curl`, the skill `write-data-science-query` and the ADRs. Nothing told an agent where to start, so the person could not simply ask it to vibe-code a Python script. A guide for people is planned for 1.1.0.

## Decision

One English text, written for a model, is the programming guide: `help --code` and `help code` (a help topic like `checkpoints`) print it. The `help` list, the `sh` tool's description and the tour point to it with "help --code". It covers tables (settings comment, formats, formulas and how they reference columns, summaries, charts), queries, Python in notes (the `kumbu` module, packages, output, `# @param` controls, kept output), import filters and the smaller surfaces (templates, diagrams, fetching, skills), each short, and names the command help or skill that goes deeper.

## Why

- **Where an agent looks:** an agent reads the tool description and runs `help` first; one line there makes the guide discoverable without a skill or a search.
- **One source:** the guide is a constant in the core, served by the shell, so the console, MCP and tests read the same text. A people's version would be a second text to keep in step; it waits for the human documentation in 1.1.0.
- **Short, with pointers:** the language reference stays in `help query` and the worked examples in the skill, so the guide doesn't repeat what can drift; a test fails when a name of the Python module's `__all__` is missing from it.
- Lost: a system skill (it would be found only by a matching description, not asked for by name); a page in the web app (no reader for it before 1.1.0).

## Consequences

- A new surface for code, or a new name in `kumbu.py`, adds its lines to the guide in the same pull request.
- `help` accepts exactly one option, `--code`; anything else stays refused.
