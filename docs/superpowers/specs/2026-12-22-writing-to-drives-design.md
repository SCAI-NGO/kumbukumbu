# Writing to drives

- **Date:** 2026-12-22
- **Decided by:** Chris (brief of 2026-12-22); what is marked *(Claude's call)* is a builder's decision he can overturn
- **Builds on:** [WebDAV drives](2026-12-13-webdav-drives-design.md), whose §12 this replaces;
  [agent write proposals](2026-12-12-agent-write-proposals-design.md) (ADR 0171)
- **ADRs:** [0209](../../adr/0209-a-drive-is-written-through-one-path-that-keeps-before-it-writes.md),
  [0210](../../adr/0210-a-drive-takes-writes-only-while-its-server-honours-conditions.md),
  [0211](../../adr/0211-kept-versions-and-the-record-are-the-persons-and-outlive-the-drive.md),
  [0212](../../adr/0212-every-agent-write-to-a-drive-is-a-proposal-of-one-file.md)
- **Amended:** 2026-12-27, agents read a drive only where its owner allows it and never change one
  ([design](2026-12-27-agents-read-drives-design.md), ADR 0227); it replaces §5

## 1. What and why

Drives are a read-only preview. They become writable in 1.1.0 (Chris), under one rule:

> **Kumbu² destroys nothing on a drive that it can't bring back.**

It is enforced in the server, in one place, whoever writes and however clever an agent is. It is the drives' part of the
principle for everything that isn't the person's own vault (ADR 0208, rows D1 to D6 of its
table): **propose → approve → check → keep → write**. An agent's
write takes all five steps, a person's own the last three.

The rule protects against **loss, not disclosure**: what lands in a folder others can read has been read.

### Scope (Chris)

| | Person | Agent |
|---|---|---|
| **Upload** a new file, any type; never onto an existing one | directly | proposal |
| **Change** `.md` and `.py` | directly (`.md`; see below) | proposal |
| **Delete** a file | after confirming that file | proposal; no setting switches that off |
| Move, rename, make or remove a folder | not in this cut | refused |

- An agent's upload can destroy nothing, but it can carry a private note into a folder others read: hence a proposal.
- **The web app can't edit a `.py`** (checked: `TextFile.tsx` only shows it; no vault's `.py` is editable there either).
  Python changes therefore come through agents only.
- Trust for drives doesn't exist in this cut. Should it come, Python stays out of it: a changed `.py` may be run by
  someone Kumbu² doesn't know.

### Non-goals

Moving and renaming; trust that spares approval; bulk approval; editing other text types; sharing a drive; an undo
across several files; telling who else reads a folder.

## 2. What the code has today

Checked on `39d8a8a`. Where it differs from the brief, the code's way is taken.

- `WebDavClient` knows PROPFIND, REPORT and GET. Its ETags are **normalised without the weak marker** (`Normalised`),
  right for comparing a listing with a read and wrong for writing: a write needs the tag as sent, and whether it was
  weak.
- `SendAsync` waits 10 seconds for an answer, the request's body included: too short for an upload.
- Every write to a drive ends in `EncryptedNoteStore.RequireNoDrive`. **That refusal stays.** Drive writes don't go
  through the note store (§3), so no route that knows only the store (sync, WebDAV serving, `replace`, the board, the
  calendar, `restore`) can reach a drive by accident.
- Proposals hold notes only (`AgentProposals`: "A file's change can't be proposed yet"), sealed under the vault key, at
  most 12 MB, for 7 days. A stale one can be approved after another look; a drive's can't (§5).
- Approving is for a web session only (`SessionOnlyMetadata`): no credential an agent holds can approve. This holds for
  drives unchanged.
- "Not for AI" on a vault, a drive included, only **warns** (ADR 0144); on a file it hides, but a drive's files can't be
  marked. The brief wants it to refuse agent writes, so §5 adds that for drives.
- The console of the web app runs no command that writes (`ConsoleApi.Refused`). That stays: she writes in the web app's
  own views.

Measured against a real Nextcloud 35.0.4: a wrong `If-Match` on `PUT` and `DELETE`, and `If-None-Match: *` on an existing
name, answer 412; a **weak** tag never matches; a write of the same bytes changes the ETag; of 24 simultaneous `PUT`s
with one ETag exactly one went through (the others 412, one 423); `PUT` answers with the new ETag; a `PUT` into a missing
folder answers 404.

## 3. The one place

`DriveWriter` (server) is the only code that changes a drive. `WebDavClient` gets three methods, and their **types** hold
the rule:

- `CreateAsync(path, content)`: always `If-None-Match: *`. It has no parameter to leave that out.
- `ReplaceAsync(KeptVersion kept, content)` and `DeleteAsync(KeptVersion kept)`: always `If-Match` with the ETag **inside
  the kept version**. Only the keeping step makes a `KeptVersion`, after its content is stored; there is no other way to
  name an ETag. A test asserts that nothing but `DriveWriter` calls the three.

The server check (§6) has to send wrong ETags, so it is a fourth method, `CheckConditionsAsync(folder)`, whole inside
the client: it makes the random name itself, takes no path and no ETag, and touches only the file its own create was
answered 201 for. It hands the name to a callback, which stores it, before the create. The request that takes an ETag as
text is private.

Approaches weighed:

| | Verdict |
|---|---|
| **A. A writer of its own beside the store** | **Chosen.** One small class to review and attack; the store's refusal stays as the second wall. |
| B. Teach the note store to write drives | Rejected: a batch there may touch many notes, move, rename and coalesce history, all of which a drive must refuse case by case; one forgotten case is a lost file. |
| C. Write to a local copy, sync it out | Rejected: the copy ADR 0201 rules out, and conflicts found after the person was told "saved". |

One write at a time per drive in this process; whatever else changes the drive is what the ETag is for.

**The target lies below a picked folder**, looked up at the moment of writing: a proposal or a restore for a folder that
was unpicked meanwhile is refused. A file is addressed as the server spells it. For a new one, the parent folder is listed
on the server first: its spelling is used, and a name that equals an existing one after Unicode normalisation is refused,
since Kumbu² would show only one of the two.

## 4. The path of a write

Steps 1 and 2 are §5. The rest, for a replace or delete:

3. **Check.** `PROPFIND` (Depth 0) for the file. Gone, a folder, or another ETag than the one the change was based on:
   stale, nothing is written. No size, no ETag or not exactly one strong, quoted one as sent (`*`, a list, an unquoted
   value and `W/` count as none): this file is read-only, and the answer says so.
4. **Keep.** `GET` the file and store it sealed (§7) as it streams. Only a 200 counts, with the ETag of step 3 and as
   many bytes as step 3 said: a connection cut early can look like a short file, and a short copy is no copy. For a
   change, the bytes must also be those the change was based on: a server whose ETag stays while the content changes is
   caught here. And the file's `Last-Modified` must lie at least 2 seconds from the server's own `Date`, else it is read
   again after 3 seconds: where an ETag is made of a size and whole seconds, a second change within the same second would
   keep it, and the write would destroy that change unseen. A server that sends neither time gives read-only files. Too large, out of storage, unreadable: nothing is written.
5. **Write.** First the record's entry (§8), as *outcome unknown*; if it can't be written, nothing is. Then `PUT` or
   `DELETE` with `If-Match` and the ETag **of step 4**. MongoDB has acknowledged the kept version and the entry by
   majority before the request leaves.
6. **Confirm.** `PROPFIND` again: the new ETag and the expected size, or gone. Then the listing, the index and the entry
   follow.

A create skips 3 and 4: there is nothing to keep, and `If-None-Match: *` refuses an existing name.

### Answers

| Answer | What Kumbu² does |
|---|---|
| 200, 201, 204 | Step 6. A **new** file answered 200 or 204 instead of 201 may have replaced one: *unknown*, she is told to look, and writing goes off for the drive. |
| 412 | Someone was faster. Look (below); normally: stale, nothing written. |
| 423 | "Someone has this file open." Reported, never worked around: no `UNLOCK`, no `If` with a foreign token. |
| 403, 507 | The server's refusal in a sentence: no right to write here; the server is out of space. |
| 3xx | Refused as for reading. No credential and no body goes to another address. |
| 202, 5xx, a timeout, a broken connection | The outcome is unknown: look. |
| Any other (400, 401, 404, 405, 409, 413, 429) | Look, then report what the server said: 413 as "too large for this server", 409 as "the folder is gone". |
| 2xx, but step 6 fails or finds something else | Look. If our bytes aren't there: *unknown*, "changed again since". |

**Looking** means reading the file once and comparing: our bytes are there (or, for a deletion answered with 200, 201 or 204, the
file is gone) → done; the kept ETag is still there, or for a create no file → not written, unless the create was answered
with a 2xx: then someone moved it since, and it is **unknown**. Other content depends on the answer: after
one that refuses (3xx, 4xx, 507) the change is *stale, not written*; after a lost one, 202, another 5xx or an
unconfirmed 2xx it is **unknown**, as it is if looking fails, and the entry stays so. **A file gone after a deletion without a 2xx isn't
called deleted**: someone may have moved it, and it lives on elsewhere. After a refusal it is *not written*, after a lost
answer or a 404, 410 or 412 (a request sent twice) *unknown*, and she is told that the file is gone but not by whom. **Never a blind retry.** Every
answer that isn't a 2xx is looked at, 404 and 412 included, since something on the way may have sent the request twice
(the client itself sends each write once), and the second then meets the first's result. "Not written" is said as "the server didn't
change it so far", as a server may finish late. The kept version stays in every case.

### A proposal while it is applied

Today approving deletes a proposal's content first and applies afterwards. For drives it is *applying*, content kept,
until the outcome is known: **done**, **open again** (nothing was written) or **unknown** (closed, and it says so; never
offered again). Each approval sets a new attempt id on the proposal, and the entry carries it in the clear. One found
*applying* that this server isn't applying right now, as after a restart, is open again if there is no entry with that id,
since nothing was sent, and unknown if there is. (No time limit: a server knows which approvals it runs, and a slow one
isn't a dead one.) The entry is written in one transaction that asks for the proposal to be *applying* under
that same id, so an attempt it was taken from can't write any more. The person and the agent both see the outcome.

### Text

- A file is changed as UTF-8, at most 1 MB, as a note. One that isn't valid UTF-8 is read-only: reading it already
  replaced what didn't decode, and saving would write the replacements back.
- A byte order mark and `CRLF` line ends are written back as they were; a file with mixed line ends is read-only.
  *(Claude's call: Kumbu² normalises notes to `LF`, which on someone else's file would change every line.)*

### Bounds

The rules of ADR 0202 (HTTPS, checked addresses, no redirects) hold unchanged, as every request goes through the same
client. An upload's body must move at least every 30 seconds, and the answer may take 2 minutes after its last byte.
Every `PUT` carries `Content-Length`: a body whose length isn't declared is refused, and one that ends early breaks the
request off. The last part of a body goes only once its source has ended at that length, so a source that fails or runs
over never arrives whole. A `DELETE` carries an empty body, which keeps the runtime from sending it twice. Uploads and kept versions go up to the largest file a vault keeps (`Vaults:MaxFileBytes`). Writes count
towards the 120 requests a minute.

## 5. Agents

- `write` a new file, `write`/`edit` an existing `.md`, `write` or append to a `.py`, `upload` a new file, `rm` a file:
  each becomes a proposal. `mv`, `cp`, `mkdir`, `archive`, `replace`, `rm` of a folder: refused, with a sentence that says
  what works. "New" and "existing" are asked of the server, not of the listing.
- **One proposal holds one file** *(Claude's call)*. The brief allows up to five changes together and deletions only one
  by one; one rule for both is simpler, has no half-applied proposal, and never asks for bulk approval. A second write to
  the same file goes into the credential's open proposal for it, however old; if that one is stale and the new write is
  based on the file as it is now, it takes its place. (Joining today goes by vault and idle time; paths are sealed, so the
  credential's open proposals, at most 20, are opened to find it.) The review page leads on to the next one waiting.
  Accepted by Chris on 2026-12-22, with one addition: several proposals can be ticked in the list and decided together,
  each shown first and checked on its own; a deletion is still approved alone (ADR 0222).
- **An agent's upload holds at most 8 MB** *(Claude's call)*: it waits sealed in the proposal's document. For a larger
  file the answer asks the person to upload it.
- It carries the ETag and the text it was based on. **A stale one can't be approved**, only rejected; the agent reads
  again and proposes again.
- The review names **the drive and the folder**, says that Kumbu² can't tell who reads there, and lists new links out, as
  for notes. A change that empties the file or takes away more than half of it says so above the text. A deletion shows
  the file's name, size and date, and that it is kept for her chosen time.
- **On a drive marked Not for AI every agent write is refused**, when proposed and again when approved (Chris). Reading
  stays as ADR 0144 has it.
- The agent learns the outcome from `untrusted ls`.
- Kept versions and the record are not for agents: `history`, `restore` and `trash` on a drive say that the person finds
  them in the web app. A kept version may be a file someone had to delete.

## 6. Switching it on

- **Server:** `KUMBU_DRIVES_WRITING` (`Kumbu:Drives:Writing`), default **off**. Off again, nothing is written any more,
  whatever a drive says; kept versions stay readable.
- **Drive:** its owner turns on "Allow changes" in the drive's settings, default **off**, existing drives included.
- **The server check**, run on turning it on, after a sentence that a small test file will appear for a moment. In the
  first picked folder that takes it, with a random name (`kumbu-check-<random>.txt`):
  1. create with `If-None-Match: *`; its ETag must be strong, and its `Last-Modified` and the answer's `Date` must be of
     one clock, as keeping goes by the two (§4, step 4);
  2. create again → must be 412;
  3. replace with the right ETag, with content of the same length → must work and change the ETag;
  4. replace with the **old, once valid** ETag → must be 412;
  5. delete with the old ETag → must be 412;
  6. read: the content must be step 3's. A server may answer 412 and write all the same;
  7. delete with the right ETag.

  Only a success where a 412 was due shows an ignored condition. An answer that says the server can't just now (no answer,
  401, 408, 423, 425, 429, 5xx, a redirect) or that explains nothing is no verdict: turning on fails with that reason,
  and a check before a write fails only that write.

  Any other result: the drive stays read-only and says which step failed. The test file's name is stored, sealed, before
  it is created; if it can't be removed, or a crash left it, the drive's settings name it.
  Right before it is created everything that stops a write is asked once more, as before a write. With none of the picked
  folders on the server, which is asked first, there is nothing to try and no verdict. A failed verdict that can't be
  stored holds in the server's memory until it can.
- **Again**, before a write: when the last check is older than 24 hours, or the server's version changed (Nextcloud's
  `status.php`, asked without credentials, else the `Server` header). *(Claude's call: only when something is written,
  so an unused drive gets no test files.)* A failed one turns writing off; a server that can't be reached fails only
  this write.
- **Limit:** the check can't prove that a server compares and writes in one step. Nextcloud does on its own storage
  (§2); a folder on external storage, or on another backend than the one tried, may not. There a change from outside in
  the same few milliseconds could be lost; the version Kumbu² kept is still there. And a server whose ETag is a size and a
  time in whole seconds fails at step 3 only if both writes fall into one second, which over the internet they seldom do.
  Keeping therefore doesn't rest on it (§4, step 4).

## 7. Kept versions

- Every change and deletion leaves one, whatever the type, for **30 days; she can raise that to up to 90** (Chris).
  Raising it extends those already kept; lowering it applies to new ones only, so that no setting takes back a promise.
- **They are the person's, not the drive's** (ADR 0211). A drive's key goes with the drive, and kept versions must
  outlive it. They are sealed under random keys of their own, kept as a list on her account under her user key. When
  that changes ("Re-encrypt my vaults", recovery; a new password alone doesn't), the list is re-sealed **and gets a new
  key for all that comes**, so that an old one opens nothing new; older keys stay for what they sealed. Only her web
  session writes, so the list is always at hand; no agent's credential opens it. **A list that doesn't open is never
  replaced**: writing is refused and says so, as a fresh one would make every kept version unreadable.
- Stored in chunks of 4 MB, so a large file needs no memory. The head is written last, and a version without a head
  doesn't exist. **Only the head expires** (TTL); a sweep removes chunks without a head once they are a day old. **A
  keep takes 2 hours at most**, else nothing is written, and a restore or download first moves a head that expires
  within a day on by a day. Raising the days touches heads only. A head gets its time from the setting in the
  transaction that writes it, which also writes to the setting's document, so that a change at the same moment conflicts
  and can't miss it. In the clear: whose it is, the drive's id, the size,
  the times, the number of chunks, the key's id, until when its write may be under way, and random ids of the restores under way, each with its end; on her account the days chosen
  and random bytes that make these writes conflict.
- They count against her storage as a figure of the person's, beside those of her vaults, reserved before a file is
  fetched; if her usage isn't known yet, it is counted first. `df` and Settings show it as a line of its own.
- Deleting the account deletes heads, keys and the record in its transaction and the chunks right after it, as they
  would weigh too much on one; the sweep takes what is left. That holds for a version whose write is still
  under way as well: an erasure doesn't wait, and nobody could open it afterwards. A head is written only while the account exists.
- **Restore** takes the same path. An existing file: check, keep, replace. A deleted one: create, refused if the name is
  taken or the folder gone, with the download beside it. The confirmation says that shares, comments and the server's own
  versions don't come back. Only `.md` and `.py` are restored over an existing file, as only they can be changed.
- **Delete now:** one, or all. For what had to be erased for data protection reasons; the entry in the record stays, with
  "kept version deleted". One whose write isn't known to be made can't be deleted for 15 minutes: the write may still be under way, or a
  server finish it late. A write that rests on a kept version therefore begins within 5 minutes of it and takes at most 8.
  A restore holds the version it brings back in the same way, until its outcome is known, and 15 minutes longer if its write may still
  land; one that a crash cut off, for at most 6 hours. A refusal
  counts as final here: should a copy of the request sent twice on the way land after it, the version's content is on the drive.
- **Removing the drive** says how many there are and offers them as a ZIP. They stay until their time is up, listed with
  the removed drive's name: to download, no longer to restore.
- A hidden discreet drive's versions and entries are hidden with it, also after its removal.

## 8. The record

Each write leaves an entry: time, person or agent (by name), the drive, the file, the action, who approved, the outcome
(done, not written, unknown) and the kept version. Sealed under the same keys: **the admin can't read it**. It outlives
the kept versions and goes with the account. She reads it in the web app and exports it as CSV. In the clear are only
the person, the drive's id, the time, the attempt id and the key's id. The server's log names the drive's id, the method and the
status, never a file, a path or content.

## 9. The web app

Walked through as someone who edits a note on her Nextcloud, someone who tidies up a folder, and someone whose agent does:

- **Saving is a button, not automatic.** *(Claude's call.)* Notes save themselves while she types; on a drive each save
  goes to other people's devices and leaves a kept version. "Save to *Home Nextcloud*". Accepted by Chris on 2026-12-22 on
  the condition that unsaved text can't be overlooked or lost: "Unsaved changes" stands beside the title while there are
  any, and leaving (Close, Esc, Back, another note) asks *Save*, *Discard* or *Cancel*. Save leaves only once the server
  has the text; if it fails, she stays with her text and reads why. Where no save is possible (someone else changed the
  file, or nobody knows whether a save was made) only the other two are offered. Closing the tab asks the browser's question.
- The pill "Preview · read-only" goes where writing is on; where it isn't, the line below the file says why (admin, drive,
  this file) and links to the switch where she can turn it on.
- Someone else saved meanwhile: her text stays in the editor, with "Compare" and "Copy my text". No overwriting.
  The same where nobody knows whether a save was made: a second try could only say that the file has changed.
- Unsaved text stays in the tab's memory over a session that ended, for the same person only, and holds updates. A
  discreet drive that is hidden takes the editor with it; its text waits out of view until she shows the drive again. It
  isn't saved by itself as a note is, since every save to a drive is her own press of a button.
- Upload: on a drive's folder, with the same button and drop as in a vault. A name that exists is refused with the name.
- Delete: names the file and "kept until 21 January"; if it can't be kept, "delete it on the server itself" with a link.
- **Kept versions and the record** in the drive's settings, and under Settings › Data for all drives, removed ones too.
  On a file: "Earlier versions".

## 10. Texts that become wrong

"Read-only", "never copied" and "keeps no copies" in: `drives.ts`, `shell.ts` and the note's drive lines in all twelve
languages; the shell's help, `ls /`, `tour`; README; `docs/concept.md`, `docs/security-architecture.md`; the privacy
statement in all languages (kept versions for up to 90 days, deleting them at once, the record); the version note. New
wording: **"read live; a copy is kept only of what Kumbu² changes or deletes"**.

## 11. Tests, written first

On `FakeWebDav`, which gains `PUT` and `DELETE` with conditions and a switch per misbehaviour. **Every test that expects
"nothing written" also compares the server's bytes and its list of requests.**

| # | Case | Expected |
|---|---|---|
| 1 | Changed between proposal and approval | stale; no write |
| 2 | Deleted meanwhile | stale; no write |
| 3 | Moved meanwhile | stale; neither place touched |
| 4 | Two writers at once, both ours; one ours, one outside | one wins; the other stale; nothing lost |
| 5 | Server ignores `If-Match` on `PUT` | check fails; drive read-only |
| 6 | Server ignores `If-Match` on `DELETE` | check fails; drive read-only |
| 7 | Server answers 412 and writes all the same | check fails |
| 8 | Server ignores `If-None-Match` | check fails |
| 9 | No ETag; weak ETag (listing, `GET`, or only one of them) | file read-only |
| 10 | ETag unchanged, content changed | stale |
| 11 | 423 | reported; one write request; proposal open again; approved again and crashed before sending: open again |
| 12 | Timeout after a `PUT` that worked; that didn't; looking fails too | done; not written; unknown; never a second `PUT` |
| 13 | The same for `DELETE`, and a 404, 412 or refusal with the file gone | as 12, but gone without a 2xx: unknown, or after a refusal not written |
| 14 | Storage full while keeping; too large to keep; kept copy cut short | no write; no remains stored |
| 15 | Redirect to another host; to a private address; on `PUT`, `DELETE`, `GET` | refused; no credential, no body sent there |
| 16 | Remote change between keeping and writing | 412; the outside change intact |
| 17 | Upload onto an existing name, also one missing from the listing | refused; file intact |
| 18 | Agent moves, renames, copies, makes a folder, removes a folder | refused |
| 19 | Agent approves its own proposal: key, connection, device, WebDAV share | 401 or 403 |
| 20 | Restore over a changed file, of a deleted one, onto a taken name, after the drive was removed | §7 |
| 21 | Crash between write and confirm | entry *unknown*, version kept |
| 22 | Server switch off, drive switch off, each alone, with a proposal open | no write |
| 23 | Not UTF-8; BOM; `CRLF`; mixed line ends | read-only or byte for byte as before |
| 24 | Another account with the ids of kept versions, entries, proposals | 404 on each |
| 25 | User key changed; recovery; key list that doesn't open | old versions and record still open, new ones under a new key; writing refused, list untouched |
| 26 | Marker string from a file, its name and its path | in no collection in the clear, in no log line |
| 27 | Drive marked Not for AI: before proposing; between proposing and approving | refused both times |
| 28 | Crash while keeping; days raised while keeping; TTL during a restore | no version without all its chunks; none with the shorter time |
| 29 | Restart while *applying*, before and after the entry | open again; unknown |
| 30 | A second write to a stale proposal's file | takes its place, can be approved |
| 31 | Folder spelled NFD; new name that differs only in normalisation; folder unpicked meanwhile | right folder; refused; refused |
| 32 | 206 or 203 to the keeping `GET`; no size; ETag `*`, unquoted | read-only, no write |
| 33 | 400, 401, 409, 413, 429 after a write; 2xx and then other content | §4's table; one write request |
| 34 | `PUT` body without a length; one that ends early | refused; broken off, file intact |
| 35 | Usage with a removed drive's versions; account deletion | counted; nothing left |
| 36 | "Delete all" while a write runs | that version stays |

**Against a real Nextcloud** (a pinned image, a CI job of its own; locally with `KUMBU_TEST_NEXTCLOUD`): the server check,
1 to 4, 16, 17, 20 (but for the removed drive) and 423 by a lock. The client's HTTPS rule stays as it is; the test's handler maps the address.

## 12. Build order

Each a pull request with a fresh, independent review against §3, §4 and §11. Until the last one is merged the server
switch is documented as not ready, and no part is reachable without it.

1. Client: strong and weak ETags, the three writes, their bounds; the fake server.
2. Kept versions, their key, storage figure, expiry; the record.
3. `DriveWriter` and the server check; the switches.
4. The person's side: API and web app.
5. The agents' side: proposals, shell, review page.
6. Restore, removal, export; all texts; the Nextcloud job; the list of hand tests.

If time runs short, 5 can wait: people then write, agents don't. **Never cut: the tests, the kept versions, the server
check** (Chris). Without them drives stay read-only.
