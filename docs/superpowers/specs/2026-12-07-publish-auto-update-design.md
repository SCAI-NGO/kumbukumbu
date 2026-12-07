# Automatic updates of a published copy, and settling writes before embedding

- **Date:** 2026-12-07
- **Asked for by:** Chris ("publish um automatic updates ergänzen, mit debouncing wie bei den embeddings")
- **Records:** [ADR 0101](../../adr/0101-a-published-copy-may-follow-its-notes.md), [ADR 0102](../../adr/0102-a-written-note-settles-before-it-is-embedded.md)

## Where we started

- **Publishing** made a snapshot: editing the note never changed the copy, and only Update copy made a new one (publish spec §3.1, Publish 2.0 decision 4, Chris: "ja, eindeutig").
- **Embeddings** had no timer. Every committed write queued the note (`EncryptedNoteStore`, `SearchIndex.Enqueue`); the queue held a note once, indexed its current version, and embedded only chunks whose text changed. So an editor's autosave (800 ms) or an agent writing a note in several steps embedded it again after every save that found the queue empty.

## Decisions

1. **Opt-in per publication, changeable at any time.** Chris: "opt in auch, das sollte der user nachträglich ändern können". A box "Update the copy automatically" in the Publish dialog (off by default), "Update automatically" in the note's publication bar, and the row's menu under Published; `sh publish auto <note> on|off` and `publish add --auto`; `PATCH /api/publications/{vault}/{path}` with `{"auto": …}` and `auto` when publishing.
   - Why opt-in: the snapshot was a promise to the owner that nothing she writes goes out until she says so. A following copy changes that promise, so it is hers to make, note by note.
2. **Two minutes after the last write, at most thirty.** Chris: "bei publish wäre 2 minuten super". The wait restarts with each write of the note (trailing debounce); a note written without pause is updated 30 minutes after the first write of the burst at the latest (my call: a reader should never see a copy hours behind a note being worked on all afternoon).
   - Why two minutes and not the embeddings' seconds: an update is a whole fair copy with its images, in a transaction, with a log entry and a marked version (ADR 0025). A copy taken mid-sentence is worse than one a minute late.
3. **What counts as a write of the copy:** a write of its start note, of a note of its bundle, or of a file the copy holds. The server checks whether the copy is older (the same rule as the yellow bar) and updates only then.
4. **Only the notes the copy holds.** An automatic update walks again and goes out only if the walk takes exactly the notes the copy holds; otherwise nothing goes out and the copy stays yellow until the owner looks at the list and updates by hand. Put to Chris on a card in the thread, recommended and built this way ("Nur Notizen, die schon drin sind"); it keeps Publish 2.0's rule "what was seen is what goes".
5. **Whose writes go out.** Anyone with write access: the owner, members, agents, devices. The box says so ("with whatever anyone with write access wrote"). A writer without "May publish" can't publish, but on a following copy her edit reaches readers; that is what following means, and the owner turned it on knowing it.
6. **Turning it on is a standing permission to update**, so it takes what Update copy takes: the owner, the right to publish, publishing switched on, and the password window in the web app. Turning it off, like Unpublish, takes nothing and works while publishing is switched off. The box stays visible but disabled while publishing is off (Disabled over hidden).
7. **Who the update names.** The copy's last publisher, by the owner's right; logged as an update with the reason `auto`. Automatic updates of one note within an hour fold into one log entry and one vault event, as kept removals do (`KeptFold`): the log keeps only 500 entries.
8. **Locked vault, restart.** The server can only copy an open vault. Nothing is kept across a lock or a restart; every unlock checks the vault's following copies after the same two minutes.
9. **The links in an automatic copy** are made with `Kumbu:PublicUrl`, or else with the origin the owner's session had when she turned following on (kept, sealed, in the publication's entry).
10. **Embeddings settle too.** Chris: "ich glaube wir sollten auch debouncen bei den embeddings… 15-30 sekunden". A written note waits 20 seconds for the writes after it, at most 2 minutes, then goes to its provider's queue as before. Unlock catch-up, a search that finds a note stale, and the trash keep queueing at once. While a note settles it counts as queued (metrics, `IdleAsync`), not in a vault's "N notes left", which is about catching up after a switch.
   - Why 20 seconds: the middle of Chris's range; long enough for an editor's bursts and an agent's multi-step write, short enough that search by meaning still finds what was written a moment ago.

## Shape

- `Debouncer<TKey, TValue>` (server): a trailing debounce per key with a ceiling, on `TimeProvider`; used by both.
- `SearchIndex.Written` debounces; `Enqueue` stays immediate. `IdleAsync` flushes first.
- `VaultCatalog.Written` is raised after each committed write with its paths. `PublicationFollower` (hosted) debounces per written path, then, one vault at a time, updates the vault's following publications that hold those paths through `Publications.UpdateFollowingAsync`.
- `PublicationEntry.Auto` and `Origin`; `PublicationState.Auto`; `UpdateReasons.Auto`.

## UX review

Small: one box in three existing places, no new screen. Checked against the five principles before building: the box sits where Update copy is (no extra click-depth), it says what it does and whose writes go out, and it is disabled with the reason while publishing is off.

## Manual verification

1. Publish a note with "Update the copy automatically" ticked. Open the link in a private window.
2. Edit the note, wait two minutes, reload the reader: the new text and the new time.
3. Keep typing for a few minutes: the reader stays as it was until two minutes after the last save.
4. Untick "Update automatically" in the bar; edit; after two minutes the bar is yellow and the reader unchanged.
5. A bundle following its notes: edit a member, wait, reload: updated. Add a link to a new note in the start note, wait: nothing goes out, the bar is yellow, Update copy shows the list.
6. `sh publish auto /Vault/Note.md on`, `publish ls` shows `auto: on`.
7. Write a note and search for a new word by meaning at once: found by words; after about 20 seconds by meaning too.
