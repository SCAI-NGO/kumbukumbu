# 0212. Every agent write to a drive is a proposal of one file

- **Date:** 2026-12-22
- **Status:** Superseded by [0227](0227-agents-read-a-drive-only-where-its-owner-allows-it.md)
- **Decided by:** Chris (always a proposal, no trust, deletions one by one), Claude (one file each)
- **Spec:** [Writing to drives](../superpowers/specs/2026-12-22-writing-to-drives-design.md) §5

## Context

Agent writes into shared vaults wait for approval unless the person trusts the vault (ADR 0171). Who reads a drive's
folder is invisible to Kumbu².

## Decision

Every upload, change and deletion an agent asks for on a drive is a proposal that a person approves in the web app; there
is no trust that spares it. Each proposal holds one file. One whose file changed meanwhile can only be rejected, or
replaced by the agent. On a drive marked Not for AI every agent write is refused; there the mark is more than the warning
of ADR 0144.

## Why

- An upload destroys nothing, but can carry a private note to people Kumbu² can't name.
- Several files in one proposal lost: deletions need their own approval anyway, many changes too, and a proposal applied
  half is hard to explain when each file can fail on a foreign server.
- The mark refuses writes because no one else's need for an agent stands against it on a drive, which is one person's
  alone.

## Consequences

- An agent with twenty files asks twenty times, its limit of open proposals. That is meant.
- An agent's upload is at most 8 MB, as it waits inside the proposal; larger files the person uploads.
