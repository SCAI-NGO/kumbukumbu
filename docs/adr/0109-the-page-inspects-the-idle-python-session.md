# 0109. The page inspects the note's Python while it is idle

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris (Run 1 defaults), with Claude
- **Spec:** [Python session tools](../superpowers/specs/2026-12-07-python-session-tools-design.md)

## Context

Completion in the block editor and a variables panel need to know what the note's Python holds: a frame's columns, the names of the session, their types and sizes. The Worker spoke only in runs (ADR 0059: every message of a run carries its id, which no block's code has seen).

## Decision

Besides runs, the page may ask the Worker a question (`inspect`: complete, variables, a frame's head) with an id of its own per question, only while Python is loaded and no run goes, and takes only the answer carrying that id within two seconds. Python answers from the live session (`kumbu._inspect`). The answer is shape-checked, cut and stripped of what nobody sees, and shown as text or a table built from strings; it is never kept or sent anywhere. No language server.

## Why

- The session knows what static analysis can't (a frame's real columns, what `kumbu` returned); kernel completion in JupyterLab works the same way, without a language server's weight.
- Idle only: a question would wait behind a long run, and an answer from the middle of a run could be stale.
- Lost: a language server in the Worker (jedi, several MB more, and it still wouldn't know a frame's columns); asking during runs (needs a second interpreter).

## Consequences

- Answering reads the session's objects (an attribute, a frame's memory), so it can run code a block defined: code the reader already ran in that session.
- New questions (a series' summary, say) are a `what` in the protocol, `kumbu._inspect` and the page's check.
