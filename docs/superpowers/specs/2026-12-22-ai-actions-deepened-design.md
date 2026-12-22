# AI actions, deepened: selections, shared prompts, linked notes, the owner's model policy

Extends [AI actions, block 1](2026-12-12-ai-actions-design.md) and [More AI providers](2026-12-12-more-ai-providers-design.md).
Asked for by the maintainer on 2026-12-22, as part of moving 1.2.0 into 1.1.0; what is marked *(maintainer)* is from that
brief, the rest was decided while writing this, each with its reason.

Four units, built one after the other as they share the code of a run: §1 selection, §2 prompts from shared vaults, §3
linked notes, §4 the owner's model policy. Two of them move a trust boundary and have a record of their own: §2
([ADR 0213](../../adr/0213-a-prompt-others-can-change-runs-once-its-exact-text-is-accepted.md)) and §4
([ADR 0214](../../adr/0214-a-vaults-owner-may-narrow-the-models-of-ai-actions.md)).

What stays as it was: a call has no tools, its answer is a proposal the person reviews, Accept is an ordinary edit on the
version the run read, only the person's own session reaches `/api/ai`, and note text, prompts and keys are never logged.
In the table of [changes outside the person's own vaults](2026-12-22-changes-outside-own-vaults-design.md) that is S28: a
run writes nothing, and what comes of it is saved by S1, checked against the version and kept.

## 1. Running on a selection

- With text selected in Edit mode, the bee's actions run on the selection. The menu says so in its heading. *(maintainer)*
- The run names the range, never its text: `selection: { from, to }`, UTF-16 offsets into the note at `version` (JavaScript
  and .NET count alike). The server cuts it out of the stored note, after the same checks as for a whole note.
  *(maintainer)* *Why:* text sent by the browser could come from anywhere and would pass the Not for AI check unseen.
- Unsaved text is saved first, so the range means the same on both sides. If the save fails, or the saved text isn't what
  the editor shows (a note with CRLF line ends, whose offsets differ), nothing runs and a message says why.
- Refused with 400: a range outside the note, one that holds only white space, one that splits a surrogate pair, one that
  reaches into the frontmatter. In the properties the menu offers no selection. *(maintainer)*
- Only the selection and the glossary go out (for Translate the fixed translations too). *(maintainer)* The rule block
  gains a sentence: the text is a passage from a longer note; work on it alone and don't complete what surrounds it.
- **Every result replaces the range**, whatever the action's or prompt's mode, except `show`, which stays Copy only.
  *(maintainer: "the result replaces only that range")* *Why for `insert` and `new` too:* "on top" and "a new note" are
  about whole notes; one rule is easier to foresee than one per mode, and Copy remains.
- The white space around the selected text stays, so a selected line keeps its line break. No result sets a
  note's properties: where a rule at its start would open them, a blank line goes before it. Nothing of a result is
  dropped, for a whole note neither. *Why:* until now a block that read like properties was, but `When: Monday` or a list
  between two rules may be the person's own lines; Accept writes what the view shows.
- What a run is on is settled by the press, not by what is selected once the text is saved: never the whole note in place
  of a selection. Run again and "Other language…" keep the earlier run's scope, the whole note included.
- With the note open in Edit mode, Accept puts the result into the editor, one step of its undo, and saves it there. *Why:*
  written past the editor, the result would run into the editor's own next save as a conflict; that holds for a run on the
  whole note too.
- Accept writes the whole note on the version the run read, so a note changed meanwhile is refused, as today. Run again
  is offered only while the note is still at that version: later the offsets mean another text.

## 2. Prompts from shared vaults

### 2.1 Which prompts need accepting

- The bee and the prompt sheet also list the prompts in `Prompts/` of the vaults shared with the person, in a group of
  their own, each with its vault and who last changed it. *(maintainer)* The name is the one History shows her: to a
  member another member is "another user" (collab design §8.2), and this doesn't loosen it.
- **The rule: a prompt others can change, or could once, needs accepting.** That is every prompt in a vault shared with
  her, and every prompt in a vault of her own that was ever shared: the vault document's `membershipsChanged` is above
  zero. Every invitation and grant raises it and nothing resets it. Each
  listing and run reads it from the database, never from the unlocked vault in memory, which may be older than the first
  share; a missing vault document counts as shared. *Why her own too:* a member with write access changes
  a prompt there just as well, and until now it ran unseen. *Why "ever", not "now":* what a former member wrote stays
  after they leave. *Why not by who wrote which line:* her own next edit makes the note look like hers, and a line someone
  deleted ("never do …") leaves no trace. *Why not by the membership records:* they go with a member's account.
- What she or an agent of hers writes or copies into a vault only she reaches is hers, as before. *Why:* whoever acts for
  her there can already write any note of hers; the copy says nothing about where its text came from.
- A file on a drive is never a prompt, by its path neither. *Why:* people Kumbu² doesn't know write there.
- Nor is an external note (a Wikipedia or Zotero article) in a `Prompts/` folder. *Why:* its text is its source's, data and
  no one's instruction.

### 2.2 Accepting

- Before the first run she sees the prompt's note as it is stored, properties included, as plain text, and accepts it.
  *(maintainer)* The properties count, as `mode` and `level` decide what the run does and costs.
- **The acceptance is hers alone and pinned to the content**, not to the author. *(maintainer)* It is compared by the full
  SHA-256 of the note's text. *Why not the version token:* that has 48 bits, few enough to search for a second text.
- `POST /api/ai/prompts/accept` takes the path and the **text she was shown**; the server accepts only if it is the
  text stored now, else 409. *Why the text:* a change between showing and accepting can't slip in.
- Every run compares again, on the very read it takes the prompt from. A prompt not accepted, or changed since, is
  refused with 409 and the code `ai-prompt-unaccepted`; the web app then opens the acceptance.
- **After a change it shows the difference and asks again.** *(maintainer)* The accepted text is kept with the acceptance.
  *Why not from History:* a note keeps ten earlier versions, so whoever can write could push the accepted one out.
- Characters that show nothing or turn text around are shown as their code, `⟨U+202E⟩`, in the full text and in the
  difference: Unicode's `Default_Ignorable_Code_Point`s (variation selectors, tags and Hangul fillers among them), and
  control, format, private-use, unassigned and separator characters and the blank Braille pattern; not tab, line feed
  and space. Long lines wrap. *Why:* "she saw the full text" is not true of a text that hides.
- Acceptances lie in her sealed AI state: vault id and path, hash, text. At most 200, the oldest go first; of the texts at
  most 200,000 characters in all, the oldest text goes first and its hash stays, and the acceptance then shows the whole
  prompt instead of a difference. A prompt moved or renamed asks again.
- A prompt's note that needs accepting is at most 22,000 characters (the prompt's 20,000 and its properties), and of one
  vault at most 200 are listed. *Why:* other people fill that folder.
- **No agent can accept.** *(maintainer)* The endpoint is session-only, as all of `/api/ai` is.
- **In the prompt sheet, such a prompt is accepted before it is loaded into the editor**, so before it is edited, copied or
  run. *Why:* the editor shows neither the properties nor hidden characters, and a copy would be hers. Saving it then
  accepts what was saved: it is the text she accepted with her own edits, written on that very version.
- An accepted prompt edited and run unsaved names the prompt it came from (`path` beside `text`). The server applies that
  prompt's rules: accepted as stored now, no linked notes, its vault's policy.

### 2.3 What such a prompt may do

- It runs on any note she may run actions on, as her own prompts do, and only makes a proposal. *(maintainer)*
- It never gets linked notes (§3), accepted or not. *(maintainer)* The server refuses the combination.
- In the sheet it can be read, run, opened as a note, and saved as a copy into a vault of her own; editing it in place is
  left to its note. *Why:* a shared prompt is changed knowingly, where its history is.
- Not for AI holds as for her own: a prompt with the mark, or in a vault with it, is listed greyed out and never sent.

## 3. Linked notes as context

- Chosen per run in the studio, off by default and never remembered. *(maintainer)*
- **Direct links only, same vault only:** the notes this note links to or embeds, in the order of its text.
  *(maintainer)* Links in its properties don't count, as those aren't sent either, and a link that could mean several notes
  is listed as left out. No backlinks: the person would have to know who links here.
- `GET /api/ai/links?vault=&path=&version=` lists them: path, size, and why one is left out. The studio shows the list
  before anything is sent; each note can be unticked. Not for AI notes are left out and named. *(maintainer)*
- At most 10 notes and 100,000 characters in all, taken in order; what is over the limit is listed as left out.
  The list comes with both limits, and the studio counts against them as notes are ticked and unticked.
- The run names each note with the version it was listed at: `links: [{ path, version }]`. The server resolves the links
  itself again and refuses, with nothing sent, a note that isn't a direct link, is in another vault or is Not for AI
  (400 or 403), or has changed since (409); also a note named twice and more than either limit (400). The limits count
  the notes chosen, so unticking one makes room for another. *Why:* what goes out is exactly what the list said, and the
  limit is the server's.
- The version is the usual short token, not a full hash as for a prompt (§2). *Why:* whoever could find two texts with one
  token gets only their own text sent, as data in its frame.
- An external note (a Wikipedia article, a Zotero item) is a note of the vault like any other: listed, and sent if ticked.
- Bodies only, as for the note. Each goes in a frame of its own after the note's, with the link it goes by in the note's
  text, under the run's random tag, and the rule
  block says that they are data, there to understand the note, not to be reworked or copied.
- Not with a selection (only that and the glossary go out, §1), not with a prompt that needs accepting (§2.3), not in a
  drive. *(maintainer)*

## 4. The owner's model policy

- On the vault's AI actions tab its owner may limit the **providers** and the **model makers** AI actions use there, each a
  list of what is allowed; none set is no limit. *(maintainer)* It binds everyone, their own keys included.
- **Allowed, not forbidden.** *Why:* a provider or maker added in a later version then stays out until the owner lets it
  in. An empty list is refused: a vault without AI actions is what Not for AI is for.
- **It only narrows.** *(maintainer)* A run uses what is left of all of these: what the server offers, adult mode, the
  vault's policy, the person's upstreams and pins. The policy is a filter beside the adult one in `LevelResolver`, before
  pins are looked at. Adult mode's rules are untouched: allowing Anthropic in an adult vault allows nothing.
- The admin's own endpoints count as one provider, "This server's own models". A model whose maker the registry doesn't
  know is out as soon as makers are limited, as in an adult vault. A name
  that doesn't say it is the maker's (`someone/ergo`, or a bare one where names have a prefix) is an unknown maker's; what
  an admin's own server calls a model is the admin's word, whatever the prefix.
- **A prompt brings its vault's rules with it:** a run obeys the policy of the note's vault and, for a saved prompt, of the
  prompt's, and it is adult (makers, preamble, the server's switch) if either vault is. *Why:* the prompt's text is that
  vault's content and goes to the same provider. The list of prompts carries what each resolves to for the note's vault,
  so the menu offers no model the run would refuse.
- Where a pinned model is ruled out, Auto picks among the rest, as in an adult vault. Where nothing is left, the actions
  are greyed out and the server refuses, naming the policy and who can change it. Where only models without a score are
  left (the server's own), it says to pin one: Auto never picks those.
- `PUT /api/ai/vaults/{vault}` takes `policy: { providers, makers }`, replaced whole; left out it stays, both lists null
  lift it. A field it doesn't know is refused, and so (409) is one that doesn't name in `was` the policy stored now.
  *Why:* a request that only sets levels, a mistyped list, or a page read before a limit was set must never lift it.
- Sealed in the vault's meta like the adult mark. Everyone with access sees the policy on the tab; only the owner changes it.
- It covers AI actions only. The tab says so: agents bring their own model, and semantic search has its own setting.

## 5. Tests that must exist

Selection: only the range leaves; frontmatter, bounds, blank and split ranges refused; Not for AI refused; Accept replaces
the range alone; a changed note is refused.
Shared prompts: unaccepted, changed and moved prompts don't run; accepting a text that isn't the stored one fails; one
person's acceptance is not another's; an API key can't accept; one's own shared vault asks too; a drive's file never runs;
Not for AI; the ten-version flood still shows the difference; a line planted or deleted
by a former member still asks after her own edit, after sharing ended and after that member's account is gone; a vault
first shared while unlocked asks at once, one never shared doesn't; an edited prompt run unsaved keeps its source's rules.
Linked notes: foreign vault, second-degree, Not for AI, changed, over the limit; refused with a selection and with a
shared prompt; nothing sent unless asked for.
Policy: every combination of adult, provider and maker, with own and server keys; pins; the prompt's vault; members can't
change it; the refusal names it; it holds after a restart, a re-encryption and any other change of the vault's meta, and a
request without it leaves it alone; a prompt from a limited or an adult vault takes its limits along.

## 6. Out of scope

Selections in Read mode · linked notes of linked notes · backlinks as context · trusting a prompt's author or a whole
vault · a policy per note or per member · a policy for agents or semantic search.
