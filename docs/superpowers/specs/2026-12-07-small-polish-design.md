# Small polish for 1.0.0: embeddings visible, template names, the table hint

Three low-hanging items of the backlog (`/SWE/Kumbu/Internal Roadmap/backlog.md`), picked for 1.0.0-pre.4, with the
UX review each needed first. A fourth, Settings › External with the embeddings as its first tab, turned out to be
there since the settings were regrouped (PR 507): External's first tab is **Semantic search**, the TensorX key and
each vault's model, so nothing is built for it.

## 1. Embeddings, visible

**Asked for** (hand tests of 0.6.0-pre.5): an indicator while a vault is embedded again, and each vault's embeddings
(the server's model or TensorX) in the vault overview.

### UX review

1. *Where the model shows.* Your vaults (the app's overview and Settings › Vaults, one view) had no word on it; the
   vault page's Search tab had it, one click per vault away. **Decision:** a **Search** column in Your vaults, between
   Size and On this device, with the model in a word as everywhere else (`modelLabel`: Built-in, TensorX, or the
   provider's label). *Why:* the overview is where vaults are compared, and the column name is the vault page's tab
   name, so the two read as one.
2. *A vault without search by meaning* (embeddings off) or one being re-encrypted: the cell stays empty, as Notes does
   while re-encrypting. *Why:* "Off" would read as a setting she could change there, which she can't.
3. *The indicator.* **Decision:** a muted second line under the model while notes wait, "Embedding: 1,234 notes left",
   the way the Vault column's second line says "Being re-encrypted"; on the Search tab a status line, "Being embedded
   anew: 1,234 notes left. Until they are, they are found by their words." *Why:* a count says both that it runs and
   how far, without a spinner that never says when; the tab's longer sentence answers the question a switch raises
   (why search finds less for now). No indicator in the drawer or the switcher: the work is the server's, nothing for
   her to wait on, and a busy mark beside a vault's name would read as a fault.
4. *Freshness.* The vault list is read again every 10 seconds while any vault has notes waiting (every 5 while one is
   re-encrypted, as before), and no more once none do. *Why:* a count that stands still reads as stuck; a socket
   message per embedded note would cost more than it is worth for a run of minutes.
5. *Shared vaults.* A member sees the owner's model and the count too. *Why:* the notes are hers to read, and the
   model is already in `embeddings`.

### Server

`VaultView.queued`: how many of the vault's notes and PDFs wait in its provider's queue (`SearchIndex.QueuedIn`), the
one being embedded not counted; 0 while the vault is re-encrypted or has no search by meaning. The index keeps a count
per vault and route beside its queue, raised and lowered with it, so the list of vaults, read every 10 seconds, never
walks the queue. *Why the queue and not a scan of the vault's embeddings:* the queue is what will be embedded; a scan
would also count what failed and waits for its next write.

## 2. Template names in the interface's language

**Found** in hand test A11: Kumbu² filled `dddd` and `MMMM` in English always, while Obsidian fills them in its own
language ("Sonntag"), so a diary kept on both sides mixes languages.

**Decision** (ADR 0095): `dddd`, `ddd`, `MMMM`, `MMM` and `Do` are named in the interface's language, exactly as Moment,
Obsidian's date library, names them in the same language: its weekday and month names, its short forms (`Sa.`,
`Dez.`), its ordinals (`7.`, `1er`, `7º`, `7-го`, `7-ми`, `7日`), and Ukrainian's genitive month after a day
(`7 березня`, by Moment's own test of the format). The names are written out in `web/src/note/momentNames.ts` rather
than taken from `Intl`. *Why:* `Intl`'s short forms differ from Moment's (`Sa` for `Sa.`, `Mär` for `März`, Japanese
months without `月`), and the point is the same text on both sides. *Why the interface's language and not a setting of
its own:* Obsidian does the same with its app language, and one more setting would be one more thing to find. A
language the interface doesn't speak falls back to English, as before.

Not followed: Moment's Spanish short month without its dot inside `-MMM-`, and Ukrainian's weekday cases after a
bracketed preposition (`[У] dddd`); both are rare in note templates, and the text would only differ by a letter.

## 3. The table editor says where formulas are kept

**From** "table summary not saved, once": values go into the cells, while a column's formula and summary live in the
settings comment above the table, which nothing in the editor said. **Decision:** while the table has a formula or a
summary, and the editor's status line has nothing else to say, it says "Values are saved in the cells; formulas and
summaries in the settings comment above the table (`<!-- kumbu:table -->`)." *Why only then:* a plain table has
nothing kept there, and a line that is always there stops being read; the comment is named as it stands in the
Markdown so it can be found.
