# Background jobs: what the server is working on, and why something waits

Date: 2026-12-22. Target: 1.1.0. Decision: [ADR 0218](../../adr/0218-background-jobs-are-read-from-where-they-run-and-never-recorded.md).
Prototype of the design round: https://claude.ai/artifact/PjwmHEFGv3E1E8GwGWbVee

## 1. What and why

Asked for by Chris (2026-12-16): people can follow their background jobs, embeddings above all, as a queue and with a
status. The rule behind it (2026-12-15): every long-running operation shows how far it is, never just a disabled button.

Today each job is told where it happens to have a place, if at all: notes left to embed in the vault list, a drive's index above
its tree, re-encryption in the vault list; the analysis of PDFs nowhere, and a note that couldn't be embedded only in the
server's log. Nobody can answer "is it still busy, with what, and does it need me?" in one look.

Non-goals: a record of finished work (§3); jobs of other people or of the server's housekeeping (sweeps, carry-overs);
what runs in the browser and shows its progress in its own dialog already (uploads, imports, adding articles, an AI
action on a note, the offline copy); an admin's view over everybody's jobs.

## 2. The jobs

| Kind | What | Figure | Waits or stops because |
|---|---|---|---|
| `semantic-search` | A vault's notes and PDFs to be embedded | left, of all | `budget` (paused, until the month turns), `rate` (goes on slowly), `provider-down`, `key-refused` (the vault's own key; the owner is needed), `model-preparing`, `settling` (just written, queued once no write came for 20 seconds) |
| `semantic-search`, failed | Notes and PDFs whose last attempt failed | how many | Try again; listed only for who may write in the vault, as a reader can do nothing about it |
| `pdf-text` | PDFs whose text is read by the sidecar | left | `sidecar-down` |
| `drive-index` | The index of a drive's picked folders | done of all | `rate`, `budget`, `next-check`, `provider-down`, `key-refused`, `model-preparing` |
| `drive-index`, stopped | | | `unauthorised`, `out-of-space` |
| `re-encryption` | A vault under a new key | none | `retry` (after a failed attempt) |
| `pdf-notes` | A PDF turned into notes by an AI action (its own design) | pages, done of all | `budget`, `provider`, `restarted`; its own failures |

A job is per vault, not per file: a first import is one job of 1,204 files, not 1,204 jobs. The files are behind it (§4).
`pdf-notes` is per PDF, as the person started each.

Left out: **published copies that follow their note.** The wait before one is updated is meant (ADR 0101) and the update takes
a second; listed, it would flicker with every sentence typed.

A drive's file whose text the embedding provider refuses isn't told: every check tries it again, and the server's log says so.

States: `running`, `waiting` (will go on by itself soon), `paused` (won't for now; the reason says until when), `failed`,
`done`. Beside the state, `needsYou`: nothing goes on unless the person acts. Only that is put before her as a duty: a refused
password, a full storage, files that failed, a draft to review. A used-up budget is not one, as she can't change it.

## 3. Read live, never recorded

`BackgroundJobs` asks each part of the server that does the work for its state when the list is read. Nothing new is stored,
and nothing is written by a job for this list. *Why:* every one of these queues already rebuilds itself from the vault's
content at an unlock; a second record of them could only be wrong. It also adds no place where the names of notes lie
outside the vault's seal. The price: what is finished is gone from the list. The empty page says "Nothing is running or waiting", and no more:
"everything is indexed" would be wrong for a vault whose provider is gone or on a server without semantic search. `pdf-notes` is the exception and keeps its own, sealed, as its result is a draft she waits for.

A locked vault isn't listed: once locked, nothing new starts in it (what was under way may still end). Asked by a session, the list leaves it locked and out, and keeps no vault open:
*why*, the sidebar asks every minute, and a vault it unlocked each time would never lock. A drive's run that ended with files left,
as its hour was up or its server or the embedding provider went out of reach, says so in memory until its next check (`next-check`).

## 4. API

Sessions only, as names of files are told. Only vaults the session shows: a hidden discreet vault is neither listed nor
counted, and asked for by name it isn't found.

- `GET /api/jobs`: the jobs, what needs her first, then running, waiting, paused.
- `GET /api/jobs/{kind}/{vault}/files`: the first 50 files behind one job and how many more: what is being worked on now,
  then the queue in its order; with `failed=true`, those that failed. Asked for only when she opens the queue, so
  the list itself stays cheap to ask again.
- `POST /api/jobs/semantic-search/{vault}/retry`: queues what failed anew. Takes write access: it may spend the owner's tokens,
  as writing does. It changes no content.

`GET /api/jobs` reads what opening the vaults reads, the PDFs waiting (one query for all vaults, and one for each vault that has some) and, for a drive, its owner's budget; everything else is in memory. The place in the queue among other
people's jobs isn't told: it would tell her about them.

## 5. The web app

**A page, Background jobs, in the Me window** (`/me/jobs`): it spans her vaults, which is what Me is for. Sections by what
they ask of her: Needs you, Running, Waiting, Paused. Each job: what it does, the vault, the figure, a bar where the whole
is known, the reason in a sentence with what to do (Try again, the drive's settings, where the password is replaced, or the settings of her own key), "Show the queue". Asked again every 2 seconds while something runs or waits, every 15 otherwise.

**A line in the sidebar**, under Recent changes, only while something runs or needs her (what waits isn't being worked on, and a note just written would make it flicker): "Working in the background", or
"2 background jobs need you". It leads to the page. On a phone it is in Me & settings, whose closed header shows a dot.
Not for files that couldn't be indexed: one that a provider refuses for good would stand there for ever; the page has them. Not for `paused`: a budget used up on the 10th would stand there for three weeks, with nothing she can do about it.
Asked every minute, every 5 seconds while something runs, not while the tab is hidden or offline.

The lines in the vault list, on a vault's Search tab and above a drive's tree stay: they answer the question where it arises.

## 6. Agents

`sh jobs [/vault]` prints the same list, for the vaults the key reaches, without file names and without counting what is hidden from
agents (ADR 0148): an agent that has just written
twenty notes or uploaded a PDF can say why `semsearch` doesn't find it yet, and doesn't have to guess. It has no retry
and no cancel: those are the person's.

## 7. The interface for longer jobs

`pdf-notes` lists its jobs for a person and her key as `Job` records; `BackgroundJobs` adds them, filtered to the vaults the
caller sees. Starting, resuming, cancelling and clearing are that feature's own endpoints. `result` is the route of the web app
where the draft waits, and a finished draft is `needsYou`.

## 8. Tests, written first

List: a queue under way, notes just written, a locked vault left locked, files hidden from agents, a refused own key, a drive's hour over, a held one by budget, one in a hidden discreet vault, another person's vault, a member of a shared
one. Files: order, what is worked on first, the cap, failed ones, another's vault. Retry: queues again; a reader is refused. PDFs: waiting,
sidecar down. Drives: progress, refused password, full storage, paused, a model that doesn't answer. Re-encryption. `sh jobs`: each sentence, a vault given, nothing to do. Web: each
section, each reason, the line in the sidebar appearing and leaving, the queue opened, retry, a discreet vault hidden while its jobs are shown, a server that no longer answers.

## 9. For the audit

Who sees names: exactly who can list the vault. The endpoint takes the vault by the caller's own name for it. Retry can be repeated at
will by someone with write access; it queues each file once and spends no more than writing would.
