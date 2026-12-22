# 0216. A link into another vault is its web address, and tells nobody about a vault they can't open

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** Chris (that links across vaults come in 1.1.0; the web address as their form, 2026-11-17); the rest in the omnibus run, for his review
- **Spec:** [Links across vaults](../superpowers/specs/2026-12-22-links-across-vaults-design.md)

## Context

Links resolve within one vault (ADR 0103), and vaults are the boundary of who reads what: each is sealed under its own
key, each member has their own name for it. A link from one into another must work for every reader who has both, and
must not tell the others anything. Since 0.6.0 every note has a web address, `/n/<vault id>/<path>`, which people paste
into notes; Kumbu² took it for any other web link.

## Decision

- **The address is the link.** An address of that shape in a note is a link to the note, recognised by the vault's id, whatever its host.
- **Only for who can open that vault.** For everyone else it stays an ordinary web link, unmarked, ending on the page that is the same for every reason.
- **Backlinks across vaults are worked out per reader**, from the notes of the vaults open to them, and never stored.
- **A move rewrites the address in its own vault and in the mover's vaults that nobody else reaches.** Elsewhere the old address is followed by the move's record, for the 30 days it is kept.
- **A discreet vault's notes are never suggested in a vault that isn't discreet**, and in a vault others read the suggestion says that they will see the name and folder.

## Why

- The address names the vault by an id that is the same for everyone, opens from any other tool, and is what agents hand out already. A wikilink with the vault's name breaks between members; a stable note id is new to the data model, sync and export.
- The id rather than the host: it is random and belongs to one vault, so links outlive a change of domain.
- An index of links between vaults would hold, in one vault's records, what another says of it. Reading the notes in memory costs a search for one string.
- Rejected: rewriting in shared vaults. It would show their members where a note of another vault went, and write there unasked (ADR 0208).
- Rejected: marking a link as "in a vault you can't open". That is the very thing nobody should be told.

## Consequences

- What the writer puts into the text, the note's name and folder in the address, the vault's readers do read. Kumbu² can say so, not prevent it.
- A link in a shared vault dies 30 days after its note moved.
- Links in a drive's files don't show as backlinks, and the graph stays within a vault.
- An import into another instance gives vaults new ids: links between them lead to the old instance.
- Whatever shows links must keep to the rule: a vault id the reader can't open is never named, counted or marked.
