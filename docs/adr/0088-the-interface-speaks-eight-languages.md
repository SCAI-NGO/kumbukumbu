# 0088. The interface speaks eight languages, English its source

- **Date:** 2026-12-07
- **Status:** Superseded by [0132](0132-the-interface-speaks-eleven-languages.md)
- **Decided by:** the maintainer asked for Spanish, Italian, Ukrainian and Bulgarian; Claude wrote them, for his review
- **Spec:** [i18n and text size](../superpowers/specs/2026-12-06-i18n-and-text-size-design.md)

## Context

[0082](0082-the-interface-speaks-several-languages.md) made English the source of the web app's words and added German,
French and Japanese for 1.0.0. The maintainer asked for Spanish, Italian, Ukrainian and Bulgarian as well, also for
1.0.0. Ukrainian is a deliberate choice in support of Ukraine.

## Decision

Everything 0082 decided stands, for eight languages instead of four: English, German, French, Spanish, Italian,
Ukrainian, Bulgarian and Japanese. Each is named in itself in the picker, follows the browser by its main tag, loads
when chosen and is a full translation, held to the same tests. Plurals follow `Intl.PluralRules` for each: Spanish and
Italian add `_many`, Ukrainian writes `_one`, `_few`, `_many` and `_other`, Bulgarian has English's two forms.

## Why

- The machinery of 0082 already carries any number of languages: a language is a folder of resources, a line in
  `languages` and a loader. Nothing else changes.
- Full languages, not partial ones that fall back to English mid-sentence: the tests that keep German honest keep these
  honest too.
- Ukrainian and Bulgarian are written in Cyrillic, which IBM Plex Sans and Mono cover; no new font is needed.

## Consequences

- Every new word in the web app now goes into eight locales in the same pull request; `i18n.test.ts` and the build fail
  otherwise. Translating a pull request's words is part of the pull request.
- Each language is one more lazy chunk; nobody downloads a language they don't read.
