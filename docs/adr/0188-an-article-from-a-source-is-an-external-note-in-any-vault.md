# 0188. An article from a source is an external note in any vault

- **Date:** 2026-12-13
- **Status:** Proposed
- **Decided by:** Chris
- **Spec:** [external notes](../superpowers/specs/2026-12-13-external-notes-design.md)
- **Supersedes:** [0175](0175-a-mount-vault-is-a-copy-that-never-leaves-its-owners-kumbu.md) for Wikipedia and Zotero
  (it stands for WebDAV); the stored-languages rule of [0177](0177-a-wikipedia-article-is-its-wikidata-item.md)

## Context

The pilot made Wikipedia a vault kind: one per person, never shared, published, synced to Obsidian or left by its
articles. The morning after its merge, before any release, Chris saw that a Wikipedia article, like a Zotero item, is
a single thing, and that the vault kept articles away from the notes they belong to.

## Decision

An article from a source is an **external note**: a note whose sealed payload carries its `source` record, in any
vault. The source alone writes its text (ADR 0176, per note); the person and her agents place, rename, move, copy to
another vault, link and remove it. It may be shared and published with its attribution. Adding and updating need
**write**, setting the main language **maintain**. The stored languages are the union of the vault members' languages;
the main language is the note's content; each reader sees her own first stored language. An agent may do what it may
write there, through one `external` command for every source, with no `curl` switch or permission. The Wikipedia vault
kind, its per-person setting and its refusals are removed. The vault model stays for the WebDAV client.

## Why

- The person's noun is "article", and an article's identity (its Wikidata item) is a note's, not a collection's.
- The vault needed five prohibitions to hold; as a note kind they fall away and sharing, publishing and agents work as
  for notes.
- Articles beside the notes about them make links, backlinks and the graph real within one vault.

## Consequences

- Almost all of the pilot stays (client, converter, store rule, languages, update, relink, reading bar); the vault kind's
  code goes.
- In a shared vault an agent's add waits as a proposal unless the vault trusts its people.
- The same item may lie in several vaults, each its own copy; within one vault it lies once.
