# 0128. A published link may expire and ask for a reader password

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris, with Claude
- **Spec:** [Agent interop and link access](../superpowers/specs/2026-12-07-agent-interop-and-link-access-design.md)

## Context

A published note's link worked until its owner withdrew it, and anyone holding it read the copy. Owners asked for a link that ends by itself and for one that a forwarded copy of the link alone doesn't open (gap report T4).

## Decision

A publication may carry an expiry and a reader password, both chosen in the Publish dialog and changed under Link settings.

- **Expiry:** a time in the publication's document, in the clear, which the reader endpoint and AI links look up with the lookup id. Past it, the link answers as a withdrawn one; the copy stays, so a later expiry opens it again. `sh publish add --expires` and `publish expires` set it too.
- **Reader password:** 8 to 256 characters, turned by Argon2id into a lock kept in the reader slot, sealed under the code's reader key. The reader endpoint asks for it (`403`, `reader-password-needed` or `-wrong`), tries it at most 5 times a minute per publication from any address, and counts a wrong one as a wrong code. The reader cookie then carries the code and a proof derived from the lock and the code (HKDF), never the password; a new lock voids every proof. Set in the web app only, never through `sh`.
- What widens the way in (a later expiry or none, a new password or none) takes the password window, as Update copy does; what narrows it doesn't.

## Why

- The expiry in the clear: the endpoint has to know before anything opens, and a time tells nothing of the note. Deleting the copy at expiry lost: an owner who wants it back would have to publish anew and send a new link.
- The lock inside the reader slot rather than beside it: the database alone doesn't show that a link is locked, and an offline guess of the password needs the code too. A key derived from the password that seals the slot itself was weighed; it would force every reader through Argon2 on each request, or put a derived key in the cookie, and gives no more than the slot already does, as the code is the first secret.
- 5 tries a minute per publication, from anywhere: a guess spread over many addresses gets no more. The cost is that a stranger can hold a locked link shut for a minute at a time; the owner can then change the password.
- Not through `sh`: a password typed to an agent passes its provider.

## Consequences

- A cookie set before a password change asks again; a cookie without proof for a locked link is refused.
- An AI link made from a locked copy reads it for its hour without the password: a reader who had the password chose to hand it on.
- Readers of a locked link need a second channel for the password; the dialog says so.
