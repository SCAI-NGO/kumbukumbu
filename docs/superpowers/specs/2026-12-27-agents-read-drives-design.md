# Agents read a drive only where its owner allows it

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decided by:** Chris (agents only read drives, and only where allowed)
- **Records:** [0227](../../adr/0227-agents-read-a-drive-only-where-its-owner-allows-it.md)
- **Changes:** [WebDAV drives](2026-12-13-webdav-drives-design.md) §7 and [Writing to drives](2026-12-22-writing-to-drives-design.md) §5

## 1. What changes

| | Until now (1.1.0 pre-releases) | From now on |
|---|---|---|
| Agent reads a drive | with a right on it | with a right on it **and** the drive's switch "My agents may read this drive", off at first |
| Agent changes a drive | proposes one file, the person approves | refused |
| Person reads and changes a drive | as designed | unchanged |

An **agent** is an API key or an app connection. A device's key and a WebDAV share never open a drive (ADR 0203).

## 2. Why

- A vault holds what the person chose to put into Kumbu². A drive is a window onto folders that existed before, often with
  other people's files, and what an agent reads goes to its AI provider. That deserves a decision of its own, made at the
  drive, where the folders are in sight, and not only a cell in a key's table of rights.
- A drive's files may come from others, so they may hold instructions meant for an agent. The safe state is the default.
- Agents' proposals brought little for what they cost: one file at a time, Markdown and Python only, each approved by hand;
  and an approved upload could still carry private text into a folder whose readers Kumbu² can't name (ADR 0212).
- Drives aren't in any release yet, so nobody loses something they rely on.

## 3. Reading

- The switch is stored with the drive's settings, sealed under its vault key, as "Allow changes" is. Off where nothing is
  stored: drives made with a pre-release start off as well.
- **One place enforces it:** where an agent's credential opens its vaults (`ApiKeyCredential`, `ConnectionCredential`). A
  drive that is switched off isn't among them, so no command, tool, search or route has to ask again.
- To the agent the drive then isn't there, as a vault its key wasn't given. *(Claude's call: a line "there is a drive you
  may not read" would only invite it to ask for access.)*
- It takes effect with the agent's next request, both ways. The key's right stays stored, so switching on again needs no
  new key.
- Switching on takes the password window (security architecture §6), as widening a connection's rights does: keys and
  connections that name the drive already can read it from then on. Switching off takes nothing.
- "Not for AI" stays what it is (ADR 0144): a mark that asks and warns. The switch refuses.

## 4. Changing

- `write`, `edit`, `rm`, `upload` and every other change on a drive get the drive's one sentence: its files live on another
  server, agents only read, and text worth keeping goes into a vault. Nothing is asked of the drive's server for it.
- The proposals for drives go, with their review page and the states that existed for them. A proposal for a drive left
  over from a pre-release is no longer listed; it expires after 7 days as before.
- The record of changes keeps its format: entries of a pre-release that name an agent stay readable.

## 5. The web app

- **The drive's settings** get the switch below the table, above "Allow changes", in the same shape, with what it means:
  what the agents can read then, where it goes, and that files others can change may hold instructions for an agent.
- **A key's or connection's rights:** a drive offers None and Read. With Read on a drive that is switched off, its row says
  that agents can't read it until that is allowed in the drive's settings. *(Not a second switch there: one place to
  decide.)*
- **The mixing warning** (a credential that covers text from others and a private vault) counts a drive as written by
  others, as Kumbu² can't tell who writes there. The vault Skills no longer counts as a private one: every agent starts
  with it, so the separate key the warning advises would be warned about as well. *(Claude's call.)*

UX, walked through as someone who gives an existing key a drive (sees at once why it doesn't work yet, and where to change
it) and as someone who opens the drive's settings for the first time (reads what it means before the switch, finds it off).

## 6. Tests

An agent's key and a connection: not listed and not readable while off; readable after on; gone again after off. Every
write refused with nothing asked of the server. A new password or other folders keep the switch. The isolation matrix has
the new route. Web: the switch, the row's line, the offered rights, the warning.
