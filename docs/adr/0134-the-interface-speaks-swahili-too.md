# 0134. The interface speaks Swahili too, twelve languages in all

- **Date:** 2026-12-08
- **Status:** Accepted
- **Decided by:** the maintainer agreed to Swahili; Claude wrote it, for his review
- **Spec:** [i18n and text size](../superpowers/specs/2026-12-06-i18n-and-text-size-design.md)

## Context

[0132](0132-the-interface-speaks-eleven-languages.md) gave the web app eleven languages. Swahili is the lingua franca of
East Africa, a working language of the African Union, and the language of a lively tech scene in Nairobi and Dar es
Salaam; the maintainer wants Kumbu² to speak it.

## Decision

Everything 0132 decided stands, for twelve languages: the eleven and Swahili, `sw`, named "Kiswahili" in the picker,
with its dates and numbers as in Kenya (`sw-KE`). It is the standard language of both countries, so it is named by its
main tag alone, and a browser set to `sw-TZ` or `sw-KE` picks it.

## Why

- Kiswahili sanifu reads the same in Kenya and Tanzania; a region's tag would claim a difference the translation
  doesn't make.
- `sw-KE` for dates and numbers, as Swahili software from Nairobi formats them; Tanzania writes them the same way.

## Consequences

- Each new word now goes into twelve locales. Swahili has English's two plural forms.
- The emoji picker searches in English for Swahili readers: emojibase has no Swahili data.
- Read-aloud and dictation send `sw` to ElevenLabs, whose current models speak and transcribe Swahili; where an
  operator's chosen model does not, the service refuses and the app shows its usual error, nothing else breaks.
