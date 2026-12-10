# 0166. `ls -l` shows rights as a POSIX mode, with owner and group

- **Date:** 2026-12-10
- **Status:** Proposed (the group's name, below, is open for Chris; the rest follows his brief)
- **Decided by:** Chris
- **Spec:** [`ls -l` shows rights as POSIX does](../superpowers/specs/2026-12-10-ls-l-rights-design.md)

## Context

A person's rights in the console and her agent's through the MCP `sh` tool are known to the server but reach the agent
only as refusals, or as the words `ls /` puts after a shared vault. `ls -l` doesn't look like POSIX `ls -l`, and
`ls -l /` adds nothing to `ls /`. 2.0.0 will bring groups of users in an organisation; 1.1.0 has none.

## Decision

`ls -l` writes POSIX's columns: mode, owner, group, size, time, name, then the marks in words. The mode is the type, an
owner triplet, a group triplet, `---` for others, and `+` when a read-only or Not for AI mark holds on the entry.
Owner: the vault's owner. Owner triplet: the caller's own effective rights if she is the owner, else the owner's,
without `w` under the owner's read-only mark. Group triplet: a member's own effective rights (role cut to her key's
right, without `w` under a mark that binds her); for the owner, the highest level any active member has, `---` for
none. `x` only on vaults and folders. Read-only takes `w`; Not for AI only adds `+` and words. Plain `ls` is unchanged.

No group is stored: one place (`VaultGroup`) derives a reference (kind and id) from the owner and reads its members;
the name is made only when printed. **Proposed for the name:** user private groups, as Linux has them: the group of a
vault a person owns is that person; only a vault an organisation owns would show the organisation.

## Why

POSIX `ls -l` is the listing every model and every Unix user reads without help. Computing the triplets per caller
makes the triplet an agent reads by POSIX rules always its own, so console and agent share one code path. Read-only
is a lock and belongs in the bits; Not for AI locks nobody out, and missing bits would lie. User private groups reveal
no name `ls /` doesn't show, and 2.0.0 adds a case without changing a line; a fixed `kumbu` group would say nothing and
have to change. Storing no group keeps 1.1.0's data format as it is.

## Consequences

`ls -l` output changes (the name moves to the end): an interface change of 1.0's stable `sh`, named in the release
notes. The store reports per vault the role, the key's cut and the marks' sources, and `NoteStamp` carries a note's
marks. A member's own Not for AI mark on a vault shows in the console only: it is sealed under her user key, which a
key lacks. 2.0.0 changes `VaultGroup`, not `ls`.
