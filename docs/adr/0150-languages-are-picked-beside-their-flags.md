# 0150. Languages are picked beside their flags, served by Kumbu² itself

- **Date:** 2026-12-09
- **Status:** Accepted
- **Decided by:** Chris (flags, local ones for Portuguese and Chinese); the United Kingdom's for English and the grid in place of the list by Claude
- **Spec:** none; amends the language choice of the i18n design (§2)

## Context

People who want to try another language of the interface look for it in Settings › Appearance. With twelve languages, each named in itself in a closed list, the one they want was hard to find: two asked for a symbol beside each language. A native `<select>` can show no picture in its options, and flag emoji show as two letters on Windows.

## Decision

The language is chosen in a grid of radio cards, as the theme is: the browser's language first, across the grid, then every language with its flag beside its own name. The flags are SVGs of the `flag-icons` package (MIT), bundled into the web app's assets or inlined by the build, never fetched from elsewhere. A language has the flag of its locale's country: English the United Kingdom's (en-GB, the English Kumbu² is written in), Portuguese Brazil's, Chinese Taiwan's, Kiswahili Kenya's.

## Why

- A grid shows all twelve at once, so a language is found at a glance; the closed list showed one.
- Self-hosted, because a flag CDN would tell a third party who opened the settings, and the content security policy allows images from Kumbu² only.
- The locale's country rather than a "language flag": there is none, and the locale is what the translation follows (Brazilian Portuguese, Taiwanese Mandarin in Traditional characters).
- Rejected: emoji flags (letters on Windows), a custom listbox with pictures (more code for one setting, and still one language at a time).

## Consequences

- A new UI language needs a flag in `web/src/i18n/flags.ts`; its type makes a missing one a build error.
- On a phone the grid has two columns and a long name wraps rather than losing its region.
- Spain's flag, with its coat of arms, is the one large file (81 kB, 15 kB compressed), loaded only with the settings.
