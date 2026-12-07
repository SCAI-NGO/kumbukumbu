# Fetching from the web out of preview

Date: 2026-12-07. Status: decided by the maintainer for 1.0.0. Builds on the named sources and curl spec (`2026-11-30-named-sources-and-curl-design.md`, ADR 0060) and the fetch keys at rest spec (`2026-12-02-fetch-keys-at-rest-design.md`, ADR 0071).

## Why

0.8.0 shipped `sh curl` and named sources as a **preview**: a badge in Settings › External › Web fetching, "a preview" in `help curl`, `help`, the tour, the README and the security architecture. What made it one was the work the preview's notes promised for 1.0.0, all of which is now on `master`:

1. **Keys unreadable at rest** (#484, ADR 0071): a person's sites are sealed under her fetch key, opened only by her own credentials. The preview's warning in the site dialog, "whoever runs this server can read the key … 1.0.0 changes this", is no longer true.
2. **Hardening**: public addresses only, the limits, the allow-list per person, the fetch log and the confirmation of sources someone else wrote (#452, #475), through the pre-release audits.

## What "out of preview" means here

- **The wording**: the badge and its "Tell us what you use it for" link go from the settings page; "preview" goes from `help curl`, the command's summary, `help`, the tour, the README and the security architecture. The 0.8.0 preview stays named where it is history: the sites saved then, under the curl key, until their person comes back.
- **The key warning says what is true now**: "Whoever runs this server sees the key while an app of yours uses it. Use one the site lets you limit and revoke." The operator of the running server sees every credential in use (ADR 0071, Consequences); a key the site lets you limit and revoke is still the advice.
- **Still off by default** (`KUMBU_CURL=false`). *Why:* the switch is not the preview's; it decides whether the server reaches out to the web on people's behalf at all, which is the operator's call for their network (ADR 0060, "For the admin, the network"). `KUMBU_CURL_ANY_HOST` stays off by default for the same reason.

## Not in 1.0.0

**OAuth for sites.** ADR 0060 deferred it to 1.0.0. Estimated on 2026-12-06: the authorisation code flow with PKCE, a callback, refresh token rotation under concurrent fetches (re-sealed under the fetch key) and its UI come to about 7 to 9 days; the client credentials grant alone to about 2.5 to 3. *Decided by the maintainer on 2026-12-06: no OAuth in 1.0.0.* A key or token per site covers what agents fetch today; OAuth comes later with its own record. Whoever builds it: the fetcher reaches only public https addresses, so its tests need an in-process fake provider, and a hand test a public provider or a development-only loopback switch like `Kumbu:OAuth:AllowLoopbackClients`.

## Tests

Changed first: the settings page shows no Preview badge and no feedback link, the dialog's caution says the new sentence (`Fetching.test.tsx`); `help curl` no longer says "preview" (`CurlCommandTests.cs`).
