# `ls -l` shows rights as POSIX does

- **Date:** 2026-12-10
- **Decided by:** Chris (brief for 1.1.0, stream C; the group's name on 2026-12-11, §9)
- **ADR:** [0166](../../adr/0166-ls-l-shows-rights-as-a-posix-mode-with-owner-and-group.md)

## 1. Why

What a person may do in the console and what her agent may do through the MCP `sh` tool should be handed through as
information, the way a POSIX user reads them. Today `ls -l` doesn't look like POSIX `ls -l` (name first, then size and
time), and `ls -l /` adds nothing to plain `ls /`. An agent learns its rights only from refusals, or from the words
`ls /` puts after a shared vault.

POSIX `ls -l` is the one listing every model has read a million times: mode, owner, group, size, time, name. Handing
the rights through in that shape needs no explaining.

## 2. The line

```
$ ls -l /
drwxr-x---+ "Alice"  "Alice"  1.2 MB  2026-12-09 22:46 UTC  garten/  (shared by "Alice", write; key: read; not for AI)
drwx------  "Bob"    "Bob"     38 MB  2026-12-10 21:12 UTC  Work/
dr-x------+ "Bob"    "Bob"    4.1 MB  2026-11-30 08:03 UTC  Archive 2025/  (read-only by you)
```

Columns, in POSIX order:

1. **Mode**: the type (`d` for a vault or folder, `-` for a note or attachment), three triplets (owner, group,
   others) and `+` when a mark holds on the entry itself, as Linux shows an ACL. The column is as wide as its widest
   entry, then one space, as GNU `ls` aligns a `+`.
2. **Owner**: the vault's owner, the person who shares it.
3. **Group**: the vault's group (§5).
4. **Size**: right-aligned, in the format `du` and attachments use (`AttachmentText.Size`: `512 B`, `412 KB`,
   `2.1 MB`).
5. **Time**: the last change, as `history` writes it (`2026-12-09 22:46 UTC`); blank where there is none.
6. **Name**: as plain `ls` writes it; a folder or vault ends with `/`; an attachment adds its kind and, for an image,
   its pixel size (`shot.png  image 1440×3120`), its bytes being in the size column. A path given to `ls -l` is
   written whole, as today.
7. **Marks**, in words, in parentheses: what the mode can't say.

Owner, group and size are padded to their widest entry, columns two spaces apart, trailing spaces trimmed.

Why the name moves to the end: that is where POSIX has it, and a name with spaces at the end can't push the columns
after it out of line. It changes `ls -l`'s output, which 1.0 promises stable for `sh`; plain `ls` stays exactly as it
is, and the release notes say so (§10).

## 3. The triplets

Kumbu² has no world access (a published note is a copy behind a link, not the note) and no execute, so:

- **`r`** is always there: whoever lists an entry may read it.
- **`w`** follows the rules below.
- **`x`** only on vaults and folders, where it is always there with `r`, as on any directory one may list.
- **Others** are always `---`.

Write and Maintain both read `rw`: the difference doesn't fit in `rwx`, so the level stays in words (§6).

### 3.1 Owner triplet

The owner's rights to the entry:

- **The caller is the owner** (her session, her device, her key or connection, the dev token): her own effective
  rights, so an owner's read key reads `r-x`. By POSIX rules an agent with her key reads the owner triplet, so it must
  be the agent's own; a full `rwx` would tell a read key it may write.
- **The caller is a member**: the owner's rights, `rwx`, without `w` where the owner's read-only mark holds (on the
  vault, or on the file), and without `w` while the owner's account is deactivated or the vault is closing, when
  nobody writes it.

A member's own read-only mark binds only her and her agents (ADR 0147), so it never takes `w` from the owner.

### 3.2 Group triplet

- **The caller is a member**: her own effective rights: her role, cut down to her key's or connection's right
  (`min(role, sealed right)`, as the catalogue already combines them in `VaultAccess.Level`), without `w` under any
  read-only mark that binds her (the owner's or her own, on the vault or the file) and while the owner is
  deactivated or the vault closing.
- **The caller is the owner**: the highest level any active member has; `---` when nobody does. Without `w` where the
  owner's mark holds, which binds the members too.

So the triplet an agent reads by POSIX rules (owner if it acts for the owner, group if it acts for a member) is always
its own, and the console and the agent fall out of one computation per caller, with no second code path.

Why the members' highest level for the owner: the group is "everyone else who reaches the vault", and the most any of
them may do is what the owner wants to see at a glance. A member's own read-only mark doesn't change it: the owner
doesn't see members' own marks anywhere else, and that stays so.

### 3.3 Read-only goes into the bits, Not for AI doesn't

Read-only is a lock: the server refuses the write. It takes `w` away. Not for AI warns and locks nobody out (ADR
0144); missing bits would lie to an agent about what the server allows. It shows as `+` and words only.

## 4. Owner

The vault's owner, the person who shares it, as `ls /` already names her to members and their agents: her display name
sanitised and quoted (`WriterLabels.Owner`: `"Alice"`), or `the owner` once her account is gone. The owner sees her
own name on her own vaults. It is the vault's owner, not a note's author: that is `blame`'s job. Every entry of a vault
shows the vault's owner.

A vault of the dev token has no account behind it: `the owner`, as for a gone owner.

## 5. Group

1.1.0 stores no group. A vault's group is derived from its owner in one place (`VaultGroup.Of`), which returns a
reference: a kind and an id (`user`, the owner's user id). It becomes a name only when it is printed, and is never
stored or compared by name. The group triplet's members are read through the same place (`VaultGroup.HighestLevelAsync`:
"the members of this vault", the active memberships today), so 2.0.0, with groups of users in an organisation, swaps
the source of the reference and of its members, not the `ls` code.

The name: **user private groups, as Linux has them** (§9). The group of a vault owned by a person is that
person's name, so in 1.1.0 the group column repeats the owner's.

## 6. Marks in words

In this order, `; `-separated, in parentheses after the name:

| Words | When |
|---|---|
| `shared by "Alice", write` | A vault shared with the caller: its owner and the caller's **role** (read, write, maintain). Only on the vault's line. |
| `key: read` | The caller's key or connection cuts her role (or, for the owner, her full rights) down to this right. Only on the vault's line. |
| `owner deactivated` | The owner's account is deactivated: read-only for every member. Vault line. |
| `closing` | The owner deleted her account and the vault is closing: read-only to the end. Vault line. |
| `read-only` | The owner's read-only mark, seen by a member. |
| `read-only by you` | The caller's own mark: the owner's for the owner, a member's own for her, seen by a person. |
| `read-only by the user` | The same, seen by an agent: the mark of the person it acts for. |
| `not for AI` / `not for AI by you` / `not for AI by the user` | Not for AI, by the same rule. |

`+` stands after the mode when a read-only or Not for AI mark holds on the entry itself. A file in a read-only vault
loses `w` but shows no `+` and no words: the mark is the vault's and is shown on the vault's line, as POSIX shows a
directory's ACL on the directory. Folders carry no marks of their own.

"by you" for the caller's own mark follows ADR 0147's refusals, which tell a person "by you" and an agent acting for a
member "by the user". For the owner's agent the user is the owner, so "by the user" is true there too.

Why the role and the key apart, where `ls /` shows the level they make together: the bits already say what the caller
may do now; the words say why, so a person sees whether to ask the owner or to change the key.

**A member's own Not for AI mark on a vault** is sealed under her user key (ADR 0144), which a key doesn't have: the
console shows it (`not for AI by you`), her agent doesn't. Not for AI hides nothing on a vault, it advises, and an agent
can't read the list that holds it. `help ls` says so. A member's own Not for AI mark on a file hides the file from her
agents altogether (ADR 0148), so an agent never lists it.

## 7. What each listing shows

### 7.1 The root, `ls -l /`

One line per vault, in the order of `ls /`. Size: the vault's total, notes' UTF-8 bytes and attachments' bytes as `du`
counts them, `_archive/` included; time: the newest change of anything in it. An empty vault reads `0 B` with a blank
time. Then the damaged line and the locked-vaults line, worded as today. Without vaults, `(no vaults)`.

### 7.2 A vault or folder, `ls -l /Work`

One line per entry, sorted as today. A note: its UTF-8 size and the time of its current version. An attachment: its
bytes, its last write, its kind after its name. A folder: the total size below it and its newest change below it,
the triplets of the vault. `_archive/` only with `-a`, as today. Every line's owner and group are the vault's. A
vault's damaged notes add the damaged line, as today.

### 7.3 A note's or attachment's path, `ls -l /Work/plan.md`

That entry's line, the path written whole.

### 7.4 `--checkpoint`

The checkpoint's entries with the vault's owner and group, every `w` taken away: a checkpoint is restored, not
edited. Times are the checkpoint's, as today.

### 7.5 A reader that says nothing

The shell's readers other than the store (test fakes) may not know the rights. Then the mode reads `d?????????` or
`-?????????` and owner and group `?`, as GNU `ls -l` shows an entry it couldn't stat: unknown, never guessed.

## 8. Callers and what they read

Alice owns `Gartenarbeit`, shares it with Bob as `garten` to write, and marked Not for AI on it. Bob has a read key on
it and owns `Work`.

| Caller | Line |
|---|---|
| Alice, console | `drwxrwx---+ "Alice"  "Alice"  … Gartenarbeit/  (not for AI by you)` |
| Alice's read key | `dr-xrwx---+ "Alice"  "Alice"  … Gartenarbeit/  (key: read; not for AI by the user)` |
| Bob, console | `drwxrwx---+ "Alice"  "Alice"  … garten/  (shared by "Alice", write; not for AI)` |
| Bob's read key | `drwxr-x---+ "Alice"  "Alice"  … garten/  (shared by "Alice", write; key: read; not for AI)` |
| Bob, his own vault never shared | `drwx------  "Bob"  "Bob"  … Work/` |

Edge cases:

- **Own vault never shared, or only with pending invitations**: group `---`. An invitation gives nobody access until
  it is taken.
- **A note read-only by the owner in a writable vault**: owner and group without `w`, `+`, `read-only` (to a member)
  or `read-only by you` (to the owner).
- **A member's own mark on a note**: her group triplet loses `w`, the owner's keeps it; `+`, `read-only by you`.
- **Attachments**: as notes, their bytes in the size column.
- **`_archive/`**: an ordinary folder line, with `-a`.
- **Damaged entries and locked vaults**: the lines they print today, after the listing.

## 9. What the group is called

Decided by Chris, 2026-12-11: **user private groups, as Linux has them**, because 1.1.0 has only these and organisations
come later. The group of a vault owned by a person is
that person's name: in an unbound instance (1.1.0), and in 2.0.0 for private vaults under a team, enterprise or family.
Only a vault an organisation itself owns would show the organisation's name.

- It reveals no name `ls /` doesn't already show: the group is the owner, whom a member already sees as "shared by".
- 2.0.0 adds a case (an organisation's vault) without changing any existing line.
- The alternative, a fixed `kumbu` group, would say nothing and would have to change in 2.0.0.

The code doesn't depend on the choice beyond `VaultGroup`'s name, so a different answer changes one method.

## 10. Interface change

`ls -l` moves the name to the end of the line and adds mode, owner and group; `ls -l /` now lists vaults with columns.
Plain `ls`, `ls /` and `ls -a` are unchanged. The release notes say so.

## 11. Security

Nothing is shown that the caller couldn't learn before:

- A member sees the owner (already in `ls /`), her own role (her vault list says it) and her own rights. She learns
  nothing of other members: not who they are, not how many, not their levels. The group's name is the owner's.
- An agent sees what its own key allows and the role of the person it acts for, which that person sees anyway. It
  doesn't see the person's own Not for AI marks, which it can't read.
- The owner sees her members' highest level, which her Access screen shows in full.
- Sizes and times are of what the caller may read: files hidden from an agent (ADR 0148) count for nothing, as in
  `du`.

## 12. Where it lives

- `INoteReader.VaultRightsAsync` and `VaultRights` (`src/Kumbu.Core/Notes/INoteReader.cs`): what the store says of a
  vault's rights to the caller; null when the reader can't say.
- `NoteStamp` carries a note's read-only and Not for AI marks as the caller sees them.
- `EncryptedNoteStore.VaultRightsAsync`: computed once per request from `VaultAccess` (level, role, key, marks) and
  `VaultGroup`.
- `VaultGroup` (`src/Kumbu.Server/Vaults/VaultGroup.cs`): the one place a vault's group and its members come from.
- `Ls` formats; `help ls`, the console's help for `l` and `lsa`, and the README describe it.
