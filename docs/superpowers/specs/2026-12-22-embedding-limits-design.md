# Semantic search on a server key: a rate limit, and budgets that may pause indexing

Date: 2026-12-22. Target: 1.1.0. Changes §6 of
[External providers in the admin page](2026-12-13-external-providers-admin-design.md) for embeddings; supersedes in part
[ADR 0198](../../adr/0198-budgets-are-per-capability-in-its-own-unit-for-the-servers-keys-only.md) ("their limits are
warning thresholds, not stops") with
[ADR 0215](../../adr/0215-semantic-search-on-a-server-key-has-a-rate-and-its-budgets-may-pause-indexing.md).

## 1. What and why

The admin pays for the tokens the page's server keys spend on search by meaning. Today nothing slows or stops that
spending: the two budgets only warn. A runaway loop (an agent rewriting notes all night) shows up on the bill. Two
settings, both off by default, so that an instance that sets neither behaves exactly as today:

- **A rate limit:** tokens per account and minute. *Why:* it turns a runaway loop into a trickle long before a monthly
  budget would notice. Decided by Chris, for the SaaS plans at first; useful to every operator, and it needs no plans.
- **Past the budget: warn (default) or pause indexing.** *Why:* an operator with a fixed budget needs a stop; an
  association that would rather pay than search badly does not. Decided by Chris.

Text not embedded meanwhile is **found by its words**, and the person sees why.

Non-goals: a rate per person (one figure for all; plans come with 2.0.0); limits on the internal model, the admin's own
Ollama, people's own keys or a provider set up in `.env`, none of which is counted today (`EmbeddingProvider.Charged`);
any fallback to another model (§2).

## 2. Why pausing and not the internal model

An earlier draft let a vault over its budget fall back to the internal queue. The code rules it out:

- Vectors carry their model's key and are only compared within it: a search counts a note embedded by another model as
  not indexed (`EncryptedNoteStore.SearchAsync`), and the catch-up queues every note of the vault (`SearchIndex.CatchUp`).
  A fallback therefore embeds the whole vault anew, not only what is new.
- A path has one stored set of embeddings, replaced as a whole (`SearchIndex.EmbedAsync`), and vectors are reused only
  from the same model. The fallback would overwrite the vectors already paid for, and going back next month would pay for
  all of them again: it spends more, not less.
- For a shared vault, another provider name asks every member for a new OK (ADR 0205).

Pausing keeps every vector and costs nothing. The price: what is written during the pause is found by words until the
month turns, and so is the rest of a first import that is larger than the budget.

## 3. Rules

1. **Who:** the vault's owner, as budgets are charged. A vault without an owner (the dev token's) has a rate of its own
   and only everyone's budget. All of an owner's vaults and connections share one rate.
2. **What counts:** tokens the provider reports for indexing on a charged connection. **A search is never refused or
   delayed,** also past the budget: its query is a few tokens, and refusing it would switch off everything already
   indexed. Queries count towards the budget as today, not towards the rate.
3. **Nothing that costs nothing waits.** Only an actual call is held back. A deleted note leaves the index at once, a
   note moved to another folder keeps its vectors, an unchanged text is never sent again. (A note's name is part of what
   is embedded, so a renamed note is new text, as before.) For that, vectors a path loses stay in the open vault's memory
   for ten minutes, at most 16,384 of them, and a note that must wait first takes what is known of its text: a move queues
   the old path before the new one.
4. **The rate is an average with a burst of one minute.** The tokens of a call are known only afterwards, so an account
   may go below zero with one note and then waits until the minutes have paid it off. A note or PDF that has started is
   finished, never cut in half: a large PDF overshoots once and is followed by a longer wait. *Why not stop inside it:*
   the vectors got so far would have to be kept somewhere or paid for again.
5. **The budget is checked before a note, not reserved:** the last note of a month may go over it, as with AI actions.
   Her own figure beats the default, −1 is none; everyone's budget pauses everyone.
6. **It resumes by itself** within a minute of the month turning, the budget or rate being raised, or the choice going
   back to "warn". A debt stays when the rate is raised, and is paid off at the new rate.
7. **Others don't wait.** A held account holds up neither another account's notes nor her vaults on the internal model.
8. **If the budget can't be read,** the note waits a minute and is tried again. Nothing is spent on a guess, and no reason
   is shown: the notes just count as left.
9. The rate lives in the server process's memory: a restart forgives a debt, two servers on one database each allow the
   full rate. Accepted: the monthly budget, which is stored, is the hard bound.

## 4. Settings

`cap:embeddings` gains `tokensPerMinute` (null: no limit; 1 to 10¹²) and `pauseOverBudget` (absent: false). Both go
through `PUT /api/admin/providers/capabilities/embeddings` with the rest, are refused for other capabilities (400), need
the sealing key like the budgets, and are locked while `.env` sets embeddings up. `EmbeddingsPage` carries them, read at
most 30 seconds late, outside its fingerprint: a changed budget must not make every vault catch up.

## 5. Indexing

`EmbeddingLimits` (new, `Search/`) answers for an owner "may she send now, else until when and why", keeps the rate per
owner on the injected `TimeProvider`, and is told the tokens of each indexing call. The budget question reads her figure
and this month's use (`ProviderUsage`), only where `pauseOverBudget` is on, and remembers a refusal for its minute, so that
a backlog doesn't ask the database once per note.

`SearchIndex.EmbedAsync` asks it once, after it has worked out which texts are missing and only if there are any, before
the first batch. A refusal throws `EmbeddingHeldException` (until, why); the vault's index gate is released, nothing waits
under it. The loop then **parks** the note.

`OwnerQueue` holds two lines per owner: fresh notes, always served in turn, and parked ones, served one at a time once
her hold is over. A hold is never longer than a minute; then one parked note is tried, and if it is refused the hold is
renewed. So a paused account costs one attempt a minute however much waits. A path queued again leaves the parked line.

**A locked vault's key must not stay in memory for a month.** A hold under way is never put off by notes that come
meanwhile, so it is renewed at least once a minute. Queue entries refer to the unlocked vault. Each time a hold
is renewed, parked notes of vaults that may no longer be indexed (their owner inactive, or no longer open,
`VaultCatalog.IsOpen`) are dropped; the next unlock's catch-up queues them again.

**Drives** (`DriveIndexer`) don't use the queue and would fetch each file before finding out. So a drive's run asks
before it reads a file: over the budget, the run ends with the status `paused`, and the next check (15 minutes) asks
again; over the rate, the run waits beside the round of checks, holding no slot that other people's drives need, and ends if the
vault is locked meanwhile. The first index of a pick keeps its drive open, but only until it has to wait. `EmbedTextAsync` itself doesn't refuse: at
most the two files under way go over. A file moved in a drive while it is paused loses its vectors and is paid for again, as
Kumbu² keeps no text to recognise it by before reading it. Accepted.

## 6. Found by words, and why

"Paused text stays findable by words" isn't true by itself: today a note without current embeddings is left out of the
combined ranking, and the footer points to `--words`. That is fine for seconds, not for weeks. For a held vault:

- a note never embedded is ranked by words (`StaleNotes`, as notes being chunked anew are);
- an edited note is matched section by section, by the hash of its text: unchanged sections keep their vectors at their
  new lines, changed ones are ranked by words;
- `semsearch` says so in its footer: `3 notes of Work wait to be indexed by meaning: this month's budget for semantic
  search is used up, until 1 January; meanwhile words find their new text`.

What can't be found by words there either: pages of a PDF not yet embedded (`rg` reads PDF text) and files of a drive, of
which Kumbu² keeps no text. The help says so.

**The person** sees it where the count of notes left stands: the vault's Search tab, the vault list, and a drive's status.
`VaultView` gains `indexingHeld` (`budget` or `rate`, null while nothing waits) and `indexingRenews` (a date, for `budget`):

- budget: "Indexing is paused: this month's budget for semantic search is used up. 3 notes left; until 1 January they are
  found by their words."
- rate: "Embedding slowly, as this server limits the tokens per minute: 3 notes left. Until then they are found by their words."

It doesn't tell whose budget it was, hers or everyone's, as members of a shared vault read it too. `sh ai providers` shows the
person's allowance once budgets pause.

**The admin** gets, in the embeddings block, "Tokens per person and minute" (empty: no limit) and "Past the budget": "Warn
only" or "Pause indexing". With "Pause" chosen, the two figures and the one in Users are worded as budgets, not as
warnings, and Admin › Server says that indexing is paused for those it lists. All languages.

## 7. Tests, written first

Rate: a burst of one minute, then a wait to the token; an overshoot is paid off; removing the limit frees within a
minute, raising it pays the debt off faster; two owners don't share, two vaults of one owner do. Budget: warn still embeds past both thresholds (exists); pause
stops at her figure, at the default, at everyone's; −1 goes on until everyone's is reached; month turn, raise and switch back
resume without an unlock; an unreadable budget spends nothing. Free work while held: deletion, move, unchanged text.
Isolation: another owner on the same connection and her own internal vaults go on; own keys and Ollama are never held.
Memory: locking a held vault lets it go, unlocking queues it again. Search: a new note, an edited section and an
unchanged one below it in a held vault; `--meaning`; the footer. Drives: no file is fetched while paused; the wait for the
rate holds no server-wide slot. API: bounds, other capabilities refused, lock, non-admins. Web: both settings, both
wordings, the vault page.

## 8. For the audit

An account can't lift her own hold: the settings are the admin's, and the owner, not the writer, is charged. That has a
second side: **someone who may write to a shared vault spends its owner's budget and rate.** That is so today for the
budget; pausing makes it felt, as the owner's other vaults on that connection wait too. Accepted for 1.1.0: write access is
the owner's to give and take back.
