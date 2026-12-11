# 0170. An app without a pinned key gets no fetch slot, whatever she switches

- **Date:** 2026-12-11
- **Status:** Accepted
- **Decided by:** Chris, on Claude's recommendation (security review of 2026-12-11)
- **Spec:** [Fetch keys unreadable at rest](../superpowers/specs/2026-12-02-fetch-keys-at-rest-design.md)
- **Supersedes in part:** [0155](0155-a-fetch-slot-is-wrapped-only-to-a-pinned-key.md): its way in for an app no pin vouches for (her switch, the pin of no key and the tag)

## Context

ADR 0155 wraps a fetch slot only to a public key a pin of her fetch key vouches for. For an app without such a pin (from before pins, from before 1.0.0, or a connection whose tokens lost their key pair) it kept one way in: her "May fetch: on" gave the app the **pin of no key**, and the next key the server saw the app itself show, marked by a **tag** under the curl key, was trusted and pinned by the next settling.

Neither part holds against someone who writes the database, the one that way was built to keep out:

- **The server sees whoever the database says the app is.** An API key is recognised by a lookup value and a sealed name, both derived from the presented key alone and both stored in its record. Rewritten for a key string of his own, the record answers to him under her key's id; one fetch, and the server tags *his* public key as shown by the app. A connection rests on its token record, the token's own key pair and a vault slot, all of them database content derived from the token, so the same holds there.
- **Her switch can be replayed.** The pin of no key is one fixed value for each app and fetch key. Whoever read it once, in the database or a backup, can put it back at any time, with the slot and the key removed: no act of hers is needed a second time.

With both, the next settling wrapped her fetch key, and so every site and key she saved, to a key of his.

## Decision

There is no trust on first use for an app's key after its birth. Settling wraps a slot only to a recorded key that a pin of her fetch key names: the key itself, or the P-256 half of a hybrid key (ADR 0155). The pin over an empty key vouches for nothing, wherever it still stands. The tag (`fetchShown`) and its key under the curl key are gone.

Her "May fetch: on" for an app that can never get a slot as it stands is **refused**, with what to do: an API key whose recorded key no pin vouches for, or that has none recorded, needs a new key; a connection whose recorded key no pin vouches for needs connecting again. The switch doesn't stay on. A connection without a recorded key isn't authorised yet and keeps its switch: its key is pinned when it is authorised.

When the 0.8.0 preview's sites move, the keys recorded by then are still pinned as found (ADR 0155's accepted risk, anchored in the preview's copy of her sites); an app that hasn't shown its key by then gets no pin.

## Why

- **Nothing the server can see tells her app from his.** Every credential an app presents is checked against database content, by design: the server keeps no secret of its own that could vouch for one (security architecture §2). A mark of "the app showed this itself" is therefore a mark of "someone the database vouches for showed this", which is what the pins exist not to rely on.
- **A new key or connection is pinned at its birth, in her session, where the genuine key and her fetch key are together.** That is the one moment the server knows whose key it holds, and making a new key or connecting again reaches it for any app. The cost falls on apps from before pins that hold no slot: instances of the 0.8.0 preview and of 1.0.0's first pre-releases.
- **Refusing the switch rather than leaving it on without effect:** a switch that is on while the app keeps answering "open Kumbu² again" has no way out that she could find; the refusal names it.
- Lost: **making the pin of no key single-use or short-lived** (closes the replay, not the first use, which he can provoke by removing the app's slot and pin so that she switches it on again); **tagging only for a caller that also opened a vault** (a vault document and a slot on it are database content too); **keying an API key's lookup with a server secret** (does nothing for connections, and gives the server a secret every key depends on); **a pairing code** (her switch wraps her fetch key under a code shown once, which the app presents at its next fetch: sound, as the code is never in the database, but a new step in the interface and new cryptography on the day before a release; planned for 1.1.0, where it can give back what this record takes).

## Consequences

- Someone who writes the database can no longer have her fetch key wrapped to a key of his through an app she switched on, nor by putting an old pin back. What ADR 0155 accepts stays: keys recorded before her preview's sites move.
- An API key or connection from before pins without a slot no longer fetches with her sites, whatever she switches: she makes a new key or connects the app again. An app of the 0.8.0 preview that hadn't fetched between the server's upgrade and her first visit is among them.
- The fetch refusal for an app without a slot can't tell the two cases apart (only her fetch key can, and a fetch holds none), so it names both: open Kumbu² again, and if that doesn't help, a new key or connection.
- Records keep a `fetchShown` or a pin of no key they already had; nothing reads them.
