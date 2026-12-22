# Wikidata properties on Wikipedia articles

- **Date:** 2026-12-22
- **Decided by:** Chris: that they come into 1.1.0 (2026-12-22), and before that "classically iterative: we will learn what we
  want from use" (2026-12-12). Everything marked *(Claude's call)* is for his review.
- **Extends:** [mount vaults](2026-12-12-mount-vaults-design.md) §5.3, [external notes](2026-12-13-external-notes-design.md)
- **ADR:** [0217](../../adr/0217-an-article-carries-a-short-list-of-facts-from-its-wikidata-item.md)

## 1. Why

*"All people born before 1800"* was the example that brought the infobox into the frontmatter. It doesn't work: a German
article has `Geburtsdatum`, an English one `Born`, and both hold a text. The article already *is* its Wikidata item (ADR
0177), and the item holds the fact typed and without a language.

**Goal:** one named query over articles in any languages, by who, when and where.

**Non-goals:** links from a value to its article in the vault (a value stays a text); a setting for the list; facts on
notes that aren't articles; showing in the reading bar that only the item changed.

**Anti-goals:** an article that fails because Wikidata does; a property whose type differs from note to note.

## 2. Approaches weighed

| | How | Verdict |
|---|---|---|
| **A. A fixed table of statements** | `wbgetentities` for the item's claims, then one request for the English names of its values. | **Chosen** *(Claude's call)*. Same host and API as the sitelinks. |
| B. Wikidata's query service | One SPARQL query with values and names. | A host more, with its own limits, outages and lag. |
| C. Map infobox labels | A table from labels to common names. | A table per Wikipedia, and still texts. |

## 3. The properties

| Property | Type | Wikidata |
|---|---|---|
| `is_a` | list | P31 |
| `born`, `born_year` | date, number | P569 |
| `died`, `died_year` | date, number | P570 |
| `birthplace`, `deathplace` | list | P19, P20 |
| `citizenship`, `occupation` | list | P27, P106 |
| `country` | list | P17 |
| `population` | number | P1082 |
| `coordinates` | text, `50.98, 11.32` | P625 |
| `inception`, `inception_year` | date, number | P571 |
| `dissolved`, `dissolved_year` | date, number | P576 |
| `start`, `start_year` | date, number | P580, else P585 (a point in time) |
| `end`, `end_year` | date, number | P582 |
| `author`, `creator`, `director`, `performer` | list | P50, P170, P57, P175 |
| `published`, `published_year` | date, number | P577 |
| `genre` | list | P136 |

*(All Claude's calls:)*

- **English names and values.** The point is that they don't depend on the article's language. Names are plain
  identifiers, so an expression reads `born_year < 1800`. A value's name is Wikidata's English label, or its
  language-neutral one (`mul`), which many names of people now have instead; a value with neither is left out.
- **One type per name.** A birth known only to the year is common, and a property that is a date here and a number there
  would drop out of comparisons without a word. So the date is written only when the day is known, and the year
  always beside it; `-427` is 427 BC. A date known only to the decade or century is left out: a year would claim more
  than Wikidata knows. A day that doesn't exist in the Gregorian calendar (29 February 1500) leaves the year only. Dates stay in
  the calendar Wikidata has them in, as Wikipedia writes them.
- **Lists are always lists**, one value or many, so `occupation.contains("poet")` holds for every article.
- **The best statements only:** those of preferred rank, else those of normal rank, never deprecated ones. Of several
  dates the first; of several populations the most recent (its point in time). At most 10 values per property and 50 names per item, so the
  names cost one request.
- **Left out on purpose:** gender, religion, ethnicity, sexual orientation, health, political affiliation. Nobody asked
  to query people by them, and wrong ones hurt.

They stand after the source's own keys and before the infobox's properties, and an infobox label that is one of
their names, in any case (`Occupation`), gives way once the item was asked, also where it lacks that fact: else `born` would be a date in one
article and `Born` a text in the next. An article without an item keeps its labels. The stored body keeps the infobox whole.

## 4. Fetching and keeping

- `NoteSource.Facts` holds the facts and the item's revision they were read at, sealed with the rest. They are composed into
  every language's text.
- **Add:** after the texts, two requests: claims, then names. **Update:** the sitelinks request now brings the item's
  revision; the facts are asked for only when it isn't the one kept. An update that finds only new facts is a new version
  in the history; an edit of the item that touches none of them is none, and the server
  remembers for a day what it read at that revision, so that the next updates don't ask again.
- **"Newer on Wikipedia" doesn't count the item.** Bots edit items all the time; the notice would never rest.
- **Never the reason to fail:** Wikidata away, busy, too large (over 8 MB) or the caller's limit reached: the article comes
  without facts, or keeps those it has, and the next update asks again; the
  agent's command says so.
- An article without an item has none until it is joined to one. An item merged into another
  brings the other's facts.
- Agents: the two requests count against their limit. A proposal carries the facts like the rest of its source.
- Articles from before this have none until their next update: no migration.

## 5. Security

No new host, no new route, command or tool, so no new row in ADR 0208's table: the facts are written by the source with
the article. Wikidata is edited by anyone: values are data. A label is stripped of control characters, cut at 200
characters and written as an escaped YAML scalar; only ids that look like ids are asked for; a name is taken from our table,
never from the answer.

## 6. Tests

Core: each type; precision, BC, a day that doesn't exist; rank; the most recent population; caps; hostile labels; no name
takes a reserved key; precedence over the infobox; a query over a German and an English article. Client: the requests and
the revision. Articles: add, update with and without a changed item, failure keeps the article and the facts, a
proposal.

## 7. For Chris

1. **Values in English?** Recommended and built: `occupation: poet` in a German article too. The alternative, German values
   in German articles, reads better but splits every query by language again.
2. **The list.** Is something missing that you would query by? Adding one is a line in `WikidataFacts`.
