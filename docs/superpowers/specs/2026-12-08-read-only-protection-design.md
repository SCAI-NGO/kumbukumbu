# Read-only protection for vaults, notes and attachments

- **Date:** 2026-12-08
- **Decided by:** Chris (brief "Schutzgruppe", defaults confirmed 2026-12-08)
- **ADR:** [0147](../../adr/0147-read-only-is-a-sealed-flag-enforced-in-the-store.md)

## 1. What

A vault, a note or an attachment can be marked **read-only**. While it is, nobody changes it: not the web app, not an
agent over MCP, not WebDAV or the Obsidian plugin, and not its owner either. That is the protection: a mark against
intended changes, set and cleared only by a person in the web app.

Read-only and Not for AI (ADR 0144) form the **Protection** group: one place in the vault's menu and in a file's menu,
the two switches side by side. Not for AI on single files follows in its own change (ADR 0148).

## 2. Who sets it

- **The owner's mark** holds for everyone who reaches the vault. Only the owner sets and clears it.
- **A member's own mark** holds for her and her agents only. Every member may set and clear her own.
- **Effective = the owner's mark OR one's own.** The same OR rule as Not for AI.
- **Inheritance:** a vault marked read-only makes every file in it read-only. A file's mark can only add to the vault's,
  never lift it.
- Marks are set and cleared in the web app only (session-only endpoint). No MCP tool, no `sh` command and no WebDAV
  verb touches them, so an agent can never clear one, whatever it is told.

Why the owner's mark binds the owner too: a mark she can step past without noticing protects nothing. Clearing it is one
click in her menu.

## 3. Where it is kept

In the sealed data, never in the frontmatter, where a write could take it away:

- **Vault:** the vault's sealed meta (`VaultMeta`): `readOnly` (the owner's mark) and `readOnlyBy`, the membership ids of
  the members who marked it for themselves.
- **Note or attachment:** its sealed payload, beside its content: the same two fields.

A member's mark is kept by her **membership id**, not by a writer id: each of her credentials has its own writer id, and
her mark must bind all of them. Kept in the vault, her mark binds her agents, which can't open her user document
(unlike her Not for AI vault mark of ADR 0144, which only her web app sees). The price: whoever holds the vault key, the
owner too, could tell that a member marked something. Decided by Chris, 2026-12-08.

A file's marks travel with it when it moves and stay with it in the trash. A copy starts unmarked: it is a new file.

The store ignores the marks of a state a caller hands back: a replace keeps the marks of the stored state, a create
starts without any. Only the marking endpoint changes them (a new revision, no new version: the content is untouched,
so version tokens and history stay as they were).

## 4. Enforcement: in the store, once

Every write passes the store (`EncryptedNoteStore`), whatever route it came by. Two checks there:

1. **Vault:** an effectively read-only vault gives its access the refusal code `protected`
   (`VaultAccess.ReadOnlyCode`), like a vault whose owner is deactivated. `CheckWritable` refuses every write with it, so
   creating, uploading, moving, removing, restoring and writing all fail, and `CanWrite` is false for the caller. The
   owner's level stays `owner`: she still manages the vault (members, name, embeddings, the mark itself).
2. **File:** a commit that replaces, moves, removes or overwrites a file that is effectively read-only for the caller is
   refused as a whole, naming every protected file it touches. That covers `write`, `edit`, `replace`, `mv`, `rm`,
   `archive`, `restore` of a version, `upload` over an attachment, `calendar set|move|close|reopen|unset`, board moves,
   flags, hand-offs, tag renames, changeset reverts and checkpoint restores, from the web app, MCP and WebDAV alike.

The refusal is a 403 with code `protected` and the sentence `<path> is read-only (by you)` or `(by its owner)`.

Reading stays as it is: `cat`, `history`, `diff`, `blame`, export, publishing.

### Exceptions and gentler paths

- **Link rewrites by the system** (Chris, 2026-12-08): when an unprotected note moves and a read-only note links to it,
  the move rewrites the link in the read-only note all the same, as a version of its own with the message
  `link rewrite`. Read-only protects against intended changes; the system's upkeep isn't one. Only `NoteMover` marks a
  batch's replaces as link rewrites.
- **`replace` across notes:** the preview lists read-only notes as `blocked`; the plan leaves them out and reports them.
- **Folders:** `mv`, `rm` and `archive` of a folder holding a read-only file are refused as a whole, naming the files.
- **Restore from the trash** of a file that was marked is allowed (it was removed by someone the mark didn't bind):
  it comes back with its marks.

## 5. What agents see

- `ls /`: a read-only vault says so: `diary/ (read-only)`, beside `shared by …` and `not for AI`.
- `ls -l`: a read-only note or attachment carries `(read-only)`.
- `cat` of a read-only note says `read-only` beside its version token, so an agent doesn't try an edit.
- The server instructions gain one sentence: a read-only mark is the person's; never ask to lift it or to work around
  it.

## 6. The web app

- **Vault menu** (vault page and tree): a group **Protection** with two switches, Read-only and Not for AI.
- **File menu** (tree, note and attachment): the same group. Not for AI on files is added by ADR 0148; until then the
  file group holds Read-only alone.
- The switch shows the caller's own mark. The owner's mark, for a member, shows as on and locked. The tooltip always says
  who set it: "Read-only, by you" / "Read-only, by its owner". A vault's mark locks the switches of its files on.
- Read-only notes open in Read mode, without Write mode; write actions are disabled with the reason as tooltip (disabled
  over hidden). The tree shows a lock symbol on read-only files.
- API: `VaultView`, `TreeNote`, `NoteView` and the file info carry `readOnlyMine` and `readOnlyOwner`;
  `PUT /api/protection` `{ path, readOnly }` sets the caller's mark on a vault (`/Work`) or a file (`/Work/a.md`).

## 7. Not in this change

- Not for AI on files (hidden from agents): ADR 0148, its own pull request.
- Folders as such carry no mark.
- The Obsidian plugin learns nothing new: its writes to a read-only file are refused as a read-only share's are.

## 8. Tests

- The OR matrix: owner, member and each one's agent, against the owner's mark and a member's mark, on a vault and on a
  file.
- Every write of §4 against a read-only file and a read-only vault, through the REST API, MCP (`sh` and the write tools)
  and WebDAV.
- An agent can't clear a mark: no route reaches it, and a write of the frontmatter or of a whole note keeps it.
- `replace` across notes: blocked notes are reported and left as they are, the rest changes.
- A move rewrites the link in a read-only note, as a version with the message `link rewrite`.

## Manual verification

1. Mark a note read-only in the web app; it opens in Read mode, the lock shows in the tree, editing is disabled.
2. Ask Claude over MCP to edit it: refused with "read-only (by you)"; `ls -l` and `cat` show the mark.
3. Rename a note the read-only note links to: the link follows, the history shows "link rewrite".
4. Mark a vault read-only; try an upload, a new note and a WebDAV write: all refused. Clear the mark; all work again.
5. As a member of a shared vault: the owner's mark shows locked; set your own mark on another note; your agent is refused
   there, the owner isn't.
