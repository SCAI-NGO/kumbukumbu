# 0208. A prompt others can change runs once its exact text is accepted

- **Date:** 2026-12-22
- **Status:** Proposed
- **Decided by:** Chris (listing, acceptance pinned to the content, no agent accepts); the details with Claude
- **Spec:** [AI actions, deepened](../superpowers/specs/2026-12-22-ai-actions-deepened-design.md) §2

## Context

ADR 0181 listed only prompts from the person's own vaults, as a prompt from a shared vault is an instruction written by
someone else. Groups want to share their prompts. And a vault of one's own can be shared too: a member with write access
could already change a prompt its owner then ran unseen.

## Decision

Supersedes 0181 in part (own vaults only). Prompts from shared vaults are listed in a group of their own, with their vault
and who last changed them. A prompt others can change or could once (in a vault shared with the person, or in one of her
own that was ever shared) runs only once she has seen its full stored text and accepted it. The acceptance is hers
alone, sealed in her AI state, and pinned to the text by its full SHA-256; the text is kept with it. Any change shows the
difference and asks again. Accepting sends back the text that was shown and works only from the person's session.
Invisible and direction-changing characters are shown as codes. In the prompt sheet it is accepted before it is edited or copied. Such a prompt never gets linked notes as context. A
drive's file is never a prompt.

## Why

Pinned to the content, not to the author: trust in a person would cover whatever they, or an agent of theirs, write
later. The full hash, because the 48-bit version token can be searched for a second text. The text kept, because a
note's history holds ten versions and whoever can write can push the accepted one out. Trusting a whole vault was
weighed and left out: it gives up the one moment at which the person reads what will run.

## Consequences

People who share a vault of their own, or ever did, are asked once per prompt in it, and after each change made outside the prompt
sheet. Acceptances and their texts take room in the user document, so both are capped. What the
person or an agent of hers copies or moves into a vault that was never shared runs there without asking, a whole
`Prompts/` folder from a shared vault included: whoever acts for her there could write any prompt of hers anyway.
