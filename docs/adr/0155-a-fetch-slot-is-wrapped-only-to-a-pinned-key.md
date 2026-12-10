# 0155. A fetch slot is wrapped only to a public key her fetch key pinned

- **Date:** 2026-12-10
- **Status:** Accepted
- **Decided by:** Claude, for Chris's review (security audit of 2026-12-10, S10-03)
- **Spec:** [Fetch keys unreadable at rest](../superpowers/specs/2026-12-02-fetch-keys-at-rest-design.md)
- **Supersedes in part:** [0071](0071-a-persons-fetch-sites-open-only-with-her-own-credentials.md) and, for fetch slots, [0149](0149-member-and-fetch-slots-wrap-with-p-256-and-ml-kem-768.md)

## Context

A fetch slot is wrapped, in a session, to the public key recorded in the clear on the API key or connection (`fetchPublicKey`). Nothing bound that key to the person: whoever could write the database could put his own key on any of her apps, set "May fetch" and remove the slot, and her next sign-in or page load wrapped her fetch key to him, which opens every site and key she saved. Writing the first 65 bytes of an app's genuine hybrid key made the next slot P-256 alone, against ADR 0149. Member slots solved the same problem with a pin sealed under the vault key; fetch slots had none.

## Decision

Each API key and connection carries a **pin** of its public key (`fetchPin`): HMAC-SHA256 under `HKDF(fetch key, "kumbu/v1/fetch-pin", user id)` over the slot's associated data (`fetch-slot:{userId}:{key|connection}:{id}`), a zero byte and the key. It is written only where the server holds the genuine key and her fetch key together: when an API key is made (her fetch key is made then if she has none), when a connection is authorised (likewise), when a connection's refresh moves its slot to the hybrid key, and when an API key opens its slot at a fetch. Settling wraps a slot only to a key the pin vouches for, with that key's algorithm: a P-256 slot only where the P-256 key itself was pinned, never to the first bytes of a pinned hybrid key. A hybrid key whose P-256 half alone was pinned (recorded before ADR 0149, its ML-KEM half added since by the app itself, with no slot to move) gets a hybrid slot.

**Keys recorded before pins existed** are trusted once, as found: at the first settling of a fetch key sealed without the **pinned mark**, every recorded key without a pin is pinned, an app that may fetch but hasn't recorded a key yet (from before 1.0.0) gets the pin of no key, which trusts the key it records first, and the fetch key is sealed again with the mark, a byte after the key inside its seal under the user key. A person's first fetch key is made without the mark, so that keys of hers from before it are trusted at the settling that follows; a fetch key made to replace one that doesn't open (only after tampering) is made with it. A rotation of the user key keeps the mark.

## Why

- **A MAC under a key from her fetch key, not a sealed pin under the user key:** the fetch key is at hand in every place a genuine key is (an API key's fetch and a connection's refresh hold it through the slot they open, without any user key), it never changes with a password change or a rotation of the user key, so no pin needs sealing again, and whoever holds it holds her sites anyway, so a pin he could make gains him nothing.
- **Trust once on first use, with the mark inside the seal:** a record from before the change can't be told from a planted one; only trusting it once, at a moment before an attack is likely, keeps every app working without a new key or a new connection. A mark on its own field could be removed by the same database write; inside the seal of her fetch key it can't be, short of putting back an older copy. Lost: asking her to confirm each such app in the web app (a new screen, and a fingerprint nobody can check by eye); refusing every app from before the change (every person makes her keys and connections again).
- **A fetch key made when a key is made or an app connected:** otherwise every key made before her first site would be trusted on first use at that site, a window of months.

## Consequences

- Someone who writes the database can no longer have a slot of her fetch key wrapped to a key of his, or a P-256 slot to an app whose hybrid key was pinned. Settling logs each key it refuses.
- **Accepted risk, trust on first use:** keys planted before a person's first settling after this change (or before her first fetch key), and a key planted on an app from before 1.0.0 before that app's own first fetch or refresh, are trusted. So is anything after putting back older documents (rollback, security architecture §2): an older copy of her sealed fetch key without the mark, or an older "no key yet" pin.
- An app pinned to P-256 alone whose ML-KEM half a database writer replaced gets a hybrid slot that still needs its P-256 private key: safe against a classical attacker, not against a quantum one, as P-256 slots from before ADR 0149 are.
- A fetch key replaced after tampering vouches for no earlier app: those apps need a new key or a new connection to use her sites again, as they need new sites anyway.
- An API key made through `ApiKeys.CreateAsync` without her fetch key (a device's, which never fetches) has no pin.
