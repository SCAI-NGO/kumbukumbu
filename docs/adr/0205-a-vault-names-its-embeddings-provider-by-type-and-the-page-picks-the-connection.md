# 0205. A vault names its embeddings provider by type, and the page picks the connection

- **Date:** 2026-12-14
- **Status:** Proposed
- **Decided by:** Chris, with Claude
- **Spec:** [External providers in the admin page](../superpowers/specs/2026-12-13-external-providers-admin-design.md)

## Context

A vault's sealed meta names the provider that embeds it (`internal`, `ollama`, a `.env` provider's name, `tensorx-byok`),
and a member of a shared vault searches it by meaning only after OKing that name. Admin › External providers delivers
search by meaning through connections instead: several per type, each serving everyone or the people picked. Changing a
meta needs the vault key, which the server holds only while the vault is unlocked.

## Decision

A vault names a provider type (`tensorx`, `mistral`, `ollama`), `tensorx-byok` for its owner's own TensorX key, or
`internal`. The page resolves the connection per owner: among those of the type that serve her, the capability's default
connection, else the first in the admin's order. A `.env` provider set up as a type's preset under another name is read
as that type, its name kept as the vault's alias. A name the page doesn't serve leaves the vault searched by words, its
vectors kept; it is never moved to the internal model.

## Why

No meta is rewritten, which would need every vault unlocked; members' consent survives the move from `.env`, since the
name they OKed, or its alias, is still the vault's; and vectors are kept, so nothing is embedded or paid for twice.
Naming the connection was rejected: a meta rewrite on every change of connections, and a new consent each time. Falling
back to `internal` for an unserved name was rejected: it embeds the vault anew, and again once the connection serves.

## Consequences

Two connections of one type are one choice for owners: they can't pick between them, and the admin moves their vaults
from one to the other without asking them. A vault of a `.env` provider under another name keeps its old model key and
vectors through the alias, and its members' earlier OK holds. A `.env` provider that matches no preset has no type: its
vaults are found by words until their owners choose again. The `embeddings-lock` marker keeps the aliases for as long as
such vaults may exist. It keeps the default `.env` had too: vaults that never chose follow it until the admin names a
default connection (a save of the budgets alone keeps it), and a default connection of its type keeps its name, so they
keep their vectors and members' OK.
