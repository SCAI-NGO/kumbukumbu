# 0195. Provider keys entered by an admin are sealed under a key outside the database

- **Date:** 2026-12-13
- **Status:** Proposed
- **Decided by:** Chris, with Claude
- **Spec:** [External providers in the admin page](../superpowers/specs/2026-12-13-external-providers-admin-design.md)

## Context

External providers move from `.env` into an admin page. Keys typed there must be stored, and until now every key the
operator pays for lived in the environment or a Docker secret, never in MongoDB. A database dump or backup must not
hand out the instance's provider keys.

## Decision

Keys entered in Admin › External providers are sealed with AES-256-GCM under a key derived (HKDF, a label of its own,
the connection's id as salt) from a **sealing key** that is never in the database: `Kumbu:Providers:SealingKey` or
`…:SealingKeyFile`. The server never generates one. Without it no server key can be entered: the page then only decides
which providers people may use with their own keys (which are sealed under each person's user key and need no sealing
key), and an installation that leaves the page alone runs from `.env` exactly as before. A stored key id detects a lost or changed sealing key; the page then asks for each
key again and nothing else breaks.

## Why

A dump alone must open nothing, as with vault content. Generating the key like the curl key was rejected: an installation
would change behaviour without its admin deciding, and the maintainer wants server keys to be a deliberate step that leaves
legacy installations 1:1 as they are. Hiding the whole page without a sealing key was rejected: organisations want to
allow people's own keys (their own Claude, say) long before they move anything else off `.env`.

## Consequences

One more secret for the admin to back up; losing it costs re-entering the keys, nothing more. The security architecture
gains the key and the `providers` collection.
