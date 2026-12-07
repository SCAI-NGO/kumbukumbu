# 0092. The operator shows an imprint and a privacy statement, without a cookie banner

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris
- **Spec:** none; this record and the pull request that makes it

## Context

An instance that people other than its operator use is, in the EU, a service that owes them an imprint (in Austria §5 ECG and §25 MedienG, in Germany §5 DDG) and a privacy statement (Art. 13 GDPR). The imprint must be easy to reach and available at all times, not only once on the sign-in page. A private instance owes neither. Screen space is scarce: Chris does not want a footer bar for links people rarely follow.

## Decision

`KUMBU_LEGAL` (off by default) switches both on. The operator puts Markdown files in a folder mounted into the container (`KUMBU_LEGAL_DIR`, at `/legal`): `imprint.md` and, to replace the shipped statement, `privacy.md`, each also per language (`imprint.de.md`, `privacy.de.md`). Kumbu² ships a privacy statement in its eight languages that says what Kumbu² stores, with the sections of switched-off features left out and the privacy contact (`KUMBU_PRIVACY_CONTACT`) filled in. Anonymous `GET /api/legal?lang=` answers them in the language asked, the browser's before signing in and the chosen one after; 404 while off. The sign-in and join pages link them (a page `/legal`, opened in a new tab); signed in, Settings has a tab for them, and the sidebar's utility row an icon leading there, two taps from any screen. There is no cookie banner.

## Why

Off by default, because a private instance needs nothing and a public one's operator must write the imprint first: only they know their name and address. Files instead of environment variables, because an imprint is several lines of formatted text that differs by country. A shipped statement, because most operators would otherwise write none or copy one that doesn't match what Kumbu² does; it is filled in from the configuration so it stays true. A tab in Settings plus an icon in a row that exists already keeps both available at all times without a line of their own. No cookie banner: Kumbu² sets only strictly necessary cookies (the session, and on published pages the link's code), keeps only the person's own choices in the browser's storage, has no analytics and loads nothing from other servers (its Content Security Policy allows only its own origin), so no consent is needed (Art. 5(3) ePrivacy Directive, §165(3) TKG 2021).

## Consequences

The shipped statement must follow what Kumbu² stores: a change to cookies, logs, retention or a new way data leaves the server changes `src/Kumbu.Server/Legal/privacy.*.md` in all eight languages, in the same pull request. An operator who replaces it takes that on themselves. Published notes' reader pages (`/s`) don't link the imprint yet.
