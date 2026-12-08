# Watch a note or folder (T3)

Run 2, stream WS-D. Gap report item T3. Decision record: [ADR 0139](../../adr/0139-a-person-watches-notes-and-folders-for-others-changes.md).

## Goal

The owner of a vault, or a member, picks a note or folder and later sees how many changes others made there since she last looked. "Others" includes her own agents: seeing what they did is the point.

## Decisions (Chris approved the defaults on 2026-12-08)

1. **Storage:** per person on the server, not in the vault's Markdown. Watching is personal and does not sync into Obsidian.
2. **What counts as a change:** every version written by anything but her own browser sessions. That includes agents running with her own keys, her Obsidian device, WebDAV shares and other members. Quick writes of one writer are one version, as history already keeps them.
3. **Display:**
   - What's on gets a "Watched" section with one row per watched note or folder and its count of changes.
   - A folder's row unfolds to its changed notes, most recently changed first.
   - The count goes into What's on's badge in the dock, and into the vault's share on the vault switcher.
4. **When a count clears:**
   - Opening a note clears its count, in its own watch and in every watched folder above it.
   - A folder's count clears note by note, and all at once with "Mark all seen".
5. **Moves and deletions:**
   - A watch follows its note or folder when moved, by the moves on record (kept 30 days).
   - A deletion shows once ("Deleted, so no longer watched"), and then the watch ends.
6. **Notifications:** none. No mail and no push.
7. **Agents:** `history --since last` (ADR 0129) stays their way in. `sh watch` is not added in 1.0.0.

## Server

`Accounts/Watches.cs` stores the watches in the collection `watches`:

- One document per person and vault, holding `user`, `vault`, `sealed` and `rev`.
- `sealed` is a JSON list of `{kind, path, seen, notesSeen?}`, sealed under a key derived from the user key (label `kumbu/v1/watches`, context `watches:<user>:<vault>`).
- Writes are compare-and-swap on `rev`, with retries.
- There are at most 50 watches per vault. A folder remembers at most 500 notes seen one by one.
- The documents are deleted with the vault and with the account.

`Api/WatchApi.cs` serves the routes below. All of them are for sessions only, and a hidden discreet vault answers as no vault.

| Route | What it does |
|---|---|
| `GET /api/watches` | `{watches: [{vault, path, kind, count, gone?, notes?: [{path, count}]}], count}` |
| `PUT /api/watches/{vault}/{**path}` | Body `{kind: "note" \| "folder"}`. Answers 404 when there is no such note or folder, and 400 for the vault itself or an archived path. |
| `DELETE /api/watches/{vault}/{**path}` | Ends the watch. |
| `POST /api/watches/seen/{vault}/{**path}` | Marks a note seen, or all of a watched folder. Writes nothing when no watch covers the path. |

`GET /api/watches` also does the following:

- It follows moves: a note through `FindMoveAsync`, hop by hop; a folder through the latest move out of it. It writes the new path back.
- It answers a deleted watch once, with `gone: true`, and removes it.
- For a folder, it reads only the notes whose stamp is newer than when they were last seen.

## Web app

- `watch/api.ts` holds the query `["watches"]`, the toggle, "seen", and `useSeenOnOpen`. That hook marks the open note seen only when a watch counts changes for it, so opening an unwatched note sends no request.
- `watch/WatchItem.ts` adds the "Watch for changes" switch to the note menu (`useNoteActions`) and to the folder menu (`TreeDrawer`). It is not in the vault's own menu.
- `watch/WatchedSection.tsx` is the section below What's on's agenda.
- `calendar/useBadge.ts` adds the watches' counts to the badge.
- The strings are in their own namespace, `watch`, in all 11 locales.

## Manual verification

1. Open a note and choose "Watch for changes" in its menu. The item shows ticked.
2. Change the note yourself in the browser. What's on › Watched shows "Nothing new since you last looked".
3. Have an agent (an API key, or Claude through the connector) change the note twice, more than 10 minutes apart. Watched shows "2 changes", and the dock's What's on badge goes up by 2.
4. Open the note. Its count clears.
5. Watch a folder and have an agent change two notes in it. The folder's row shows the sum and unfolds to both notes. Open one of them, and only the other is left. "Mark all seen" clears the rest.
6. Move the watched note to another folder. Watched shows it under its new path.
7. Delete it. Watched shows "Deleted, so no longer watched" once. Reload, and it is gone.
8. As a member of a shared vault, watch a note there. The owner's writes count, and the owner sees nothing of your watch.
