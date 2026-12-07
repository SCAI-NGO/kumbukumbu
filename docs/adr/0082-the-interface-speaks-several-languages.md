# 0082. The interface speaks several languages, English its source

- **Date:** 2026-12-06
- **Status:** Superseded by [0088](0088-the-interface-speaks-eight-languages.md)
- **Decided by:** Claude, overnight, on the maintainer's request for keyed strings and German; for his review
- **Spec:** [i18n and text size](../superpowers/specs/2026-12-06-i18n-and-text-size-design.md)

## Context

Every word of the web app was written into its components in English. 1.0.0 is to speak German, French and Japanese
as well, and later languages should need translators, not developers.

## Decision

The web app's words are keys of i18next (react-i18next). English is the source, written as TypeScript `as const` in one
file per folder of `src/`; every other language must satisfy English's shape. English is bundled, the others load when
chosen. The language follows the browser until the user chooses one under Settings › Appearance, kept in this browser
only. Dates and numbers follow the language; the server's messages stay English.

## Why

- i18next is the common choice for React and brings plural rules per language, interpolation and words around elements
  (`<Trans>`); a home-made `t()` would need all of it.
- TypeScript resources let the compiler catch a missing key or `{{value}}`; JSON would only fail at runtime.
- Per folder, so that a change and its words move together and parallel work rarely conflicts.
- Per device, as the theme: no server change, and a shared computer doesn't take a person's language along. Kept per
  account can be added later without changing this.

## Consequences

- Every new word in the web app goes into `src/i18n/locales/en/` and, in the same pull request, into each language;
  `i18n.test.ts` and the build fail otherwise.
- Tests keep asserting English text.
- Words are whole sentences with plurals, never pieced together; reviewers check that.
