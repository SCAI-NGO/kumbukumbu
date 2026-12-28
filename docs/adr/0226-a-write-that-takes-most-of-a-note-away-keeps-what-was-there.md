# 0226. A write that takes most of a note away keeps what was there

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decided by:** Claude (the numbers), after Chris asked for a guard against saves that empty a note

## Context

Writes of one writer close together are one version (concept §4), so what a session wrote in between is in no history.
That is right while a text grows. But some programs empty a file before they write it, over WebDAV above all, and when the
second step never comes (the line drops, the disk is full), the note is empty and up to an hour of work is nowhere. An
attachment is guarded: an empty `PUT` over it writes nothing.

## Decision

A write within a session keeps the state it replaces as a version of its own if it

- leaves nothing one sees of the note, or
- leaves less than half of it and takes away at least 200 visible characters.

The rule is in `NoteWriter.Next`, so it holds for every way a note is written. If a note was emptied and its text comes
back in the session's next write, within a minute, the version kept for it goes again: it was only a step of that save.

## Why

- **In the writer, not in WebDAV:** the web app, Obsidian and agents write by the same rule, and lose a session the same way.
- **Half, as a drive's proposal warns** (writing to drives design §4): one measure for "most of it is gone".
- **200 characters:** a short list loses half of itself all the time while it is typed. With a version each time, ten of them would push the older ones out.
- **The version that goes again:** a client that empties before every save would otherwise fill the history with one version per save.
- Rejected: an empty `PUT` over a note writes nothing, as over an attachment. An empty note is a valid one, and the person who emptied it would find the text back without a word.
- Rejected: asking before such a write. The programs that do this have nobody to ask.

## Consequences

- A session can leave more than one version of a note, as an upload's already could.
- A history entry carries a mark, `loss`, that says it was kept for this reason only; older entries read as without it.
- A text replaced by another of the same length is still one step of its session: the rule sees how much is there, not what.
- Attachments keep their own guard and their one version per session.
