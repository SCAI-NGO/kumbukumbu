# 0130. OAuth clients by metadata document may sign in with private_key_jwt

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris, with Claude
- **Spec:** [Agent interop and link access](../superpowers/specs/2026-12-07-agent-interop-and-link-access-design.md)

## Context

Kumbu² accepted clients identified by a client metadata document (CIMD) only as public clients (`token_endpoint_auth_method: none`). ChatGPT's document declares `private_key_jwt` with a `jwks_uri`, so its default sign-in failed with "the app could not be identified", and users had to switch it to dynamic registration.

## Decision

A metadata document may declare `private_key_jwt` (RFC 7523), with its keys at a `jwks_uri` of the client id's own origin (no inline `jwks`) and RS256, PS256 or ES256. Such a client's codes and refresh tokens are bound to it: `/token` takes them only with a client assertion, checked for its pinned algorithm, a key from the client's JWKS, issuer and subject equal to the client id, an audience of the token endpoint or the issuer, a lifetime of at most an hour and a `jti` used once. The JWKS is fetched as documents are (public addresses only, no redirects, 64 KiB, an hour's cache, an unknown `kid` refetched at most once a minute). Refusals say why on the consent page, in the person's language.

## Why

- Supporting it properly rather than telling people to pick DCR: the default of a large client should just work, and a signed token request is stronger than a public client's.
- The JWKS on the client id's origin: whoever controls the document's host controls the client anyway; another origin would let a document point at keys it doesn't own.
- Bound tokens: a code or refresh token stolen from such a client is useless without its private key.

## Consequences

- Discovery lists `private_key_jwt` and the three algorithms.
- The `jti` replay guard lives in memory: after a restart, an assertion within its hour could be replayed once, only together with a valid code or refresh token.
