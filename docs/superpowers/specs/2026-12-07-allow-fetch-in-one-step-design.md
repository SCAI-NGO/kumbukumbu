# Allowing a fetch in one step

- **Date:** 2026-12-07
- **Decided by:** Chris (backlog "Allowing a fetch in a single step, in its own window", 2026-12-02, after step 17 of the 0.8.0 curl hand test; picked for 1.0.0 on 2026-12-07), with Claude
- **ADR:** [0097](../../adr/0097-an-apps-first-fetch-is-allowed-in-one-window.md)
- **Builds on:** [Named sources and `sh curl`](2026-11-30-named-sources-and-curl-design.md) §3.4, §6.2; [Fetch keys unreadable at rest](2026-12-02-fetch-keys-at-rest-design.md)

## 1. Problem

An agent's first fetch with a new app took two refusals and two links: "This app may not fetch from the web. Allow it: <its row in Access>", then, on the next try, "curl: host isn't among the sites you let your agents fetch from. Allow it: <the site form>". Each link worked, but the person went to two places for what she meant as one yes.

## 2. Server: one link from the app's refusal

The refusal of an API key or connection without "May fetch from the web" now names the host and links to the site form with the app along:

`This app may not fetch from the web. Allow it to fetch from grafana.example.com: https://…/settings/fetching?app=key-<id>&add=grafana.example.com&path=%2Fapi%2F`

`app` is `key-<id>` or `app-<id>`, the ids Access gives its rows; `add` and `path` as the site link has always made them (first path segment as the suggested prefix). A device key, a share and the dev token still get the refusal without a link: they never fetch.

*Why the link always carries the host:* the app holds no slot of her fetch key while it may not fetch, so the server can't tell, at the refusal, whether her sites already cover the host. Her session can, so the window decides (§3).

## 3. Web: one window

`/settings/fetching?app=…&add=…[&path=…]` opens one window, once her sites and her keys or connections are loaded:

| Her sites… | The app… | The window |
|---|---|---|
| don't cover the host | may not fetch | **"Let *app* fetch from *host*"**: the site form, filled in as before (host, prefix, key and how it is sent), with a line above it that the app may then fetch from every site she allowed; **Allow** saves the site, then switches the app on |
| cover it (a site of hers with no prefix, or one the link's prefix starts with, a wildcard included; or any public site where that is on) | may not fetch | the same title; which site covers it and whether its key goes along, the same line, **Allow** switches the app on |
| cover it | may already fetch | the same title, "*app* may already fetch from *host*." and **Done** |
| don't cover it | may already fetch, or isn't hers (revoked, another person's id, unparsable) | the site form alone, as before |

- **Allow saves the site, then the app.** Where the app's switch fails after the site was saved, the error shows and Allow asks for the app alone, never a second site. *Why not the app first:* the site form is the part that is refused for its input (a host, a prefix), and a window cancelled after such a refusal should leave nothing allowed.
- **Switching the app on in her session makes its slot** of her fetch key (ADR 0071), so the next fetch opens her sites at once; nobody connects again.
- **The password**: both writes ask for it where it was given long ago, as before; the one prompt covers both.
- **Nothing happens by itself.** The link may be an agent's: the window names the app and the host in its title and says what Allow means; only Allow writes. An app id that isn't hers opens the plain site form, as a link without `app` does.
- Closing the window removes `app`, `add` and `path` from the address and keeps a `confirm`, as before.

## 4. The fetch-log review minors (#452), folded in

| Finding | Outcome |
|---|---|
| The fetch log's period isn't in the address | `?days=` in the address, left out for the default 7, read back on reload and Back |
| `UsageAsync` sorts without a `{user, site, at}` index | the index is `{user, site, at: -1}`, the old `{user, site}` dropped at start-up; the query sorts by site, then time |
| The settings match two server errors by their wording | a site's refusal carries `code` (`hosts`, `prefixes`, `values-again`); the dialog marks the field by it and asks again for every kept value on `values-again` |
| Redacted entries without a vault keep unopenable details | already done: a deleted account's entries without a vault go with it (audit L8-13); a test now pins the one branch that had none |
| Editing another site discards an open form | no longer possible: the form became a modal dialog; a new link while it is open fills it anew on purpose (tested) |
| Prefix lines repeat per host | not found: `curl inspect`, the site rows and the confirmation each print a site's prefixes once |

## 5. UX review

The window is a new block of the settings, so it had a review before this spec; the findings and what was done with each (for Chris to look at in the hand test):

- **U1 One title for every case.** "Let *app* fetch from *host*": the app and the host are the two things she decides on, and the link may be an agent's. Done.
- **U2 Say the scope of "May fetch".** The switch is per app, not per site: allowing an app for one host lets it reach every site she allowed. The window says so in plain words above the button. Done.
- **U3 One button, named for the act.** "Allow", not "Save", where the window allows an app; Cancel beside it. Done.
- **U4 Don't make her add a site she has.** For a covered host the window shows which site covers it and whether its key goes along, instead of a form that the server would refuse as a duplicate. Done.
- **U5 Already allowed is a state, not an error.** A second click on the link shows a status line and Done. Done.
- **U6 Per-site grants for single apps** (an app only for this site) would make the window's promise narrower. Out: 0071 decided one fetch key per person; a later record if people ask.

## 6. Tests

Server: the refusal's text and link for a key and a connection (`FetcherAppTests`, `MayFetchTests`, `CurlCommandTests`); a refused site's `code` (`FetchSitesApiTests`, `FetchSitesTests`); the usage index and the redaction (`FetchLogTests`). Web: the window's four cases, the retry after a failed app switch and the unknown app (`Fetching.test.tsx`); the refused fields by code; the period in the address (`FetchLogPage.test.tsx`).
