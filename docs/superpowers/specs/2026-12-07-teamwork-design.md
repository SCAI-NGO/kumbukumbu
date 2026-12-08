# Teamwork in shared vaults: comments, revert a changeset, rename a tag

- **Date:** 2026-12-07
- **Items:** T1, T2 and U6 of the 1.0.0 gap report (Run 1, workstream WS9)
- **ADRs:** [0125](../../adr/0125-a-comment-is-a-callout-and-mentions-resolve-per-viewer.md), [0126](../../adr/0126-a-changeset-is-reverted-in-one-transaction-around-later-changes.md), [0127](../../adr/0127-a-tag-is-renamed-through-a-previewed-plan.md)

Three things that make working on a vault with others and with agents safe and tidy: a comment that is Markdown and reaches the person it names, an agent's session undone in one step, and a tag renamed or merged everywhere at once.

## 1. Comments as callouts (T1)

### 1.1 The format

A comment is an Obsidian callout of the type `comment`, under the block it speaks of:

```markdown
The pump ran at 690 °C for six hours.

> [!comment] "ran at 690 °C for six hours"
> Is that the sensor on the hot side? @bob, could you check the log?
```

- The title is the commented text in quotes, cut to 60 characters with "…"; without a selection, no title (the callout shows "Comment").
- **No author in the text.** Who wrote it comes from the note's record of who wrote what (blame, ADR 0100's rule): a name written into a shared note would show every member a name the writer labels may not give them (collab design §8.2), and anyone could type it.
- **Resolve** folds it: `> [!comment]-`, as an answered question is folded. Unresolve unfolds (`[!comment]`). Nothing is deleted; the history keeps it anyway.
- `comment` joins the callout types the editor's Callout ▾ and the `> [!` completion offer,, with its own icon (a speech bubble) and the look of a note. Obsidian shows an unknown type as a note, so it reads there as a quote with a title.

Why a callout and no comment store: it syncs to Obsidian, rclone and the offline copy, is sealed with the note, keeps its history, and agents read and write it with the tools they have. The callouts inbox and `sh callouts --type comment` already find it.

### 1.2 Writing one

- **Read mode:** selecting text inside the note shows a small floating **Comment…** button beside the selection (only where the note may be written, only for text of the note itself, not of an embed). It opens the comment dialog: the excerpt, a text field, and the people one may mention as chips (§1.3) that insert `@handle` at the caret. **Comment** writes the callout after the end line of the outermost block that holds the end of the selection (its `data-line-end`), with a blank line before and after, in one save on the version shown (a conflict says so and writes nothing, as a ticked task does).
- **Write mode:** Callout ▾ › Comment, and the completion after `> [!`, as for every callout type. No dialog there: the writer types.
- The resolve control: a comment callout in Read mode shows **Resolve** (or **Reopen** when folded) at the right of its title, where the note may be written; it rewrites the one line, as a task's tick does.

### 1.3 Mentions

- A mention is `@` at the start of a line or after a character that is not a letter, digit, `_`, `.` or `@` (so `a@b.c` is no mention), then 1 to 64 of letters, digits, `_`, `.` and `-`, a trailing `.` or `-` not counted. Compared after NFKC and lower-casing (invariant).
- **Whom a mention names is decided per viewer, on the server, from the names that person already has in that vault** (the Run 1 default "resolved against vault members' aliases", read against the collab design, where members are "another user" to each other):
  - the vault's owner: her username, and her display name without its spaces;
  - a member: her username, and the owner's label for her membership without its spaces.
- **Who can be offered as a chip** follows §8.2 of the collab design exactly: the owner is offered her active members, each by her label (handle: the label without spaces); a member is offered the owner, by display name (handle: her username, which the invitation's peek already showed). A member is never offered other members, and nobody is offered themselves. `GET /api/vaults/{vault}/mentions` (sessions only) answers `[{ name, handle }]`; for an own vault that isn't shared, the empty list (the dialog then shows no chips).
- Nothing tells the writer whether a typed mention matched anyone: that would let a member probe who belongs to the vault.

### 1.4 The callouts inbox

- `GET /api/callouts` gives each callout `mentionsYou` (bool): for a `comment`, whether its title or body (the quote's lines up to its end) mentions the caller by §1.3; false for every other type. It is computed from the caller's own names only; no other name crosses.
- Rows: a comment that mentions you and isn't resolved goes under **Needs you** with a "Mentions you" pill and **Open**; every other comment under **For reference**. Comments get their own chip ("Comment") with a dot colour. The Me window's count of what needs the person counts them.
- The inbox stays read-only (U3 of the UX package): resolving happens in the note.

### 1.5 Agents

`sh help callouts` names the convention: a comment is `> [!comment]` under its block, mentions are `@name`, resolving folds it with `-`. Agents comment with `edit` like any text.

## 2. Revert a changeset (T2)

### 2.1 What it does

In History › Activity, an expanded changeset row (one with an id: rows of restores and seeds have none) offers **Revert this changeset…**. A preview lists every file it would touch and how, then **Revert** applies all of it in one transaction or nothing. The agent banner on a note offers **Revert…**, which opens Activity on the changeset of the note's current state with the preview open.

Per file of the changeset (as the activity row lists it):

| In the changeset | Now | The revert |
|---|---|---|
| changed | still at the version the changeset left | gets its content from before the changeset |
| added | still at that version | goes to the trash |
| deleted | its trash entry (the version deleted) is still there and nothing is at its path | comes back from the trash, with its history |
| restored (back from the trash) | still at that version | goes to the trash again |
| renamed `from` → `to` | still at `to`, at the version the changeset left, nothing at `from` | moves back to `from`, with its content from before the changeset |
| folder added | nothing else will be in it after the revert | its marker goes to the trash |
| folder deleted | its marker's trash entry is there, nothing at its path | comes back |

Attachments follow the same rules as notes.

**Left alone and named** (the preview lists them under "Left as they are", the apply skips them): a file changed since, by anyone (named by the writer labels of §8.2: "another user" to a member), moved on since, deleted since, a path taken since, or whose state before the changeset the history no longer keeps (`beforeLost`). A note's link rewritten by a rename in the changeset is itself a changed file of the changeset, so it goes back with it; if it changed since, it stays, and the preview says so.

### 2.2 Rights and limits

- Sessions only (the web app's feature, as Activity is). Write access to the vault, refused below write as every write is; while the vault is read-only for the caller, the action shows disabled with the reason.
- **Structural files:** a revert that would write a vault's structural files (`/Board/Board.md`, collab design §3.3) needs maintain, refused whole otherwise with the existing sentence, as a checkpoint restore is.
- The preview reads the vault's whole history, as Activity does: it takes a place of `HeavyCallGate` and counts against the history scans of `AccountLimits`.
- A plan lasts an hour (`Plans`, the caller's account only). The apply recomputes the revert and refuses with 409, naming the files, when anything it depends on changed since the preview ("preview again"); the store's revision check guards the commit itself.

### 2.3 How it is written

- One `NoteBatch`, committed with `TryCommitAsync`. The batch gains note restores from the trash (`Restores`: a `TrashedNote` that comes back as a note with its history), mirroring `AttachmentRestores`, in both stores.
- Recorded as a restore: label `Writers.Marked(by, "restore")`, no changeset, so the revert is one row of its own in Activity ("· Restore") and each note's history keeps the state it replaced (`keepCurrent`). Undoing a revert is the per-note restore, or a checkpoint.
- Endpoints: `POST /api/vaults/{vault}/changesets/{id}/preview` → `{ changes: [{ kind: back|trash|restore|move, path, from?, fileKind }], skipped: [{ path, reason: changed|moved|deleted|taken|lost, by? }], plan? }`; `POST /api/vaults/{vault}/changesets/{id}/revert` `{ plan }` → `{ message, reverted }`, 409 `{ error, changed }`. 404 for an id the vault's activity doesn't have.

## 3. Rename or merge a tag (U6)

- **Rename tag…** in the search sheet's tag list (each tag row) and above a picked tag's notes (where tapping a tag chip in a note leads). The dialog asks for the new name, says which vault it acts in (the vault open), and previews every line it changes, by note, before **Rename**.
- What changes: `#old` and every nested `#old/…` in the text (outside code, comments and HTML, as `TagReader` reads tags), and the frontmatter's `tags` (list, inline list or single value). Matching ignores case, as Obsidian's tags do; the new spelling is written as typed. Renaming into a tag that exists is a merge: a frontmatter list that would hold the same tag twice keeps it once.
- The new name must be a tag (`TagReader.IsTag`), without `#`; a rename to itself (same letters and case) is refused as nothing to do.
- Through a previewed plan, as find and replace: `POST /api/tags/rename/preview { path, from, to }` → `{ notes: [{ path, version, lines: [{ line, before, after }] }], total, plan }`, `POST /api/tags/rename { path, from, to, plan }` → `{ notes, versions }`, 409 `{ error, changed }` when a note changed since. Sessions only, write access to the vault; `Board.md` is left out below maintain and named. Applied in one batch under the caller's changeset, so Activity shows it as one change (and T2 can revert it).

## 4. Out of scope

Notifications outside the app (mail, push) for mentions; threads of replies (a reply is a line in the same callout); a comment index; reverting a single file of a changeset (that is the note's own restore); renaming tags across several vaults at once.

## 5. Manual verification

1. In a shared vault, as the owner: select a sentence in Read mode, Comment…, pick the member's chip, write, Comment. The callout sits under the paragraph, with the excerpt as its title.
2. As the member: Me › Callouts shows it under Needs you, "Mentions you". Open goes to the line. Resolve in the note folds it; the inbox moves it to For reference.
3. As the member, Comment… offers only the owner as a chip; typing another name gives no hint whether it matched.
4. Let an agent (API key) change two notes, add one, delete one and rename one. History › Activity › its row › Revert this changeset…: the preview lists five changes. Edit one of the changed notes in between, then Revert: 409, preview again; it now lists that note under "Left as they are". Revert: four go back in one Activity row "· Restore"; the deleted note is back with its history.
5. The agent banner on the edited note: Revert… opens the same preview.
6. Search › tags: Rename `#projekt` to `project/kumbu`. The preview lists frontmatter and inline lines, nested `#projekt/x` becomes `#project/kumbu/x`. Rename; Activity shows one row. Rename `#a` into an existing `#b`: a note with both in its frontmatter keeps `b` once.
7. All of it in German and one other language: no English left in the dialogs.
