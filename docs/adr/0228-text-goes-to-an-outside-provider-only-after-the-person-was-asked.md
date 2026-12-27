# 0228. Text goes to an outside provider only after the person was asked

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decided by:** Chris (one notice per provider; for semantic search, ask first)
- **Supersedes:** [0205](0205-a-vault-names-its-embeddings-provider-by-type-and-the-page-picks-the-connection.md) in part
  (that a vault which never chose follows the admin's default connection without its owner being asked)
- **Spec:** [Asked before text leaves the server](../superpowers/specs/2026-12-27-asked-before-text-leaves-design.md)

## Context

With a key of the server's, an AI action, reading aloud and dictation send text to a company the person may never have
heard of: the admin chose it. With an external default for semantic search, the text of every vault whose owner never
chose went there without her knowing.

## Decision

- **AI actions and voice:** before the first text goes to a provider on the server's key, Kumbu² names the provider, says
  what goes and asks, once per person and provider. The server refuses until she said yes. A key of her own is her yes. The
  admin's own Ollama asks nothing.
- **Semantic search:** a vault follows an external default only after its owner's yes. Until then it is searched by meaning
  with the server's own model. A vault that already has vectors of that provider stays there, and its owner is told once.

## Why

- Whose terms apply to a text is the person's to know before it goes, not after; the admin's choice of a provider doesn't
  tell her.
- Asking once per provider, not per action: what is asked every time is clicked away unread.
- The server holds it back, so that no entry point of the app, now or later, can forget to ask.
- For semantic search, telling alone lost: it sends whole vaults, unasked, and by then they are gone. Moving vaults back
  that are there already would embed them anew and change nothing about what was sent.

## Consequences

- An admin who sets an external default sees vaults arrive as their owners say yes.
- A new provider on the server's keys is asked about at its first use; a changed default asks again.
- What a person was told is among her account's settings, on every device; after a rotation of her key she is asked again.
