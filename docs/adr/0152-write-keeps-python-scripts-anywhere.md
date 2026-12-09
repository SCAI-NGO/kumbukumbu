# 0152. `write` keeps Python scripts anywhere in a vault

- **Date:** 2026-12-09
- **Status:** Accepted
- **Decided by:** Chris (maintainer)
- **Spec:** none; this record, ADR 0151 and their pull request are the design

## Context

ADR 0061 let `write` keep data files anywhere and left scripts to a skill's folder, because nothing in the pipeline read them and `/Work/run.py` was likelier a note with a wrong name. Since then, two things read `.py` files from anywhere in a vault: import filters (ADR 0087) and `kumbu.use` in Python blocks. With the programming guide (ADR 0151), agents are asked to write both; an agent without a shell could not, as `upload` needs one.

## Decision

`.py` joins the data extensions: `write` creates and replaces a `.py` file anywhere in a vault as it does a data file (UTF-8 text, written whole, up to 15 MB, served as `text/plain` and only as a download), and `edit` appends lines to one. Other scripts and pages (`.sh`, `.js`, `.html`, …) stay what a skill's folder holds. This supersedes ADR 0061 in that part.

## Why

- **No new risk:** an agent that may write a vault can already put Python into a note's ```python block, which runs the same way, in the user's browser, on Run; a filter runs only in the server's sandbox (ADR 0087), and only where the admin turned filters on. Upload already took the same bytes; only the transport is new.
- **Python only:** the other script kinds still have no reader outside a skill, so 0061's reasoning holds for them.
- Lost: keeping `.py` upload-only (agents in a chat can't write filters or helpers); a separate list for scripts (one list, one refusal text, the same rules).

## Consequences

- The refusal of `write` and the tool descriptions list `.py` among the data extensions.
- An agent can write a filter and run it with `filter run` in one conversation.
