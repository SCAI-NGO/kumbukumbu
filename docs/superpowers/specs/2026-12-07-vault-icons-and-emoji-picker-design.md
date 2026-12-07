# Vault icons and the emoji picker

- **Date:** 2026-12-07
- **Status:** Accepted (Chris, 2026-12-07: pulled into 1.0.0)
- **Decision record:** [ADR 0090](../../adr/0090-vault-icons-are-each-persons-own-and-sealed.md)

## 1. What

An emoji as a vault's icon, so that a vault is found at a glance; an emoji picker to choose it, with a search and the
emojis used lately; and the same picker in Write mode, on a key, to put an emoji into a note. Favourite vaults, first in
the switcher and in Your vaults, came before (#540).

## 2. UX review

Seven findings, posted to Chris on 2026-12-06 with a recommendation each and not answered before the build; built as
recommended, to be checked on staging.

1. **Favourites are set from the vault's ⋯ menu, Your vaults and the palette (Mod+D), not in the switcher's list.** A
   star shown on hover doesn't exist on a phone, and the list stays a quick chooser. (Done in #540.)
2. **Favourites are a group of their own at the top of the switcher's list, and not repeated below.** The list stays
   short. (Done in #540.)
3. **The icon is shown wherever the vault is named to choose or find it:** the switcher's title, its list, Your vaults,
   the palette's vault rows and the vault's page. A vault without one shows nothing in its place: a placeholder would
   make every vault look alike again.
4. **It is set with Icon… in the vault's ⋯ menu** (and so in the palette's vault level) and on the vault's page. The
   picker is a panel beside what opened it on a computer (centred where a menu, gone by then, opened it), a sheet on a
   phone; **Remove icon** takes it away.
5. **The recent row holds the last 24 emojis chosen, on this device** (as the other states of a device are), not on the
   account: nothing about it needs sealing, and nothing is sent. It names no vault, so it is kept for a discreet vault's
   choices too. The skin tone chosen is kept beside it.
6. **In Write mode, Mod+. opens the picker at the caret,** as Emoji in the toolbar's Insert does, and the emoji chosen
   is typed there. Ctrl+. on Windows and Linux, ⌘. on macOS, matched by its place or its character, as every
   shortcut is (`isKey`, #538). Free among the app's keys, and close to the systems' own emoji keys (Win+.). No
   `:shortcode` completion: that would be a second way to the same thing.
7. **The emoji data is the app's own:** served from `/assets`, kept by the app shell for offline use, never fetched from
   a CDN, and in the interface's language (English, German, French, Japanese, Spanish, Italian, Ukrainian; Bulgarian, which
   emojibase lacks, searches in English), so the search finds "Katze" in German.

## 3. Storage

As ADR 0090 says: her own map from vault id to emoji, sealed under a key derived from her user key, on her user
document (`vaultIconsSealed`). `GET /api/account/vault-icons` answers the icons of the vaults the session lists, by name;
`PUT /api/account/vault-icons/{vault}` with `{ "icon": "🌱" }` or `{ "icon": null }` sets or removes one, and answers the
same. Both are for her web session only (a key or an app gets 403).

- **One emoji:** a single grapheme of at most 48 UTF-16 units, made of symbols, their modifiers and variation selectors,
  joiners and tag characters, and a keycap's digit, # or *. Text is refused: an icon must never pass for a name.
- **Discreet vaults:** a hidden vault's icon is not answered, and a write to it is "There is no vault", as for any vault
  she doesn't have. A write keeps the icons of the vaults the session lists and of those it hides; any other, of a vault
  that is gone or no longer hers, is dropped then.
- **Concurrency:** a write changes one vault's icon, conditional on the stored map being the one read, and tries again
  (three times) over another device's write: each changes another vault, or the same one last-wins, so none is undone.
- **Rotation of the user key:** the icons no longer open and are gone, as the favourites bound to a vault.

## 4. The picker

[Frimousse](https://frimousse.liveblocks.io/) (MIT): unstyled, so it takes the app's look; virtualised; a search over
the emojis' names and tags; skin tones; React 19. Its data comes from `emojibase-data`, turned at build time into the
one file per language Frimousse reads (`scripts/emojiData.mjs`), `/assets/emoji-<hash>/<locale>.json`, about 0.2 to 0.3
MB each. Our own loader reads it (Frimousse's would cache it in `localStorage` and ask a CDN) and leaves out the emojis
newer than the device's font draws, as Frimousse's does. The recent row is ours: Frimousse has none.

The picker is a dialog: the search has the focus, arrows move through the grid, Enter chooses, Escape closes and gives
the focus back.
