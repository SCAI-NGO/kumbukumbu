# Settings that follow the person — plan

Spec: [2026-12-13-account-settings-design.md](../specs/2026-12-13-account-settings-design.md), ADR 0191.

## Task 1 — Server: `AccountSettings` and its API

Pattern: `src/Kumbu.Server/Accounts/VaultIcons.cs` and `src/Kumbu.Server/Api/VaultIconsApi.cs` (sealed map on the user document, conditional write with three attempts, vault names in the API, ids on the server, only listed vaults answered, listed + hidden kept).

1. Tests first in `tests/Kumbu.Server.Tests/Accounts/AccountSettingsTests.cs` (service: round trip, partial update leaves the rest, null clears, tree orders by vault id dropped when not kept, discoveries appended/deduplicated/capped at 500, record doesn't open after key rotation → defaults, concurrent write conflict) and an API test (GET defaults, PATCH validation 400s for each field, tree order for unknown vault 400, session only).
2. `UserDocument.AccountSettingsSealed` (`accountSettings`, `BsonIgnoreIfNull`).
3. `Accounts/AccountSettings.cs`: record `AccountSettingsState(Language?, Voice?, SkinTone?, CsvDelimiter?, AutoRefresh?, TreeOrders by vault id, DiscoveriesSeen)`, label `kumbu/v1/account-settings`, context `account-settings:{userId}`; `ReadAsync`, `UpdateAsync(userId, userKey, change, keptVaultIds)`; value checks as static methods.
4. `Api/AccountSettingsApi.cs`: `GET /api/account/settings`, `PATCH /api/account/settings` (raw `JsonElement` fields so absent ≠ null, as `CalendarPreferencesRequest`), session only, body ≤ 32 KiB, 409 on conflict. Register in `Program.cs`.
5. Values: language `system`|`en`|`de`|`fr`|`es`|`it`|`uk`|`bg`|`ja`|`pt-BR`|`ko`|`zh-TW`|`sw`; voice `^[A-Za-z0-9]{1,64}$`; skin tone `none`|`light`|`medium-light`|`medium`|`medium-dark`|`dark`; CSV delimiter `;`|`,`|`\t`; auto refresh bool; tree order `name`|`name-desc`|`changed`|`changed-asc`|`created`|`created-asc`; discovery hash `^[0-9a-z]{1,7}$`, at most 500 per request.
6. Add the paths and schemas to `web/src/api/schema.d.ts` by hand.

## Task 2 — Web: the device's copy and the account

1. Tests first (Vitest): `web/src/settings/account.test.ts(x)` for the sync rules: account wins; device-only value is sent (first device wins); pending change wins and is sent; a failed send marks pending; discoveries merged both ways.
2. `web/src/settings/account.ts`: reads `GET /api/account/settings` once signed in (a hook mounted in the shell), applies each setting through its module's existing setter without re-sending, keeps `kumbu.settings.pending`; a `sendSetting(change)` that PATCHes, marking pending on failure.
3. Wire each module to send on change: `i18n/i18n.ts` (`applyLanguage`), `voice/api.ts` (`useChosenVoice` from the device state to a small store with the copy under the old key), `emoji/recent.ts` (`keepSkinTone`), `callouts/choice.ts` (`useSeen.see`), `shell/treeOrder.ts` (`useTreeOrder`; discreet vaults sent, not kept on the device), `note/blocks/csv.ts`, `note/autoRefresh.ts`.
4. Update comments that say "in this browser only" for the moved settings, and Settings texts that say so (all locales).
5. `pnpm -C web test --run`, `pnpm -C web build`, lint.
