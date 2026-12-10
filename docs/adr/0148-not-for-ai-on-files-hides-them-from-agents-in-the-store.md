# 0148. Not for AI on a file hides it from agents, in the store

- **Date:** 2026-12-08
- **Status:** Accepted; superseded in part by [0164](0164-an-agents-checkpoint-holds-the-files-hidden-from-her.md) for the checkpoints agents make
- **Decided by:** Chris
- **Spec:** [Not for AI on files](../superpowers/specs/2026-12-08-not-for-ai-files-design.md)

## Context

ADR 0144 lets a vault be marked Not for AI, as a warning to its people. The Protection group (ADR 0147) asks for more on
single notes and attachments: a diary entry or a contract in an otherwise open vault that no agent should read at all.

## Decision

A note or attachment can be marked Not for AI: by its owner, for every agent, and by a member, for her own agents. The
marks are sealed beside the read-only marks (ADR 0147). For an agent (an API key that isn't a paired device, a
connection, a WebDAV share, the dev token) the store treats a marked file as absent: reads, lists, search, history,
trash and checkpoints leave it out, and a write that would touch it is refused as `protected`. Links to it read
`[hidden]`. People in the web app and paired Obsidian devices see everything. Marks are set in the web app alone. The
vault mark of ADR 0144 stays a warning.

## Why

The store is the one place every route of an agent passes, as for read-only. Hiding where a warning would rely on the
agent's good behaviour. Paired devices are the person's own copy, not an agent (Chris, 2026-12-08). The system's link
rewrites still see the file, so moving a note it links to keeps it intact.

## Consequences

`Protection`, the note and attachment payloads gain `nfai` and `nfaiBy`. Presentation of links (`links`, `backlinks`,
`graph`, similar notes) asks the store which files are hidden from the caller. An agent can tell a hidden file exists
only from a refused write at its path or a `[hidden]` link, never its name or content.
