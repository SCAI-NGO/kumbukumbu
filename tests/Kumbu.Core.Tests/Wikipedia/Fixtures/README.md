# Wikipedia fixtures

Parsoid HTML of Wikipedia articles, for the conversion tests (`ArticleConverterTests`). No test fetches anything.

## Attribution

The text of these pages is by the Wikipedia contributors and licensed under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Each article's authors are listed in its history.

| File | Source | Revision | History |
|---|---|---|---|
| `de-Friedrich_Schiller.html` | https://de.wikipedia.org/wiki/Friedrich_Schiller | 272196567 | https://de.wikipedia.org/w/index.php?title=Friedrich_Schiller&action=history |
| `en-Friedrich_Schiller.html` | https://en.wikipedia.org/wiki/Friedrich_Schiller | 1388701837 | https://en.wikipedia.org/w/index.php?title=Friedrich_Schiller&action=history |
| `en-Mercury.html` | modelled on https://en.wikipedia.org/wiki/Mercury | none (hand-written) | https://en.wikipedia.org/w/index.php?title=Mercury&action=history |
| `de-Werkverzeichnis.html` | none (synthetic) | none | none |

The two Schiller pages were fetched on 2026-12-12 from `https://{lang}.wikipedia.org/w/rest.php/v1/page/Friedrich_Schiller/html`
with the User-Agent `Kumbu/1.1.0-dev (+wikipedia; https://github.com/SCAI-NGO/kumbukumbu)`, then trimmed to stay small:
the lead (with the hatnote, the infobox and the first image), the first section or two, "See also", the external links
cut to three, the references cut to those the kept text cites, one gallery cut to three images (German), the German
Personendaten and Normdaten, and the first navbox and the authority control (English). Everything kept is unchanged.

`en-Mercury.html` is hand-written: Wikipedia answered 429 (too many requests) to each of four tries on 2026-12-12. It
follows the shape of Parsoid's HTML for a disambiguation page and its wording follows the article, and it holds on
purpose one of each thing the converter treats: a hatnote, an infobox (which a real disambiguation page doesn't have),
a thumbnail figure, nested lists of wiki links, references (`mw:Extension/ref`), a navbox, the disambiguation box, a
hidden short description, a `<style>`, a `<script>` and an event attribute.

`de-Werkverzeichnis.html` is synthetic, no Wikipedia text: an article "Werkverzeichnis (Beispiel)" in the shape of
Parsoid's HTML, with a table of 600 rows under the heading "Werke", one of its rows 70 cells wide (over the converter's
64 columns), and text after it and in a later section. It shows that a table too large for a note is left out alone
(`Oversized_table_left_out_rest_kept_with_section_link`).
