# Understanding documents: images described, PDFs turned into notes

Two AI actions on files, for 1.1.0. Extends [AI actions](2026-12-12-ai-actions-design.md),
[More AI providers](2026-12-12-more-ai-providers-design.md) and [AI actions, deepened](2026-12-22-ai-actions-deepened-design.md).
The maintainer asked for both, "with a bee": a description of an image, OCR included, and all the knowledge of a PDF as
notes. What is marked *(maintainer)* is theirs; the rest was decided while writing this, each with its reason.

Records: [ADR 0220](../../adr/0220-ai-actions-read-files-as-pictures-kumbu-renders.md) (how a file reaches a model) and
[ADR 0219](../../adr/0219-notes-from-a-pdf-are-a-background-job-whose-draft-the-person-saves.md) (the job and its draft).

Two pull requests: §2 with what both need (§1), then §3.

## 1. What both share

- **Where:** the bee in the file viewer (the lightbox), beside info and the menu, for an image or a PDF as it is now: not for
  an earlier version or a checkpoint's. It shows where the server offers AI actions. *Why there:* it is where a person looks
  at a file, and one place serves the tree, the gallery and a note's picture alike.
- **What goes out:** pictures that our own sidecar renders, never the file. An image goes as a picture of at most 1,568 px on
  its long edge, in the sidecar's output format; a PDF page as such a picture plus the page's text from the analysis. *Why:*
  of the curated models only Claude takes a PDF, but all but one take pictures; a rendered picture also carries no metadata
  (place, camera) and no script. ADR 0220.
- **Which models:** the registry says `vision` per model; checked against the providers' model lists on 2026-12-22, it holds
  for all curated models but Ergo 1.0. A level is resolved among the models that see, after the vault's rules. A
  pinned model that doesn't see gives way to Auto for these two actions. *Why not a refusal:* the pin was made for text; the
  person asked for a description, and the model is named before and after the run. An admin's own endpoint has no registry
  entry: its model can be used when pinned, and a refusal by it says that the model may not read pictures.
  Some servers (Ollama) drop a picture for such a model without a word; the answer then says that it sees none.
- **Same rules as every AI action:** the person's own session only; Not for AI on the file or its vault; the owner's policy
  and the adult mark; budgets and price groups; no tools; the file's content is framed as data; nothing of the content,
  the names or the keys is logged.
- A file the sidecar doesn't read (over 15 MB, password-protected, an image too large to decode) is refused, and the
  sentence says why. An image the viewer itself finds too large to draw has no bee.

## 2. Describe an image

- The bee's menu has *Describe image*, with the level and the model it will run with. Default level: balanced; the level last
  used is remembered, as for the other actions.
- `POST /api/ai/describe` `{ vault, path, version, level, language }`: `version` is the file's, 409 if it changed. The answer
  is the NDJSON of `/api/ai/run`. `language` is one of the app's languages; the description is written in it, text in
  the picture stays in its own. *Why the app's language:* a picture has none.
- The prompt asks for what the picture shows, then every text in it, word for word, tables and charts as Markdown tables;
  only what can be seen, unreadable parts named as such, nobody identified by their face.
- The result streams into a panel beside the picture (below it on a phone), with Run again per level, Stop and Copy.
  Closing the panel or paging to another file ends the run.
- **What the person can do with it.** *Insert in note*, where the viewer was opened from a note they may change: a callout
  `> [!described]` goes below the block that holds the picture. *Why a callout:* it is what the `ingest-attachments`
  skill writes, so people and agents leave the same trace, and search then finds what is in the picture. If one stands there
  already, the button says *Replace description*. In a block with several pictures each has its own, which names the picture.
  Was the picture replaced since the run, it is run again before anything is written. *New note*: beside the picture, named after it, with the picture embedded
  and the text below. Both write as the person's ordinary edit, on the version they saw. On a drive, in a Zotero item's
  folder and where they can't write, Copy is left.
- No job and nothing stored: it takes seconds, and the person waits for it.

## 3. Notes from a PDF

### 3.1 What the person sees

1. *Notes from this PDF…* in the bee's menu opens a dialog: the pages (all of them by default), the level with its model, and
   how much it is, in pages and about how many tokens. No money *(maintainer's rule)*. Default level: quick. *Why quick:* in
   a trial on a paper and a report, the quick models kept every heading, table and formula; what they cost less is a
   great deal over a hundred pages.
2. The run goes on in the background, and its page `/documents/{id}` shows how far it is. The view of background jobs lists it
   (its own spec); the file viewer and the page say so.
3. *Ready to review*: the same page shows the notes as they would be saved. The person chooses there **one note** or **a
   folder** with a note per chapter and an overview, changes the target folder, then saves or discards.
   *Why at the end:* only then is it known what the chapters are. The folder is suggested beyond 30 pages if there are
   at least two chapters. The suggested place is the PDF's folder; a Zotero item's PDF, its note's folder.

### 3.2 Reading

- Four pages a call, one call after the other. Each gets the pages as pictures with their text, the figures the analysis found (id
  and position), the headings still open and the last lines written. *Why four:* it fits the models that take eight pictures at
  most and keeps an answer (2,000 to 3,500 tokens a page) far from output limits.
- The prompt asks for everything on the pages, in their order and language, nothing added and nothing summarised: headings
  as headings, tables as tables, formulas as LaTeX; running heads and page numbers dropped. A figure is named by its id on a
  line of its own and described in a `[!described]` callout.
- An answer cut short, or refused, is asked again with half the pages, down to one. A page that still fails is
  marked in the draft with a `[!warning]` naming it. *Why:* one page a model won't read shouldn't cost the other ninety-nine,
  and a silent gap would be a lie.
- At most 300 pages a job; more is done in parts by the page range.
- A provider that is busy or away is tried three times, with pauses; then the job pauses.

### 3.3 The job

- One job a person runs at a time, others of hers wait; four at once on the server. *Why:* a job is long, and the sidecar and the
  providers' rate limits serve everyone.
- **Whose access:** the job works with the access of the session that started it, held in memory only and for a day at most,
  waiting included. Before every call it is
  checked anew: her account is active, her password and key are the ones in force, the vault opens and she may write there, the PDF is
  the version it began with, nothing is Not for AI, the owner's policy and the budget allow it. Whatever signs
  her out, in any session (a sign-out, ended sessions, too many wrong passwords, a new password or key, deactivation), pauses all her jobs
  and drops the key; the idle timeout does not, as a long job is what she left the computer for. *Why any session:* someone who signs
  a lost device out must not have to know which session a job came from.
- **States:** waiting, running, paused, done, saved, failed. Paused, with *Go on*: the budget is spent (and until when), the
  provider, no model that can read pictures, a restart of the server, signed out (or a day is over), a fault of the server. Failed: unreadable (no page
  could be read), gone or changed, Not for AI,
  not allowed (rights or policy). Pages already read are kept over a pause.
- **What is stored:** `document_jobs` and `document_parts`. In the clear: ids of the job, the person and the vault, the state,
  page counts and times. Sealed with a random key of the job's own that lies in the person's sealed AI state: path, options, figures
  and the text read. *Why there:* it is sealed anew when her key changes, and nobody else, the vault's owner included,
  reads a draft. *Why one per job:* once a job is gone, so is its key.
- **How long:** a draft or a paused job 30 days from its last step, a saved or failed one 7, by a TTL index; a cancelled or
  discarded one is deleted at once. The key of a job that is gone goes at her next start; all go with the account,
  and with the vault. A job of a vault she can't open now (left, hidden) answers 404.

### 3.4 Saving the draft

- `POST /api/ai/documents/{id}/accept` `{ form, folder }` writes in the person's own request, so rights, quota, history and
  the author are as for any edit of hers. Only new files are made: a taken name gets a number. Pictures come first, each cut
  from the page at 300 dpi into `images/` beside the notes, then the notes; if it stops in between, saving again goes on where it
  stopped. The answer is NDJSON with the progress. In the table of
  [changes outside the person's own vaults](2026-12-22-changes-outside-own-vaults-design.md): S32, creates only.
- Every note begins with `Source: [name.pdf](/path), pages 1–42`, as the `ingest-attachments` skill has it.
- Only into the PDF's own vault, so that the source link holds.

### 3.5 API

`/api/ai/documents`, session only: `POST` starts (`{ vault, path, version, first, last, level }`, answers `{ id }`; the
unfinished job for the same pages at the same level is answered instead of a second one; at most 20 a person, drafts to save included), `GET /{id}` the job and, once done, both forms
of the draft, `POST /{id}/resume`, `POST /{id}/accept`, `DELETE /{id}` cancels, discards or clears it.

## 4. Approaches weighed

| Question | Taken | Not taken, and why |
|---|---|---|
| How a file reaches a model | Pictures we render | PDF upload: only Claude has it. An OCR service: another processor to trust, and it doesn't describe pictures |
| Where a PDF run lives | A job on the server | In the browser: closing the tab would end it. A queue service: we have none and need none |
| What comes of it | A draft she saves | Written as it is read: an AI would write into a vault unasked, which no AI action does |

## 5. Not in this version

PDFs and images on drives as a source of notes (an image there can be described and copied); a custom prompt on a file; the
figures shown inside the draft (their descriptions are, the pictures come with saving); merging into an existing note.
Agents need none of it: they have eyes of their own and the `ingest-attachments` skill.

## 6. Tests

- The resolver with `vision`; both providers' payloads with pictures; every refusal of §1 before a provider is called.
- The job: pages in order, halving, a page given up, pause and go on, a mark or right taken away between two calls, sign-out,
  restart, one at a time, a hidden vault, deletion with account and vault, key change.
- The assembly (chapters, names, figures that don't exist, joined sentences) as pure functions.
- Accept: names taken, stopped halfway, read-only target, the change-path table.
- End to end: describe and insert; a PDF to a folder of notes, with a fake provider.
