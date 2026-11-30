# 0057. The agents' replace is the web app's replace across notes

- **Date:** 2026-11-30
- **Status:** Accepted
- **Decided by:** the maintainer, on Claude's proposal
- **Spec:** [find and replace](../superpowers/specs/2026-11-30-find-and-replace-design.md)

## Context

The web app gets find and replace: in one note (Ctrl+F, Ctrl+H) and across a vault or folder (Ctrl+Shift+F), with regular expressions and their groups. Agents already replace across notes through the `replace` tool: literal text, a preview with a plan token, then one batch that changes every note at its previewed version or none, in the writer's changeset, with warnings about links the change would break.

## Decision

A replace across notes, from an agent or from the web app, runs through one engine on the server, `Replacer`. It learns regular expressions (JavaScript's replacement syntax, `$1` and `$<name>`, with a time limit per match) and case-insensitive matching, and its preview becomes a structured result: the tool renders it as text, a session-only REST endpoint returns it as JSON. The web app's apply may leave out whole notes of the plan; a note is changed whole or not at all. The find bar inside one note runs in the browser, on the same rules.

## Why

The guarantees that make a replace across many notes safe (all or nothing, the versions it was previewed at, one changeset to go back to, the link warnings) live in `Replacer`; a second engine in the browser writing note by note would have none of them and drift from the first. Calling the MCP tool from the web app and parsing its text would make text written for models an API by accident. One note, in contrast, is already in the browser, edited as text with its own undo, and must work offline: there a server round trip buys nothing.

## Consequences

Agents get regex and case-insensitive replace for free, and what a person can do across a vault an agent can do too. The preview and the apply of the web app are the same code, so the preview shows what is applied. Two regex dialects meet (.NET on the server, JavaScript in the bar): the engine accepts only JavaScript's replacement syntax and tests on both sides keep the common cases equal; exotic constructs may still differ between the bar and the vault. A vault replace needs a connection.
