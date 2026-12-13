# Settings that follow the person — design

- **Date:** 2026-12-13
- **Status:** decided by the maintainer on 2026-12-13, being built for 1.1.0
- **ADR:** [0191](../../adr/0191-a-setting-about-the-person-lives-on-the-account.md)

## 1. Problem

Almost every choice the web app remembers lives in the browser's `localStorage`. Some of them are about the person rather than the screen: the language they read in, the voice that reads to them, the skin tone of their emojis. On a second device they start again from the default, and one of them is visibly wrong: the count of new discoveries in the Me window differs between the phone and the desktop.

The inventory of every setting, with where it lived and where it goes, was reviewed with the maintainer on 2026-12-13. This design moves the ones decided for the account.

## 2. The rule

A setting lives on the **account** when it is about the person (their language, voice, habits), when it decides what the server does or stores, or when losing it on a second device is visibly wrong. It stays on the **device** when it is about the screen or the situation (text size, pane widths, the theme), the device's own state (the offline copy, the last note, the tabs), or when it is keyed by a note's path (folds, zooms, a table's view).

*Why:* the person carries the first kind from device to device; the second kind should differ between a phone and a desk. The theme stays on the device also for readability: the same person wants another scheme on the phone in a sunny park than at the desk (maintainer, 2026-12-13). Choices keyed by a note's path are many, small and cheap to lose, and keeping them on the device keeps a discreet vault's paths off the server's lists.

## 3. What moves

| Setting | Was (device key) | Values |
|---|---|---|
| Interface language | `kumbu.language` | `system` or one of the interface's languages |
| Read-aloud voice | `kumbu.query.voice:voice` | a voice id of the person's voice account |
| Emoji skin tone | `kumbu.emoji.skinTone` | `none`, `light`, `medium-light`, `medium`, `medium-dark`, `dark` |
| Discoveries seen | `kumbu.discoveries.seen` | up to 500 hashes (32-bit FNV-1a, base 36) |
| Tree order per vault | `kumbu.treeOrder.<vault>` | `name`, `name-desc`, `changed`, `changed-asc`, `created`, `created-asc` |
| To CSV's delimiter | `kumbu.csvDelimiter` | `;`, `,`, tab |
| Refresh Read mode automatically | `kumbu.autoRefresh` | on or off |

The Wikipedia languages are on the account already. A vault's colour and group follow from its kind (PR 666), so there is no choice of the person's to move. Everything else in the inventory stays where it is.

## 4. Server

One record per person, `AccountSettings`, on the user document as one JSON object **sealed** under a key derived from the user key (`kumbu/v1/account-settings`), as the vault icons and the calendar views are.

*Why sealed, and one record:* the tree orders name vaults and the discoveries are hashes of paths; sealing tells whoever reads the database nothing of them. One record keeps one read, one write path and one shape for every setting to come. The cost: after a rotation of the user key the record no longer opens, and every setting is back to its default, as the calendar views are.

- `GET /api/account/settings` answers every setting; a setting never chosen is `null` (the tree orders and discoveries: empty).
- `PATCH /api/account/settings` changes what it names and leaves the rest. A field set to `null` clears it. `treeOrders` changes only the vaults it names (`null` removes one's order); `discoveriesSeen` **adds** the hashes it names, the newest last, and the record keeps the last 500.
- Session only, as the vault icons: a person's setting, not an agent's.
- Each value is checked at the boundary (§3's values; a voice id is 1 to 64 letters and digits); the body is at most 32 KiB.
- The tree orders are keyed by the vault's id on the server and by its name in the API, as the vault icons are: only the vaults the session lists are answered, and an order of a vault gone or no longer the person's is dropped on the next write.
- Concurrent writes from two devices: the write is conditional on the record read and retried three times, as for the vault icons; then 409.

## 5. Web app

The device keeps a **copy** of each setting under its old key, and the account is the truth.

- At start the app reads the device's copy, as before: the language applies before sign-in and before the account answers, and everything works offline.
- Once signed in, the app reads `GET /api/account/settings`. A setting the account holds wins and is written to the device's copy. A setting the account has never had, while the device holds one, is sent up (**first device wins**: the migration from 1.0.0 is this rule on the first start).
- A change is applied at once, written to the device's copy and sent. A change that can't be sent (offline, an error) is marked **pending** on the device and sent at the next start; until then the device's value wins over the account's. The pending marks belong to the person (`kumbu.settings.pending.<hash of the user id>`, as the last note is kept, ADR 0045), so one person's unsent change never reaches another's account on a shared browser; a change made before sign-in only changes the device's copy. A change the server refuses (400, such as a tree order of a vault renamed meanwhile) is dropped, not tried again; tree orders go one vault per request, so a stale one holds back nothing else.
- Discoveries seen are merged both ways: the device's hashes not on the account are sent, the account's are added to the device's.
- A discreet vault's tree order is sent to the account (where it is sealed) but, as before, kept on the device only for the page.

*Why a copy and not the account alone:* the language must apply on the sign-in page, offline mode must keep working without the server, and the interface must not flash its default before the account answers.

## 6. Out of scope

Spell checking per note (a note's own setting, if it should travel at all, belongs in its frontmatter), the theme and text size (device by §2), and the Obsidian plugin, which has none of these settings.
