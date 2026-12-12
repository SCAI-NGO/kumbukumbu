# Fetch keys unreadable at rest

- **Date:** 2026-12-02
- **Decided by:** Chris, with Claude (thread "Encrypt fetch keys at rest"; the promise of ADR 0060 and the 0.8.0 release notes)
- **ADR:** [0071](../../adr/0071-a-persons-fetch-sites-open-only-with-her-own-credentials.md), superseding the storage part of [0060](../../adr/0060-the-server-fetches-only-from-sites-a-person-allowed.md)
- **Builds on:** [Named sources and `sh curl`](2026-11-30-named-sources-and-curl-design.md) §3.2, §3.4

## 1. Scope

In the 0.8.0 preview a person's sites for fetching from the web, hosts and keys, are sealed under a key derived from the server's **curl key**, kept outside the database. Whoever holds both the database and the curl key, the operator or a backup with both, reads every person's keys, also of people who never sign in. 1.0.0 promised to end that: the keys become unreadable at rest without a credential of the person.

In: a fetch key per person; her sites sealed under it; the fetch key reachable from her user key and from each app she lets fetch, and from nothing else; the preview's sites moved over without the person doing anything.

Out: the fetch log entries without a vault and the source confirmations stay under the curl key (they hold no keys, and the server writes log entries for a person's app without her credential); OAuth for sources; per-site grants to single apps.

## 2. Decisions and their reasons

| # | Decision | Reason |
|---|---|---|
| 1 | **A fetch key per person**, 32 random bytes, made the first time her sites are sealed. Her sites, hosts, labels and headers, are one blob sealed under it (AES-256-GCM, bound to her id). | One copy of the sites for every app, as now; a change to a site is one write, never one per app. |
| 2 | **The fetch key is stored only wrapped**: under a key derived from her user key (on her user document, sealed again when the user key rotates, as her TensorX key is), and in a **fetch slot** on each API key and connection that may fetch. | Her sessions open it with the user key; each app with its own credential; the database and the curl key together open nothing. |
| 3 | **An app's slot is wrapped to the app's public key** (P-256, the member slots' DHKEM with HKDF-SHA256 and AES-256-GCM, its own label), not under the app's secret. An API key's key pair is derived from the API key itself (HKDF, so nothing more is stored than the public key); a connection's key pair is random, its private key sealed into each of its token records under a key from that token and carried from token to token at every exchange and refresh, as its vault keys are. | So that "May fetch from the web" can still be switched on at any time for an app made long ago: the session that switches it holds the fetch key and the app's public key, never the app's secret, which the server doesn't keep. A slot under the secret itself would have needed every app to be made or connected again (ADR 0060's cost, which Chris named as a loss). |
| 4 | **"May fetch from the web" stays the switch**, a plain flag on the key's or connection's record, read at every fetch; the slot is what lets an app open her sites. Switching it on makes the slot (the session has both), switching it off removes flag and slot at once. Switching it on is refused for an app whose key no pin vouches for, which can get no slot: it needs a new key or connection (ADR 0170). | The flag keeps working for "any public site" without keys; the slot keeps the keys from anyone who only can write the database, as long as it is wrapped only to a public key her fetch key pinned (ADR 0155: the recorded key is in the clear, and was trusted as found until the audit of 2026-12-10, S10-03). |
| 5 | **The preview's sites move over by themselves**, at the person's next sign-in or the next load of the web app with a kept session, when the settings show her sites, and whenever she saves one: opened under the curl key, sealed under her fetch key, the curl-sealed copy removed in the same write. Until then the server keeps using the curl-sealed copy for her apps, as in 0.8.0. | Nobody adds their sites again and nobody connects again; the preview's exposure ends with each person's next visit, and until then it is no larger than it was. |
| 6 | **An app that may fetch but has no slot yet** is refused with a link: "curl: this app can use your saved sites once you open Kumbu² again: <link to Settings → Fetching from the web> (if it still can't after that, it needs a new API key or connection)". Opening the page (or any sign-in, or loading the web app) makes the missing slots, for every app whose key a pin vouches for. | The error is the way in (ADR 0060). An app without a pinned key gets no slot (ADR 0170): one that existed before 1.0.0 and hadn't been used since the server's upgrade when its person moved over, see §4. A fetch can't tell which case it is, as only her fetch key can. |
| 7 | **An app's public key is learnt when it shows up**: an API key's at creation, or for a key from before 1.0.0 at its first fetch; a connection's when it is authorised, or for one from before 1.0.0 at its next token refresh (within the hour). | The server can't derive it without the app's secret, which it sees only when the app presents it. |

## 3. How it is kept

| Where | Field | Sealed under |
|---|---|---|
| user document | `fetchKey` | `HKDF(user key, "kumbu/v1/fetch-key", user id)`, AAD `fetch-key:{userId}` |
| user document | `fetchSitesSealed` | the fetch key, AAD `fetch-sites:{userId}` |
| user document | `fetchSites` (the preview's, until moved) | `HKDF(curl key, "kumbu/v1/fetch-sites", user id)`, as in 0.8.0 |
| `api_keys` | `fetchPublicKey` | in the clear: the public half of `HKDF(API key, "kumbu/v1/api-key-fetch", key id)` read as a P-256 scalar |
| `api_keys`, `connections` | `fetchSlot` | the fetch key, wrapped to `fetchPublicKey` (DHKEM P-256, info `kumbu/v1/fetch-slot`), AAD `fetch-slot:{userId}:{key or connection}:{id}` |
| `api_keys`, `connections` | `fetchPin` | HMAC-SHA256 under `HKDF(fetch key, "kumbu/v1/fetch-pin", user id)` over the slot's AAD, a zero byte and `fetchPublicKey` (ADR 0155) |
| `connections` | `fetchPublicKey` | in the clear: the public key of the connection's current token family |
| `oauth_tokens` | `fetchPrivate` | `HKDF(token, "kumbu/v1/oauth-fetch", token id)`, AAD `oauth-fetch:{tokenId}` |

A connection's public key is set from the private key its newest tokens carry, at every code, exchange and refresh; whenever it changes, the connection's slot goes in the same write, so a slot present is always one the current tokens open. A slot that doesn't open counts as none.

## 4. Moving over from 0.8.0

1. The server starts; nothing is rewritten (it can't: the user keys aren't there).
2. An app of hers that may fetch keeps fetching with the curl-sealed sites; an API key leaves its public key at that fetch, a connection at its next refresh.
3. At her next visit (sign-in, the web app loaded with a kept session, the settings opened, a site saved) her sites are sealed under a new fetch key, the curl-sealed copy goes, and every app of hers that may fetch and whose public key the server knows gets its slot.
4. An app that hadn't shown up yet is refused once with the link of §2 #6; opening it makes the slot.

The curl key stays: it seals the fetch log entries without a vault and the source confirmations, and opens the preview's sites until their person moves over. A lost or changed curl key no longer touches sites that moved.

## 5. What remains, said honestly

- The operator of the **running** server still sees a key whenever it is used, as for every credential (security architecture §2): the server sends it.
- Whoever can **write** the database can still switch on "May fetch" or "any public site", which only reach hosts without her keys. A public key he records on her app gets no slot, as no pin of her fetch key vouches for it (ADR 0155), except where the pins trust on first use: keys recorded before her preview's sites move. Her switching an app on trusts nothing (ADR 0170).
- A person's sites that never moved over (she never came back) stay readable to whoever holds the database and the curl key, as in 0.8.0.

## 6. Tests (written first)

- The fetch key opens with the user key, not without it; a rotation of the user key seals it again.
- Sites saved after 1.0.0 don't open under the curl key; the preview's sites are moved at settling and the old copy is gone.
- An API key made with "May fetch" fetches with her sites; one switched on later does too, without a new key; switched off, it loses its slot.
- A key from before 1.0.0 (no public key) leaves its public key at its first fetch and gets its slot at the next settling, refused with the link in between.
- A connection carries its fetch private key from code to tokens and across a refresh; one from before 1.0.0 gets a key pair at its refresh.
