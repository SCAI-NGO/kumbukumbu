# 0158. Client assertions' `jti`s are kept in MongoDB

- **Date:** 2026-12-10
- **Status:** Accepted
- **Decided by:** Claude, fixing finding S10-06 of the 2026-12-10 security audit; confirmed by Chris (2026-12-10)
- **Spec:** none; ADR 0130 and this record

## Context

ADR 0130 takes a `jti` once and kept the ones seen in memory, at most 100,000 on the server and 1,000 per client. Anyone can bring clients of their own: metadata documents on their host that declare `private_key_jwt` with keys they hold. Each verified assertion was remembered before the grant failed, so a stranger with a few thousand client ids could fill the server-wide count, and from then on every key-bound client (ChatGPT) was refused as a replay. ADR 0130 also accepted that a restart forgets the `jti`s.

## Decision

The `jti`s seen are kept in MongoDB (collection `oauth_jtis`), one document per client and `jti` under the SHA-256 of both, until the assertion expires (`exp` plus 60 seconds), removed by a TTL index. A `jti` already there and not yet expired is a replay; one expired but not yet removed is taken again. There is no count per client or per server. This supersedes ADR 0130 in that part.

## Why

- **No shared cap:** nothing one client sends can refuse another client's assertion, which a cap in memory can only approximate (refusing or evicting the largest holder punishes the busiest real client, ChatGPT, and finding it costs a scan of every client).
- **Restarts:** the guard now survives a restart, closing the one-replay window ADR 0130 accepted.
- **Bounded by the limits already there:** an insert follows a verified signature, and the token endpoint limits failures per network and client id and fetches of new client ids per address (finding L10-01), so what one network can leave is bounded; each document is a hash and a date.
- Lost: keeping it in memory with fairness rules (above); a distinct-clients cap per network on its own (several networks still fill a server-wide count).

## Consequences

- One MongoDB insert per assertion, a write the token endpoint already pays for its grant.
- Many networks together can still add documents for an hour each; disk, not a lockout.
