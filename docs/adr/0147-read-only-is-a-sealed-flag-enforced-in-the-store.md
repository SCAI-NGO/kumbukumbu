# 0147. Read-only is a sealed mark, enforced once in the store

- **Date:** 2026-12-08
- **Status:** Accepted
- **Decided by:** Chris
- **Spec:** [Read-only protection](../superpowers/specs/2026-12-08-read-only-protection-design.md)

## Context

People want to protect a vault, a note or an attachment from changes, above all from their agents', and the Zotero items
of 1.1.0 are read-only by nature. Writes reach a vault by many routes (the web app, MCP and its `sh`, WebDAV, the
Obsidian plugin) and through some fifteen services that write to the store directly.

## Decision

A vault, note or attachment can be marked read-only: by its owner, for everyone, and by a member, for herself and her
agents. The marks add up (owner's OR own), and a vault's mark covers its files. They are kept sealed: in the vault's meta
and in each file's payload, a member's by her membership id. The store refuses every write to what is read-only for the
caller, the owner included, as one refusal with code `protected`; only the system's link rewrites after a move pass.
Marks are set and cleared in the web app alone.

## Why

One check in the store covers every route and service, present and future; checks at each entry point would miss one.
Sealed marks can't be lifted by a write, as a frontmatter key could. Keeping a member's mark in the vault, not on her
user document as ADR 0144 does for her Not for AI vaults, lets the server bind her agents, at the price that the vault
key's holders can tell she set one. The owner is bound too because a mark she steps past unnoticed protects nothing.
Link rewrites pass because read-only guards against intended changes, not the system's upkeep (Chris).

## Consequences

`VaultMeta`, the note and attachment payloads gain `readOnly` and `readOnlyBy`; a replace keeps the stored marks, so
no caller's state can change them. Every write path inherits the refusal; services that work across many notes
(`replace`) skip read-only ones and say so. ADR 0148 adds Not for AI on files to the same group and storage.
