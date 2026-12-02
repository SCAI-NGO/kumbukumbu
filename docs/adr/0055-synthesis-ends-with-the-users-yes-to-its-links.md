# 0055. A synthesis run ends with the user's yes to its links

- **Date:** 2026-11-29
- **Status:** Accepted; superseded in part by [0069](0069-turned-down-synthesis-links-are-marked-not-left-as-proposed.md) where a link is turned down
- **Decided by:** Chris
- **Spec:** [knowledge synthesis](../superpowers/specs/2026-11-22-knowledge-synthesis-design.md) §3.9

## Context

The system skill `synthesize-knowledge` proposes links between the notes a hypothesis connects and adds them "only when the user says so", but said neither that the agent should offer them nor how to add them. In the first real run (2026-11-29) the agent did it one way; another agent would do it another, and what users see of the step would depend on the model.

## Decision

The run ends by offering the proposed links. Those the user says yes to, the agent adds to their source notes, each in a sentence of its own that says what connects the two, with a link to the report, and an edit message naming the synthesis; then it marks them in the report as added, with the date. Links the user turns down stay in the report as proposed. Without the yes, no link is added.

## Why

- Chris: "that is part of the process users should experience". The yes is where machine-made knowledge becomes the user's own; it should be a visible, deliberate step, never automated away.
- A sentence of its own, rather than a bare link, keeps the reason for the link where a reader meets it, and the link to the report keeps the evidence one click away.
- The edit message and the history make the change traceable to the run, as every agent write should be.
- Adding links without asking was ruled out in the spec already (similar is not the same as relevant); leaving the step unspecified made it inconsistent between agents.

## Consequences

- A user who confirms links sees the source notes change in a predictable shape, with a version per note.
- Once linked, the pair is no longer a candidate for later runs (`similar --unlinked`, link distances), as intended.
- The hand-test list for synthesis should check the offer and the shape of the added links.
