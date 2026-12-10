# 0155. A fetch slot is wrapped only to a public key her fetch key pinned

- **Date:** 2026-12-10
- **Status:** Accepted
- **Decided by:** Claude, for Chris's review (security audit of 2026-12-10, S10-03)
- **Spec:** [Fetch keys unreadable at rest](../superpowers/specs/2026-12-02-fetch-keys-at-rest-design.md)
- **Supersedes in part:** [0071](0071-a-persons-fetch-sites-open-only-with-her-own-credentials.md) and, for fetch slots, [0149](0149-member-and-fetch-slots-wrap-with-p-256-and-ml-kem-768.md)

## Context

A fetch slot is wrapped, in a session, to the public key recorded in the clear on the API key or connection (`fetchPublicKey`). Nothing bound that key to the person: whoever could write the database could put his own key on any of her apps, set "May fetch" and remove the slot, and her next sign-in or page load wrapped her fetch key to him, which opens every site and key she saved. Writing the first 65 bytes of an app's genuine hybrid key made the next slot P-256 alone, against ADR 0149. Member slots solved the same problem with a pin sealed under the vault key; fetch slots had none.

## Decision

Each API key and connection carries a **pin** of its public key (`fetchPin`): HMAC-SHA256 under `HKDF(fetch key, "kumbu/v1/fetch-pin", user id)` over the slot's associated data (`fetch-slot:{userId}:{key|connection}:{id}`), a zero byte and the key. It is written only where the server holds the genuine key and her fetch key together: when an API key is made and when a connection is authorised (her fetch key is made then if she has none, whether or not fetching is switched on), when a connection's refresh moves its slot to the hybrid key, and whenever an app opens its slot at a fetch and its pin doesn't vouch for its own key. Settling wraps a slot only to a key a pin vouches for, with that key's algorithm: a P-256 slot only where the P-256 key itself was pinned, never to the first bytes of a pinned hybrid key. A hybrid key whose P-256 half alone was pinned (recorded before ADR 0149, its ML-KEM half added since by the app itself, with no slot to move) gets a hybrid slot.

An app no pin vouches for (from before pins and without a slot, from before 1.0.0, or a connection whose tokens' key pair no longer opened at a refresh, which then makes a new one while no fetch key of hers is at hand) gets its slot only by **her own "May fetch: on"** for it, in the password window: its recorded key goes, and it gets the **pin of no key**, the pin over an empty key. The next key the app itself shows (an app records its own key whenever the recorded one differs or is missing) is then trusted by the next settling, which pins it. The one other moment recorded keys are trusted as found is **the move of the 0.8.0 preview's sites**: every recorded key without a pin is pinned, and an app that may fetch but hasn't shown its key yet gets the pin of no key, so the preview's apps keep working as design §4 promised.

## Why

- **A MAC under a key from her fetch key, not a sealed pin under the user key:** the fetch key is at hand in every place a genuine key is (an API key's fetch and a connection's refresh hold it through the slot they open, without any user key), it never changes with a password change or a rotation of the user key, so no pin needs sealing again, and whoever holds it holds her sites anyway, so a pin he could make gains him nothing.
- **No automatic trust on first use, but her switch:** a record from before pins can't be told from a planted one, and any mark that trust on first use is over would sit in the database, where removing it (her `fetchKey`, say) restarts trust (found in review). Her "on" is an act of hers that a database writer can't make, and dropping the recorded key makes the app show its own. The preview's move is the exception because its anchor is the preview's copy of her sites, which only the curl key seals and the move removes. Lost: a one-time pass at her first visit after the upgrade, anchored by a mark (removable, as above); asking her to compare a fingerprint (nobody can check one by eye); refusing every such app for good (each would need a new key or connection).
- **A fetch key made when a key is made or an app connected:** so every app from then on is pinned at its birth, whatever the curl switch says.

## Consequences

- Someone who writes the database can no longer have a slot of her fetch key wrapped to a key of his, or a P-256 slot to an app whose hybrid key was pinned, by a settling alone. Settling logs each key it refuses.
- **Accepted risk, trust on first use:** an app holding the pin of no key trusts whatever key is recorded at the next settling after it, so a key planted between her switch (or the preview's move) and that settling is trusted; so is a key recorded on her apps before the preview's move. A rollback (security architecture §2) can put back an older pin of no key, or the preview's copy of her sites, and so reopen that window.
- An app pinned to P-256 alone whose ML-KEM half a database writer replaced gets a hybrid slot that still needs its P-256 private key: safe against a classical attacker, not against a quantum one, as P-256 slots from before ADR 0149 are.
- Apps from before pins that hold a slot pin themselves at their next fetch. Those without a slot, and apps from before 1.0.0 whose person had no preview sites to move, are refused until she switches "May fetch" on for them again. The refusal still says only to open Kumbu² again; pointing it at the switch is a follow-up.
- A fetch key replaced after tampering vouches for no earlier app; each needs her switch again, as she needs to add her sites again.
- An API key made through `ApiKeys.CreateAsync` without her fetch key (a device's, which never fetches) has no pin.
