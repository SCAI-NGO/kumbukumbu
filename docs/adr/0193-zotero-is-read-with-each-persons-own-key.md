# 0193. Zotero is read with each person's own key

- **Date:** 2026-12-13
- **Status:** Accepted
- **Decided by:** Chris
- **Spec:** [Zotero items](../superpowers/specs/2026-12-13-zotero-items-design.md) §5

## Context

Unlike Wikipedia, a Zotero library is private. A Zotero item in a shared vault came from one person's library; others
may want to update it.

## Decision

Each person connects her own read-only Zotero key (Settings › External › Zotero, account-wide, sealed). Adding, joining
and updating use **only the acting person's key**: the work's home updates metadata and PDF, each contributor her own
block. Members without access to the work read, search and link it but get no Update. Anyone may bring items from any
of her libraries into any vault she may write.

## Why

- Chris chose it over a server that keeps the adder's key for everyone: that would let other members reach into her
  library indirectly and make her key work for them.
- Which library suits which vault is a social question, like any note's quality (Chris), not a technical rule.

## Consequences

- A contributor who leaves the vault or disconnects Zotero leaves her block as it was; the home passes to the next
  contributor for metadata and PDF.
- Agents act with their person's key, and in shared vaults as proposals unless the vault trusts its people.
- One server switch, `KUMBU_ZOTERO`, default on: the host is fixed and the person pays nothing to anyone.
