# Not for AI — design

**Date:** 2026-12-08 · **Version:** 1.0.0 · **ADR:** [0144](../../adr/0144-a-vault-can-be-marked-not-for-ai.md)

## Problem

Some vaults hold what their people don't want an AI to read: a diary, a client's papers, a friend's letters. Kumbu²
gives agents access per vault, but nothing says "this one stays away from AI" in a way that agents, the owner and the
members of a shared vault all see. The AI actions of 1.1.0 (LLM calls from the web app) make the question sharper.

## Decision

A vault can be marked **Not for AI**, in two ways that add up (OR):

- **By its owner**, for everyone who reaches the vault. Stored in the vault's sealed meta (under the vault key).
  Members see it and can't clear it. Agents see it: `ls /` says `Work/ (not for AI)`, and the server instructions tell
  them what it means.
- **By a member, for herself**, on a vault shared with her. Stored as a sealed list of vault ids on her user document,
  under her user key (the pattern of the discreet vaults), and resealed when her user key rotates. Only her session
  sees it, so only her own web app warns; her agents' keys carry no user key and can't read it.

The mark is **advice that warns, not a lock**. Reason (Chris, 2026-12-08): a hard lock-out would clash with what people
need (an agent for a shared vault, embeddings at an external provider) and would give a false sense of safety, since
whoever has the vault can copy it anyway. The one hard rule comes with 1.1.0: the built-in AI actions refuse a vault
marked Not for AI.

## Where it shows

- **Vault page › Agents**: a switch. The owner's is "Not for AI" (for everyone); a member's is "Not for AI, for me",
  or, where the owner marked it, the owner's mark shown on and greyed out with who set it.
- **New access dialog and rights dialog** (an app or a key, not a WebDAV drive): a vault marked Not for AI that gets a
  right warns on its row, in the warning colour.
- **Access lists** (keys, apps): a row whose credential reaches a marked vault gets the warning triangle that unfolds
  the sentence, as the mixed-vault warning does. Obsidian device keys don't warn: they sync files, they are no agent.
- **Embeddings**: in the model dialog, every external provider carries a warning sign with the sentence on hover, and
  the sentence joins the warning once one is chosen; the Search tab shows the sign beside an external model. External
  embeddings stay possible (Chris, 2026-12-08): search by meaning is not AI reading in the sense people mean, but the
  text does leave the server.

## API

- `GET /api/vaults`: each vault has `notForAi` (the owner's mark) and `notForAiMine` (her own, false for a key).
- `PUT /api/vaults/{vault}/not-for-ai` `{ notForAi }`, session only: the owner sets her mark, a member her own. A
  member's "false" leaves the owner's mark as it is. Returns the vault as listed.

## Not in this version

- The AI actions themselves and their refusal of marked vaults (1.1.0, spec in Kumbu²: `/SWE/Kumbu/Ideas/AI actions spec 2026-12-08.md`).
- `Prompts`, the folder of those actions' prompts, is reserved now (Chris, 2026-12-08: nobody should have to make it
  by hand): it is one of the app's own folders, pinned at the top of the tree after Templates in the accent's colour,
  and shown to writers from the start, before it exists, offering only what puts something into it (a new note, a new
  folder, an upload); the first of those makes it. Readers and the Skills vault don't see it until it exists.

## Manual verification

1. Mark an own vault Not for AI on its Agents tab; `ls /` from an agent with a key shows `(not for AI)`.
2. As a member of that vault: the switch shows the owner's mark, greyed out.
3. As a member of an unmarked shared vault: mark it for yourself; the owner's view stays unmarked.
4. New API key: give the marked vault Read; the row warns in the warning colour. Switch to Drive: the warning goes.
5. Keys list: the key shows the triangle; it unfolds the sentence.
6. Search tab › Change: an external provider shows the warning sign, with the sentence on hover.
7. A vault without Prompts: the tree shows it at the top, empty; New note here makes it.
