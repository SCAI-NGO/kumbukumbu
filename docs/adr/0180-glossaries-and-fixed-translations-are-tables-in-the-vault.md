# 0180. Glossaries and fixed translations are tables in the vault

- **Date:** 2026-12-12
- **Status:** Proposed
- **Decided by:** Chris, with Claude
- **Spec:** [AI actions, block 1](../superpowers/specs/2026-12-12-ai-actions-design.md)

## Context

Dictated and proofread notes get names wrong; translations should leave some terms alone or translate them one way.

## Decision

`Glossary.md` at the vault's root and every note with `glossary: true`; `Translations.md` and every note with
`translations: true`. Both are Markdown tables (lists are read too); in `Translations.md` a row with no entries is never
translated. A personal glossary in the settings is merged in, the vault winning on a conflict. Only the note's own vault
is read; at most 300 terms a call.

## Why

Notes, so they are edited with the table editor, synced, shared and versioned like everything else; fixed names plus
frontmatter markers so partial glossaries can be copied between vaults. The vault wins because it is its members'
shared truth.

## Consequences

A glossary that doesn't parse adds nothing and stops nothing; the studio shows why.
