# 0093. Strangers may request access, checked by a proof of work of our own

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** the maintainer
- **Spec:** [Access requests](../superpowers/specs/2026-12-07-access-requests-design.md)

## Context

An instance run for friends, a club or a team wants a way for people to ask for an account without knowing an admin's address. A form open to anyone attracts scripts; the usual answer, a captcha service, sends every visitor of the sign-in page to a third party, which the privacy statement promises not to do.

## Decision

With `KUMBU_ALLOW_ACCESS_REQUEST=true` (off by default) the sign-in page takes requests: name, e-mail address, optional message. Admins answer each with an invitation or decline it. Only open requests are stored; an answered one is deleted at once, an unanswered one after `KUMBU_ACCESS_REQUEST_DAYS` (default 30). Scripts are held back by rate limits per address and network, a proof of work the browser computes against a challenge signed by the server itself, a honeypot field and a minimum time; every accepted request gets the same answer, so it never tells whether an address asked before.

## Why

- A proof of work needs no third party and no state: the challenge is signed, and only spent ones are remembered, in memory. A person waits a second; a script pays that second for every request, on top of the rate limits.
- A third-party captcha (hCaptcha, reCAPTCHA, Turnstile) was refused for privacy; a self-hosted picture or question captcha for accessibility and the work of keeping it hard.
- Keeping a hash of declined addresses was refused: its key lives in the same database, so a dump would let anyone test guessed addresses. A declined person may ask again.
- No separate `IS_COMMERCIAL` switch: today it would only switch this off. The SaaS work decides what commercial means and how sign-up and access requests relate.

## Consequences

- The spent-challenge list is per process: behind several server processes a solved challenge could be used once on each. Kumbu² runs as one process.
- Admins learn of requests from the tab's count; there is no mail, since Kumbu² has no SMTP. The invitation's mail is written in the admin's own mail app (`mailto:`).
- The privacy statement covers what a request stores and for how long.
