# 0176. A Wikipedia article is its Wikidata item

- **Date:** 2026-12-12
- **Status:** Proposed
- **Decided by:** Chris
- **Spec:** [mount vaults](../superpowers/specs/2026-12-12-mount-vaults-design.md) §4

## Context

Chris reads German and English Wikipedia as equals and didn't want a vault per language. The same topic has an article
in many languages, under different titles that Wikipedia may rename.

## Decision

An article in a Wikipedia vault is its Wikidata item. The person keeps 1..n Wikipedia languages in her own order,
account-wide. A note stores the item's article in each of her languages it has, shows her first one, and switches to the
others. Every way in (a link in any language, a title, an id) resolves to the item, so one item is one note. An article
not yet linked to an item comes in with its one language and joins its item at an update.

## Why

- Since 2013 Wikipedia's interlanguage links are Wikidata's sitelinks, and an item holds one article per wiki: a shown
  match is right. A missing one comes from topics cut differently across languages, not from sloppy data.
- One note per topic instead of one per language: search shows one row, links and the graph connect topics.
- Account-wide, not per device: the list decides what the server stores.
- Hanging on the item, not the title, keeps the person's name and folder through renames on Wikipedia.

## Consequences

- An article's other languages lie in its sealed payload, indexed for search; history keeps the shown language.
- A reorder of her languages rewrites the shown text of her articles (no fetch).
- Infobox properties come in the shown language's names; queries work within a language until Wikidata properties are
  used, which is left to iteration.
