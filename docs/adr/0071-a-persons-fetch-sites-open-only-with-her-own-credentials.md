# 0071. A person's fetch sites open only with her own credentials

- **Date:** 2026-12-02
- **Status:** Accepted
- **Decided by:** Chris, with Claude
- **Spec:** [Fetch keys unreadable at rest](../superpowers/specs/2026-12-02-fetch-keys-at-rest-design.md)
- **Supersedes in part:** [0060](0060-the-server-fetches-only-from-sites-a-person-allowed.md), where the sites are sealed under the server's curl key

## Context

In the 0.8.0 preview a person's sites for fetching from the web, with the keys she saved for them, are sealed under the server's curl key, so that any app of hers that may fetch can use them without her credential. Whoever has the database and the curl key, the operator or a backup holding both, reads every person's keys. ADR 0060 and the 0.8.0 release notes promised that 1.0.0 ends this.

## Decision

Each person gets a random **fetch key**; her sites are sealed under it. The fetch key is stored only wrapped: under her user key, and in a **slot per app** that may fetch, wrapped to that app's P-256 public key. An API key's key pair is derived from the key itself; a connection's is random, its private key carried in its token records from token to token. Switching "May fetch from the web" on makes the app's slot, in the session, which holds the fetch key and the app's public key; switching it off removes the slot. The preview's sites move under the fetch key at the person's next visit, by themselves; until then the curl-sealed copy keeps working.

## Why

- The promise (Chris, 2026-11-30): keys unreadable at rest without a person's credential, as vault content is.
- Slots wrapped to a public key, not under the app's secret: "May fetch" stays a switch that works at any time for any app, and no app connects again. 0060 counted reconnecting every app as the price of per-app slots; with a key pair per app nobody pays it.
- One fetch key per person, not the sites sealed per app: a site saved is one write, and every app sees the same sites.
- Lost: slots under the API key or token itself (every app made or connected again to switch "May fetch" on); sealing the sites under the user key alone (apps fetch while nobody is signed in, so they need a way of their own); a migration at start-up (the server has no user key then).

## Consequences

- A database dump and the curl key together open no site that moved over; the operator of the running server still sees a key while it is used, as for every credential.
- Writing the database can still switch on "May fetch" or "any public site", but that reaches only hosts without keys: no slot, no sites.
- An app from before 1.0.0 that hadn't shown up since the upgrade when its person moved over is refused once, with a link to the settings, whose opening makes its slot.
- The curl key stays for the fetch log entries without a vault, the source confirmations and the sites that haven't moved yet; losing it no longer costs anyone their moved sites.
- A rotation of the user key seals the fetch key again, as it does the TensorX key.
