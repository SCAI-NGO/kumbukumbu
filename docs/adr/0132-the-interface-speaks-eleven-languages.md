# 0132. The interface speaks eleven languages, by region where it matters

- **Date:** 2026-12-08
- **Status:** Superseded by [0134](0134-the-interface-speaks-swahili-too.md)
- **Decided by:** the maintainer chose Portuguese of Brazil, Korean and Chinese of Taiwan; Claude wrote them, for his review
- **Spec:** [i18n and text size](../superpowers/specs/2026-12-06-i18n-and-text-size-design.md)

## Context

[0088](0088-the-interface-speaks-eight-languages.md) gave the web app eight languages, each named by its main tag. The
maintainer chose three more for 1.0.0: Portuguese of Brazil (a large market), Korean (where tools like this are
loved) and Chinese of Taiwan, in Traditional characters and Taiwan's own words. Two of them are a region's variety,
not the language as a whole.

## Decision

Everything 0088 decided stands, for eleven languages: the eight and `pt-BR`, `ko` and `zh-TW`. A language that is one
region's variety is named by its region's tag (`pt-BR`, `zh-TW`), in the picker as "Português (Brasil)" and
"中文（台灣）", and in `<html lang>`. The browser's language still picks by main tag, so `pt-PT` gets the Portuguese of
Brazil and `zh-CN` the Chinese of Taiwan, as the only ones there are. Where only the main tag counts (spell checking,
speech, Moment's day and month names, `@date` words), `pt-BR` is `pt` and `zh-TW` is `zh`.

## Why

- `zh` alone would let browsers draw shared Han characters in a Simplified or Japanese face, and would claim a
  Chinese the translation isn't; `pt` alone would hide that it is Brazil's. The region's tag says what it is.
- A reader of `zh-CN` or `pt-PT` reads the other variety far better than English, so the main tag still chooses.
- The services behind speech (ElevenLabs) and the browser's spell checking know languages by main tag; giving them
  `zh-TW` would fail or check nothing.

## Consequences

- Each new word now goes into eleven locales. Korean and Chinese have one plural form; Portuguese writes `_many` too.
- `:lang(ko)` and `:lang(zh-TW)` put the systems' Korean and Traditional Chinese faces before the fallback, as
  `:lang(ja)` does; no web font is bundled.
- The shipped privacy statement and the voice sample come in all eleven.
