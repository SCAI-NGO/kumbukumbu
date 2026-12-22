# Changes outside the person's own vaults

Date: 2026-12-22. Record: [ADR 0208](../../adr/0208-what-isnt-the-persons-own-vault-changes-by-propose-approve-check-keep-write.md).
Builds on [agent write proposals](2026-12-12-agent-write-proposals-design.md) (ADR 0171) and [WebDAV drives](2026-12-13-webdav-drives-design.md).

One principle for everything that isn't the person's own vault: **propose, approve, check, keep, write**. Agents take
all five steps, people the last three. Nothing is destroyed that Kumbu² can't bring back.

This note says what each step means, lists every way content can change against the five, and names what is missing. It
doesn't rebuild what already holds. Points marked (run) were decided while this was written, for the maintainer's review.

## 1. What each step means

| Step | It holds when |
|---|---|
| Propose | The change is stored as before and after, sealed, for its person alone. Nothing is written. |
| Approve | Only a person's web session can say yes, to exactly what was shown. No key, connection or share can. |
| Check | The write names the state it was made for, and isn't made if that state has moved on. |
| Keep | The state replaced or removed is stored where Kumbu² can bring it back from, in the same transaction as the write or before it. If keeping fails, nothing is written. |
| Write | The change is made whole or not at all, by someone whose right covers it. |

**Who is an agent.** An agent API key and a connection. A web session, a paired device and a WebDAV share are people
(ADR 0171), except at `/mcp`, see G3 in §6.

**What counts as outside.** A vault with a membership or invitation that is neither revoked nor left; a skills location
in any vault (for agents); a drive. An external note's text counts as read-only text wherever it is.

**What counts as a change of content.** A note, a file or a folder made, changed, moved or removed, and what is kept of
them (versions, trash, checkpoints). Settings (names, colours, members, rights, marks, watches) aren't, nor is
publishing: it discloses and has rules of its own.

**What "kept" promises.** Ten versions of a note or a file; thirty days in the trash, history included. One writer's
successive writes in one changeset (ten minutes apart at most) are one version: the state before the changeset is kept, the steps within it aren't.
That is a bound of the promise, not a hole in it: the state of any *other* writer is always a version of its own.

**Where it is held.**

- Vaults: `EncryptedNoteStore`. Every write goes through `CheckWritable(vault, access)`, before the vault's gate and
  under it, so an access with a read-only code (`needs-approval` among them) is refused whatever route it came by; the
  revision is compared and the state kept in one transaction.
- Drives: refused in the same store today (`RequireNoDrive`). When writing comes, one writer takes that refusal's place
  and holds steps 3 to 5 for every caller, so no route can leave one out.

## 2. Shared vaults

How to read the columns. *Agent*: **P** becomes a proposal, **R** is refused with `needs-approval`, **–** the
way isn't open to an agent at all. With the person's trust, P and R both become a direct write, which still takes the last
three steps. *Check*: **V** the caller names the version it saw; **T** a plan token over everything the preview showed;
**L** the server reads, changes only the part asked for and writes against the revision read, trying again on the new
state; **S** the store alone compares (nothing is lost, but the caller isn't told of a change they hadn't seen). *Keep*:
**H** the history, **B** the trash (the bin), **N** nothing is replaced.

| # | Way | Agent | Check | Keep |
|---|---|---|---|---|
| S1 | Write or edit a note: `write`, `edit`, `PUT /api/notes` | P by the tools, R over REST | V | H (new: N) |
| S2 | Write a text file (SVG, data, a skill's files) by `write` or `edit` | R | V | H |
| S3 | Upload a file: `upload` and its URL, `PUT /api/files` | R | V | H |
| S4 | Bulk upload `POST /api/upload`, where the person chooses to ask, replace or skip | R | V | H |
| S5 | Find and replace: `replace`, `POST /api/replace` | R | T | H |
| S6 | Rename a tag: `POST …/tags/rename` | – | T | H |
| S7 | Remove a note, file or folder: `rm`, `DELETE /api/notes`, `/api/files`, `POST /api/folders/trash` | R | S (V where a version is given) | B |
| S8 | Move or rename, within a vault or to another; `archive` | R | S | B for a target replaced and for a source leaving the vault; H for links rewritten |
| S9 | Copy: `cp`, `POST /api/copy`, `skills copy`, a skill added or installed, a marketplace install | R | S | N, B for a target replaced |
| S10 | Make a folder: `mkdir` | R | S | N |
| S11 | Take a skill's update: `POST /api/skills/updates/take` | – | T (the source's hash) and V | H, B for files gone |
| S12 | Restore a version or from the trash: `restore`, `POST /api/restore` | R | S | H |
| S13 | Make a checkpoint: `mkcp`, `POST …/checkpoints` | R | S | N |
| S14 | Restore a checkpoint: `restore --checkpoint`, `POST …/checkpoints/{name}/restore` | R | T for a folder, S for one note | H, B |
| S15 | Remove a checkpoint: `rmcp`, `DELETE …/checkpoints/{name}` | R | S | nothing, see G2 |
| S16 | Undo a changeset: `POST …/changesets/{id}/revert` | – | T | H, B |
| S17 | Board: the `board` tool, `/api/board/…` | R | L | H |
| S18 | Calendar: `calendar set`, `move`, `close`, `reopen`, `unset`, and its routes; the daily and weekly notes | R | L | H (new: N) |
| S19 | Tick a task, hand off, flag, set a property's type, link a similar note, an agent task's state | R | L | H |
| S20 | Fetch into a file: `curl -o`, `filter run -o`, `pdfimages` | R | S | H |
| S21 | External notes: `external add`, `external update`, their routes, the approval of one | P | V | H; the source has the rest (§4) |
| S22 | An article's main language; links between articles set right after a move | R | V | H |
| S23 | The console `POST /api/console`: the shell in a person's session | – | as the command | as the command |
| S24 | Obsidian: the sync's writes, by S1, S3, S7 and S8's routes with a device's key | a person | V | H, B |
| S25 | WebDAV `PUT` | a person | V with `If-Match`, else S | H |
| S26 | WebDAV `DELETE`, `MOVE`, `COPY`, `MKCOL` | a person | V with `If-Match`, else S | B |
| S27 | A proposal approved | the person | V, for the proposal and each note | as the change it applies |
| S28 | AI actions: `POST /api/ai/run` | – | – | nothing written; what comes of it is saved by S1 |

In a **skills location** an agent's row is the same whether or not the vault is shared, and trust never applies.

**S is enough** where it stands (run): what goes to the trash or into the history whole can be brought back, whatever
state it was in. Asking a WebDAV client for `If-Match` would lock out the file managers and editors that never send it, and a
`DELETE` that insists on a version would only make the second click the careless one.

**Refused rather than proposed.** Everything with an R stays refused for agents, as ADR 0171 decided: the answer says
so, and the person can do it or trust the vault. The principle asks for the five steps for what is let through, not for
everything to be let through.

## 3. Drives

Every way is refused today. This is what writing must hold when it comes; its own spec says how.

| # | Way | Agent | Check | Keep |
|---|---|---|---|---|
| D1 | A new file of any type, uploaded or written | P | `If-None-Match: *`: a name that is taken is refused | N |
| D2 | A change to a Markdown or Python file | P | `If-Match` with the ETag of the content that was kept | the version replaced, sealed, before the write |
| D3 | A file removed | P, and a person's removal waits for the person's own confirmation too | as D2 | as D2 |
| D4 | A kept version brought back | – | as D1 or D2: it is a change like any other | as D2 |
| D5 | Any other type changed, an upload onto a taken name, a move, a rename, a folder removed | refused for everyone | – | – |
| D6 | Every way of §2 pointed at a drive (replace, tags, board, calendar, tasks, flags, checkpoints, `cp`, `mv`, `curl -o`, `external`) | refused for everyone | – | – |

- No trust: an agent's change to a drive is always a proposal, and the confirmation of a removal can't be switched off.
- Kept thirty days, up to ninety at the person's choice, counted against their storage. If the version can't be kept, nothing is written.
- A server that doesn't honour the conditions isn't written to.
- A drive isn't served over WebDAV, synced to Obsidian, shared or published (ADR 0203), so those ways don't reach it.
- One approval covers at most five files.

## 4. Text from Wikipedia and Zotero

An external note's text is read-only (ADR 0188 to 0190). Only its source writes it, in a write the store lets nobody else
make (`RequireSourceWrites`), so nothing a person or an agent wrote is ever replaced by it. An update is checked against the version it was
built on; an agent's update in a shared vault is a proposal. The version replaced goes into the history as far as the note's
size limit allows; an older one that no longer fits is still with the source. Nothing to add here beyond the check.

## 5. What a person can destroy for good

Deliberate, and named here so that nothing else is:

| Act | Who |
|---|---|
| Empty the trash, whole or an entry | the vault's owner, signed in, with the password |
| Delete a vault or an account (which closes the vaults it owns, after the closing period) | the owner, with the password |
| Remove a checkpoint | someone who may maintain the vault |
| Share a vault that holds Zotero items: their private parts, and the history that held them, go | the owner; nothing private may reach the members |
| Delete a drive's kept version | the person, once drives keep any |
| Reject a proposal, or re-key a vault with proposals waiting | the person; a proposal is a wish, not content |

And by time: a trash entry after thirty days, a version when newer ones take its place, a proposal after seven.

None of these is open to an agent outside the person's own vaults, once G2 is closed.

## 6. What the table shows is missing

| # | Gap | Closed by |
|---|---|---|
| G1 | **Ten versions is a count, not whose they are.** Restores and changesets of a single writer can fill the list until another writer's last version drops out of it. | When the history is full, the version that goes is the oldest that isn't its writer's latest. One writer then never displaces what another left; the length stays ten. (Eleven or more writers: the oldest goes.) |
| G2 | **An agent trusted in a shared vault may remove a checkpoint**, which may hold the only copy of a state. | An agent doesn't remove a checkpoint in a shared vault, trusted or not. People may. |
| G3 | **A paired device's key counts as a person at `/mcp` too**, where only agents call. | Whatever key calls `/mcp` takes an agent's five steps. The sync routes stay a person's. |
| G4 | **Nothing holds new ways to this table.** | A test lists the server's writing routes, shell commands and MCP tools and fails on one that has no row here. |
| G5 | **Drives have no steps yet.** | §3, by the drives' own work. |

Known limits that stay: a WebDAV share handed to an agent isn't guarded, and neither is a device's key an agent uses on
the sync routes, since the server can't tell who holds them (`security-architecture.md`).

## 7. Tests

`ChangePathTests` (run) runs the table: for each row, by each caller the row names, a change in a shared vault where
another member wrote the last version. It asserts what the row says: the proposal or the refusal and nothing written;
with trust, or as a person, the write; that a stale version or plan is refused; and that the other member's state can be
read back and restored. Where an existing test proves a cell already, the row names it rather than repeating it.

The completeness test (G4) reads the routes from the running host's endpoints and the commands and tools from their
registries, and holds each against a list in the test: the row it belongs to, or why it changes no content. The list is written by hand on
purpose: whoever adds a way has to say which row it is.

Out of scope: no new approval for people, no proposals for what is refused today, no change to how long things are kept.
