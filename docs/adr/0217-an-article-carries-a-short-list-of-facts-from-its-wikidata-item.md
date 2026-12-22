# 0217. An article carries a short list of facts from its Wikidata item

- **Date:** 2026-12-22
- **Status:** Proposed
- **Decided by:** Chris (that they come, 2026-12-22); which and how, in the run, for his review
- **Spec:** [Wikidata properties](../superpowers/specs/2026-12-22-wikidata-properties-design.md)

## Context

An article's properties come from its infobox, named and written as its main language's Wikipedia does (ADR 0177). A query
over them works within one language and compares texts: `Geburtsdatum: "10. November 1759 in Marbach"` is no date. The
article is keyed by its Wikidata item, which holds the same facts typed and without a language.

## Decision

An article's note also carries facts of its item as properties: a fixed list of about twenty Wikidata properties, with
English names and English values, the same whatever the article's language. Each name has one type: a date is a date and
only written when the day is known, its year stands beside it as a number (`born`, `born_year`), names are always lists.
They are stored in the source's record and come before the infobox's properties; once the item was asked, an infobox
label with one of their names is left out, whether the item has that fact or not. They are fetched on add and update by hand, from `www.wikidata.org` alone. An article never fails for want of them.

Left out on purpose: gender, religion, ethnicity, sexual orientation, health and political affiliation.

## Why

- Named queries need one name and one type for a fact across all articles; only Wikidata has that.
- A fixed list: an item holds hundreds of statements, most of them identifiers of other databases.
- Rejected: normalising infobox labels. Three hundred Wikipedias, each with labels and date styles of its own.
- Rejected: names and values in the article's main language. The query would depend on who added the article.
- Rejected: the person picks the properties. A setting before anyone has missed a property; the list is one table.
- Rejected: Wikidata's query service (SPARQL). One request, but another host, with outages and lag of its own.

## Consequences

- An English infobox's `Occupation` is no property any more, even where Wikidata has none; its text stays in the stored
  body.
- Articles from before get their facts with their next update.
- The names are now part of the data people write queries against: renaming one breaks them.
