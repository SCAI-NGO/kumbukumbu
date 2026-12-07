# 0097. An app's first fetch is allowed in one window

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris, with Claude
- **Spec:** [Allowing a fetch in one step](../superpowers/specs/2026-12-07-allow-fetch-in-one-step-design.md)

## Context

ADR 0060 made every refusal of a fetch the way in: it links to the place that allows it. An app's first fetch was refused twice, though: once because the app may not fetch, once because the site isn't hers, each with its own link. The person went to two places for one yes (0.8.0 hand test, step 17).

## Decision

The refusal of an app that may not fetch names the host and links to one window (`/settings/fetching?app=…&add=…&path=…`). There, in her session, Kumbu² sees whether her sites already cover the host: if not, the window is the site form with the app along, and one **Allow** saves the site and switches the app's "May fetch from the web" on; if they do, it shows the site that covers it and Allow switches the app on. The window says that the app may then fetch from every site she allowed. Nothing is written before Allow.

## Why

- One yes, one window (Chris, 2026-12-02): the two rights are asked for together, as she means them.
- The window decides, not the refusal: an app that may not fetch holds no slot of her fetch key (0071), so the server can't read her sites at the refusal; her session can.
- Site first, then app: the site is what is refused for its input, and a window cancelled after such a refusal leaves nothing allowed; a site saved before a failed app switch is not saved twice.
- Lost: a per-site grant for one app (narrower, but 0071 keeps one fetch key per person, so "May fetch" stays per app; a record of its own if people ask); the app's switch on the consent page alone (it doesn't help an app already connected).

## Consequences

- An agent's first fetch costs one refusal and one Allow; the second refusal remains only for a later host that none of her sites covers.
- The window states the scope of "May fetch" every time, so allowing an app for one host doesn't hide that it reaches the others.
- A link may be an agent's: it can only open the window; the app, the host and what Allow means stand in its title and text.
