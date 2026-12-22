# 0171. Agent writes into shared vaults and skills wait for a person's approval

- **Date:** 2026-12-12
- **Status:** Accepted; superseded in part by [0208](0208-what-isnt-the-persons-own-vault-changes-by-propose-approve-check-keep-write.md) in point 6 (no trust for a drive)
- **Decided by:** Chris (2026-12-09, the rules, trusted shares and the approval UX); the details marked in the spec were decided overnight, for his review
- **Spec:** [Agent write proposals for shared vaults](../superpowers/specs/2026-12-12-agent-write-proposals-design.md)

## Context

Access control can't stop a person's own agent from carrying her private notes into a vault others read: an instruction planted in a shared note or skill is followed with her rights, and every single access is authorised (confused deputy, the "lethal trifecta"). An injected agent can also write a skill into her own vault, where it then counts as hers (skill laundering). MCP has no sessions to track taint across, so the protection must act on the writes themselves.

## Decision

1. A write by an agent (an agent API key or an MCP connection) into a **shared vault** (one with a membership or invitation that is neither revoked nor left) is not applied: a `write` or `edit` of a note becomes a **proposal**; every other change there is refused with the code `needs-approval`.
2. A write by an agent into a **skills location** (the vault Skills, any `_skills` folder) is treated the same, in every vault.
3. Only a person, signed in to the web app, approves or rejects a proposal, after seeing before/after and the links out; no endpoint answers an agent's credential. Applied, the change is the agent's ordinary write.
4. A person may **trust** a vault's current audience for her agents, where the owner allows it (default: allowed). Anyone invited or joining makes every trust there fall back to approval until confirmed. Trust never covers skills.
5. Proposals are sealed under the vault key, visible only to the proposing user, never indexed, and deleted seven days after creation; a decided one keeps only its state for seven days.
6. For mounts, when they come: their content counts as written by others, their writes are always proposals, a skill from a mount needs approval pinned to its hash, and trust in a mount the owner declares hers alone expires and is renewed.

## Why

- At the caller's right to write (`ICaller.CanWrite`, `Refuse`) the rule covers every write path, MCP and REST alike, and fails closed for paths added later. A rule in the MCP tools alone would miss the REST API an agent key also reaches.
- Trust given to an audience rather than a vault matches what a person actually decides ("my partner may read anything"), and falls back by itself when the audience changes, which a per-vault switch would not.
- Rejected: a timer after which writes go through (the injection, or simply private text, stays in the agent's context; unpredictable; state nothing else needs). Rejected: provenance marks alone (models can still be talked round; they are a layer on top, not the fix). Rejected: an approve tool for agents (the injection would simply call it).
- Moves, removals and files are refused rather than proposed for now: guarded either way, and proposals for them are a follow-up of their own.

## Consequences

- Agents in shared vaults write slower unless their person trusts the vault; a team vault whose owner forbids trust has every agent write approved.
- `skills copy` and an agent's skill scripts are refused; `SKILL.md` is proposed.
- A WebDAV share handed to an agent is not guarded: shares are for editors. `security-architecture.md` says so.
- Every new write path must keep asking `ICaller`; the guard depends on it.
- A re-keying deletes the vault's proposals.
