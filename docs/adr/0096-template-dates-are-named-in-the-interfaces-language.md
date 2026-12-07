# 0096. A template's days and months are named in the interface's language, as Moment names them

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris (backlog: template names in the user's language), Claude (how)
- **Spec:** [Small polish for 1.0.0](../superpowers/specs/2026-12-07-small-polish-design.md) §2

## Context

Insert template fills `{{date:FORMAT}}` as Obsidian's core Templates does, with Moment's tokens. Kumbu² named days and
months in English always (`Sunday`), while Obsidian names them in its own app language through Moment (`Sonntag`), so
a diary kept on both sides mixed languages.

## Decision

`dddd`, `ddd`, `MMMM`, `MMM` and `Do` are filled in the interface's language, with exactly Moment's names, short forms
and ordinals for that language, written out in the web app (`web/src/note/momentNames.ts`); a language the interface
doesn't speak gets English.

## Why

The goal is the same text as Obsidian's, and `Intl`'s names differ from Moment's in the short forms (`Sa` for `Sa.`,
`Mär` for `März`) and in Japanese months; a few hundred bytes of names buy that. The interface's language rather than a
setting of its own: Obsidian follows its app language too, and one setting fewer is one less to find.

## Consequences

What a template writes now depends on the language the person reads Kumbu² in; a German reader's diary gets German
day names from Kumbu² and from Obsidian alike. A new interface language needs its Moment names added, or its templates
fall back to English. Moment's rarest locale rules (Spanish `-MMM-`, Ukrainian weekday cases after a preposition) are
not followed.
