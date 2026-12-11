# 0168. An agent task key is eight letters in the note's frontmatter

- **Date:** 2026-12-11
- **Status:** Accepted
- **Decided by:** Chris, with Claude (2026-12-11)
- **Spec:** [2026-12-11-agent-task-keys-design.md](../superpowers/specs/2026-12-11-agent-task-keys-design.md)

## Context

A person works a task out with one agent and wants another to build it. They need a handle short enough to say and type ("implement FARA-SAKA") that the second agent turns into the note.

## Decision

A task key is eight letters of A to Z without I, L, O and U, drawn at random, stored as the note's frontmatter key `agent_task` (`FARASAKA`), shown as `FARA-SAKA` and read in any case, with or without the hyphen. `agent_task_done` holds the day it was done; the key stays in the note. A new key is unique among the notes the caller can read; `sh agent-task create|get|done` writes and finds them.

## Why

- **Letters only:** three keyboard rows instead of four on a phone, and it reads aloud; 22⁸ ≈ 5.5 × 10¹⁰ keys suffice. No I, L, O (misread as digits), no U (no rude words), as in Crockford's alphabet.
- **Frontmatter**, as hand-offs (ADR 0100): sealed, synced, versioned, moved with the note. Not `task`, which is the calendar's.
- **The key stays when done:** it stays taken while the note exists, which is the cooldown before reuse, without a store of retired keys; random draws make reuse after that negligible.
- Lost: Crockford with digits (more keys, a fourth row); keys only on the server beside the note (a record to seal, share and clean up); a stored cooldown list.

## Consequences

- Finding a key reads every note the caller can read, as `handoff ls` does; fine at today's vault sizes, an index if it ever isn't.
- A copied note takes its key along; `get` then names both and the agent asks.
- Who set a key follows ADR 0157: one set by another person in a shared vault is their request, and the agent asks its user first.
