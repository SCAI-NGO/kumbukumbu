# Not for AI on notes and attachments

- **Date:** 2026-12-08
- **Decided by:** Chris (brief "Schutzgruppe", defaults confirmed 2026-12-08)
- **ADR:** [0148](../../adr/0148-not-for-ai-on-files-hides-them-from-agents-in-the-store.md)
- **Builds on:** [read-only protection](2026-12-08-read-only-protection-design.md) (ADR 0147)

## 1. What

A note or an attachment can be marked **Not for AI**. While it is, no agent sees it: not over MCP and its `sh`, not
over the REST API with an agent's key, not over WebDAV. For the agent it isn't there. The person sees it as before, in
the web app and in Obsidian.

The vault mark of ADR 0144 stays what it is: a warning to the vault's people, not a hiding. Tooltips and docs say the
difference: "Not for AI (vault): a warning to everyone who reaches it" / "Not for AI (file): hidden from agents".

## 2. Who sets it, who is bound

- **The owner's mark** hides the file from every agent of everyone who reaches the vault.
- **A member's own mark** hides it from her own agents.
- **Agents** are the credentials that aren't a person: API keys other than a paired Obsidian device, connections
  (claude.ai and other apps), WebDAV shares and the dev token. Sessions and paired devices are the person.
- Marks are set and cleared in the web app alone, through `PUT /api/protection` `{ path, notForAi }` (session only), so
  no agent can clear one. Files only: a folder carries no mark; a vault's is ADR 0144's.

## 3. Where it is kept

Beside the read-only marks, in the file's sealed payload: `nfai` (the owner's) and `nfaiBy` (the membership ids of the
members who marked it). They travel with moves, stay in the trash, and a copy starts unmarked. A sync client's conflict copy, known by its name (`<name> (conflict <device> 2026-10-27 10-15).md`), has the marks of the file it stands beside, everybody's: it holds that file's text, and nobody chose to copy it. So does a file a device changed while it was trashed or moved elsewhere, and puts back at its old place, which its client says (`again`). By the name, as the clients installed already then need nothing new; and only when the text is a person's or a paired device's, as an agent could otherwise find out which files are marked, by a proposal its person approves too. The original may have been moved or trashed before the copy arrived, and another file may have its name, so the marks of all that has or had the name add up: here, where its moves lead and in the trash. Into another vault too, for a note, a file or a skill, with the files that come along: there the mark is the mover's own, as the marks of others name members of the old vault. A mark set while a move is under way goes along, too. A replace keeps them, and so does a file that takes another's place by a WebDAV `MOVE` or `COPY` over it, as an editor saves: it has its own marks and those of the one it replaces. Text or bytes that a restore takes from a checkpoint bring the marks the checkpoint holds of them (ADR 0153), whoever restores them, also into a file that is there now.
Setting one makes a new revision, not a new version.

## 4. Enforcement: in the store

For an agent, `EncryptedNoteStore` leaves a hidden file out of every read: reading a note or attachment (and its
versions), listing a folder or vault, the working set behind `rg`, `tags`, `calendar`, `tasks`, `query` and the board,
semantic search and similar notes, history and moves, the trash, checkpoints and changesets. A write that would touch a
hidden path (create, replace, move, trash, a folder move holding one) is refused with `protected`, saying only that
something there is not for AI, never its name.

The routes that read the vault's working set themselves rather than through the store's reads ask it which files are
hidden from the caller (`HiddenAsync`): the REST graph (`/api/graph`, its nodes and their link counts) and the sync
version list (`/versions`). A checkpoint seals each file's marks when it is made, so a file hidden then stays hidden in
it after a move, a removal or a cleared mark (ADR 0153).

The system's own upkeep sees it: a move rewrites links in a hidden note as in any other (ADR 0147's `link rewrite`).

## 5. What agents see of it

- `cat` of a visible note keeps its text as it is, links to the hidden file included.
- `links` shows a link to a hidden file as `[hidden]`, never its path; `backlinks` of a hidden file is "no such
  note". `graph` leaves hidden files out, as nodes and as the ends of a path: a node that says only `[hidden]` tells
  nothing, and leaving it out keeps every graph format (text, JSON, DOT) free of a placeholder.
- Nothing else names it.

## 6. The web app

The file's menu (tree, note, attachment) gains **Not for AI** in the Protection group beside Read-only, as a switch with
the same rules: her own mark, the owner's on and locked for a member. The tree shows a crossed-out robot mark on such files (the eye-off already means "discreet"). The
API: `TreeNote` and `NoteView` carry `notForAiMine` and `notForAiOwner`.

## 7. Tests

- The OR matrix: the owner's and a member's mark against the owner's and the member's agent and session.
- Every read of §4 for an agent leaves the file out; a session and a device key still see it.
- Writes at a hidden path refused for an agent; an agent can't clear a mark.
- `links` shows `[hidden]`, `graph` leaves the file out; a move rewrites links inside a hidden note.
- A folder holding a hidden file is moved or removed by an agent as a whole or not at all: refused, as read-only does.

## Manual verification

1. Mark a note Not for AI in the web app; the tree shows the mark.
2. Ask Claude over MCP to `ls`, `cat`, `rg` and `semsearch` for it: it isn't there. `links` of a note linking to it says
   `[hidden]`.
3. Obsidian still syncs it; the web app shows it.
4. As a member: the owner's mark shows locked; mark another note yourself; your agent no longer sees it, the owner's does.
