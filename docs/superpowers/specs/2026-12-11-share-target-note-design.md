# Share to a chosen note

- **Date:** 2026-12-11
- **Version:** 1.1.0
- **Decided by:** Chris, with Claude
- **Records:** [ADR 0169](../../adr/0169-a-share-lands-in-the-note-she-picks.md), amending [ADR 0124](../../adr/0124-shared-items-land-in-a-vaults-inbox.md)
- **Builds on:** [Daily notes, templates and capture](2026-12-07-daily-notes-templates-capture-design.md), U4

## Why

Share → Kumbu² from the phone always lands in the vault's `Inbox.md`. Much of what is shared already has a home (a link for a reading list, a photo for a project), and triaging it from the Inbox afterwards is a second trip. The person picks the note at the moment of sharing, with the Inbox one tap away as before.

## Goals and non-goals

- Goals: pick an existing note or make a new one as the target; the last target preselected; the Inbox always offered.
- Non-goals: search in the picker (recently used notes and the folders suffice); a target other than a note (a folder, a heading inside a note); changing where files go.
- Anti-goals: a share that saves without a tap (ADR 0162 stands); a remembered target that survives sign-out.

## Approaches

- **A, chosen:** the vault dropdown stays; below it a note picker for that vault: Inbox, recently used notes, "Choose another note…", "New note…". *Reason (Chris):* the vault is central to how Kumbu² is used, so it stays its own, visible choice, and "Inbox" is plainly the chosen vault's.
- **B:** one picker whose recent list spans all vaults and whose browser starts at the vault list. One tap less, but "Inbox" then always needs a vault beside it, and the vault becomes a detail of the path.

## Design

### The page (`/capture`)

```
Shared items go to   [Work ▾]
Note
 ● Inbox
 ○ Projects / Pump
 ○ Reading list
 Choose another note…   New note…
[Discard]  [Save to Work › Pump]
```

1. **Targets as rows, not a dropdown:** radio rows of at least 44 px. The Inbox is always the first row; below it up to 5 recently used notes of the chosen vault, the most recent first, named by their path in the vault without `.md`.
2. **Save names the target:** "Save to Work › Pump" (the note's title), "Save to Work › Inbox" for the Inbox.
3. **Choose another note…** turns the rows into a folder browser in place, not a dialog over the window: a breadcrumb at the top (the vault, then each folder), the folders first, then the notes; images, PDFs and other files aren't shown. Tapping a folder enters it, tapping a note picks it and returns to the rows with it selected (it shows as a row of its own until saved); "Back" returns without a pick.
4. **New note…** shows a name field and a folder dropdown (every folder of the vault, as in the move dialog; the top level by default). A name that is taken in that folder (ignoring case, as the vault does) is refused with "There's a note named … already"; nothing is appended silently. A name with `/` is refused as in the move dialog. `.md` is added when not typed.
5. **Changing the vault** selects that vault's most recent target, else its Inbox.
6. **A remembered target that is gone** (deleted, moved) or read-only (`readOnlyMine`, `readOnlyOwner`) is left out of the rows; if it was the preselection, the Inbox is selected. Nothing is said: the rows show what can be chosen.
7. **After saving:** "Saved to Work › Projects/Pump.md" with **Open**, as today. The note, also a new one, becomes the vault's most recent target.
8. **Discreet vaults:** their targets show only while the vault is revealed, as the vault itself does today (they come from the vaults offered).

### What is written

- Into an existing note: the share's entry (the same timed list item as in the Inbox) at the end of the note, written against the version read and retried on a conflict, as `Inbox.md` is today.
- Into a new note: `# <name>`, a blank line, then the entry; written without a version, so it only creates: if a note of that name appeared meanwhile, the save fails with the server's answer and nothing is overwritten.
- Into the Inbox: unchanged (`Inbox.md`, created with `# Inbox`).
- Files stay where they go today, `Inbox/` of the chosen vault, and are embedded or linked in the entry, whichever note it goes to. *Reason:* "everything else as before" (Chris); files in a project's folder would scatter shared files across the vault, and `Inbox/` keeps one place to tidy them.

### What is remembered

- Per device, in local storage, under `kumbu.capture.targets`: for each vault, its targets as note paths, most recent first, at most 5 kept per vault. The Inbox isn't stored in it: it is always offered, and a vault with no list starts at the Inbox. The vault chosen last stays under `kumbu.capture.vault`.
- Both go at a session's end (`forgetCaptures`), as the vault does today (L10-12): the next person at the device sees neither.
- Only preselected, never saved to without a tap (ADR 0162).

## Hand tests

1. Share a link, pick a note via Choose another note… in a subfolder, Save: the entry is at the end of that note; share again: that note is preselected.
2. New note… "Reading list" in a folder: the note is made with its heading and the entry; a second New note… with the same name is refused.
3. Share two photos to a note: both land in `Inbox/`, embedded in the entry in that note.
4. Change the vault: its own last target (or Inbox) is selected.
5. Delete the remembered note, share again: Inbox is selected, the note isn't offered.
6. Sign out and in: no recent targets, Inbox selected.

## Left to the builder

The component split, the wording of the browser's empty folder ("No notes here"), and how long the rows' labels are cut.
