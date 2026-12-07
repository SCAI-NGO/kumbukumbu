# 0090. A vault's icon is each person's own, sealed under her user key

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris
- **Spec:** [Vault icons and the emoji picker](../superpowers/specs/2026-12-07-vault-icons-and-emoji-picker-design.md)

## Context

Vaults get an emoji as their icon, so that they are found at a glance in the switcher, its list and Your vaults. A
shared vault has several people; a discreet vault must leave no trace while it is hidden.

## Decision

The icon is each person's own, as her own name for a vault shared with her is: one emoji per vault, kept on her user
document as one map from the vault's id to the emoji, sealed under a key derived from her user key (`vaultIconsSealed`,
label `kumbu/v1/vault-icons`), read and changed only by her web session, and only for the vaults the session lists.

## Why

The icon is a way for her to find her vaults; what helps one person find a vault needn't help another. One icon per
vault, set by its owner, would make members live with the owner's choice and would need a field sealed under the vault
key and a right to change it. The favourites (command palette spec) already keep what names a vault under the user key,
with the rules for hidden discreet vaults that this needs; the icons follow them.

## Consequences

- A database reader learns nothing of her vaults from the icons, beyond how large the sealed map is.
- A hidden discreet vault's icon is neither answered nor changed, and is kept until it is shown again.
- A rotation of the user key loses the icons, as it loses the favourites bound to a vault.
- A member sees her own icon on a shared vault, never the owner's.
