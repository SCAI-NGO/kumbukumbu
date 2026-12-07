# Copy, paste and move across vaults

- **Date:** 2026-12-07
- **Asked by:** Chris ("copy file, paste file, vault-übergreifend; and the Move window gets the target vault, the source vault as the default")
- **Decision record:** [ADR 0101](../../adr/0101-a-copy-into-another-vault-stands-on-its-own.md)

## 1. What

1. **Copy and Paste in the tree.** A note's, file's or folder's ⋯ menu has **Copy**; it keeps the item in the tab's
   own clipboard and says "“plan” copied. Paste it from the ⋯ menu of a folder or of a vault." A folder's ⋯ menu,
   and the vault's ⋯ menu for its top level, then has **Paste “plan” here**, in any vault the user may write, as often
   as wanted. A taken name becomes "Copy of plan", "Copy of plan 2", … (the rule of Duplicate). The answer is
   "Pasted as “Copy of plan”." or the server's sentence.
   *Why a clipboard of its own:* the system clipboard holds text, and Copy path already puts a path there.
2. **Rename or move…** gets a **Vault** select above Folder, the note's own vault first chosen, listing every vault
   the user may write (none to choose when there is only one). Another vault replaces the sentence about links with
   what happens there (§2), and the move is sent with the exact path chosen.
3. **For agents:** `sh cp` (copy, also into another vault) and `mv` into another vault, with `help` for both.
4. **REST:** `POST /api/copy {from, to, freeName}`; `POST /api/move` takes a target in another vault.

## 2. Into another vault

- **Sealed under the target's key.** The copy is one batch in the target vault through the store, which seals each
  note and stores each file's bytes anew under that vault's key; nothing of the old vault's key is involved.
- **Files come along** (Chris, decision card 2026-12-07): every attachment a copied note links to or embeds, and that
  isn't copied with it, is copied to its own path in the target vault. The same bytes already there are used; other
  bytes there keep their place and the copy takes the first free "Copy of" name. A folder on the way that is a note or
  a file leaves the file behind.
- **Links:** a link of a copied note to something copied is rewritten only where it would no longer lead to the copy
  (`mv`'s rules: a bare name stays a bare name where it can, a Markdown link becomes absolute). A link to a note left
  behind stays as written and leads nowhere; the answer counts them.
- **Move** = that copy, then the original to its vault's trash in one batch. If that batch fails (changed meanwhile,
  or a published note the caller may not withdraw), the copy goes to the target's trash again and the answer says
  nothing was moved. *Why the history stays:* it holds other people's writes, and the other vault's members are other
  people.
- **Rights:** read on the source (it must be in the caller's vaults), write on every target path (structural files as
  for any write), and for a move the right to move the source. **Skills** are refused both ways: they cross vaults on
  the Skills screen only.

## 3. Within a vault

A copy is the source's content at another path in one batch, sharing its blobs, and changes no link (as WebDAV's
`COPY` and Duplicate). Moves stay `mv`'s, with every link rewritten.

## 4. Tests

xUnit (`CpTests`, `CopyApiTests`): plain copy, files brought along, the same file reused, another one not
overwritten, a link that would find another file rewritten, a folder's inner links kept, no overwrite, the `/` rule,
a read-only target, skills refused, a move to the trash, a move whose original changed taking its copy back, the free
"Copy of" names. Vitest: the Move dialog's vault choice (default, writable only, exact path, the sentence), Copy and
Paste in the tree.

## 5. Manual verification

1. In the tree, ⋯ on a note with an embedded image → **Copy**; ⋯ on a folder of another vault → **Paste “…” here**.
   The note opens there with its image; the image sits at its old path in that vault.
2. Paste the same note into its own folder: it arrives as "Copy of …".
3. Copy a folder and paste it at the top of another vault (vault ⋯ menu).
4. Rename or move… a note: Vault shows its vault; choose another, read the sentence, move. The note opens in the other
   vault, the original is in the old vault's trash, its history there.
5. Try a vault you may only read: it isn't offered.
6. In `sh`: `cp /A/note.md /B/` and `mv /A/note.md /B/`, and `help cp`.
