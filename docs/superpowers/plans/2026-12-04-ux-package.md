# UX package (0.9.0) — plan

Spec: [`2026-12-04-ux-package-design.md`](../specs/2026-12-04-ux-package-design.md). One pull request per step, each reviewable and mergeable on its own, in this order: the shared pieces first, then the surfaces that use them.

1. **Foundations** (#490, merged). The `danger`, `danger-solid`, `on-danger` and `raised` tokens; `dangerButtonClass`; the Undo toast (`components/Toast.tsx`, mounted once in the shell); the flag swatch row (`flags/FlagSwatches.tsx`); menu items with blocks (`group`, a divider between blocks), `danger`, `hint` and a row of their own (`render`). The spec and this plan.
2. **Note menu** (§1, #491). Five blocks; the swatch row; the publishing toggle with its lock; Move to trash with Undo; the Flag dialog's check; F2 and Del on the focused tree row.
3. **Folder markers on the server** (§2, data model). `.vaultkeep` in every folder, written wherever a folder comes into being; an idempotent migration when a vault is opened; ADR 0072. xUnit first.
4. **Command registry** (§9.1). Every command defined once; the note menu, the Shift+F10 menu and the palette read from it; "Note history…".
5. **Folder menu** (§2), as the registry's folder scope. Copy file path; Move to trash with the count, the inline confirmation and Undo; a folder in the trash as one entry, restored as a whole.
6. **Vault menu** (§3), as the registry's vault scope. The fixed blocks; the toolbar's overflow by priority; the clock opens the History hub.
7. **Palette with levels** (§9.2–9.4). The scope stack with breadcrumbs, Shift+F10 at the note's level, title search with "Elsewhere".
8. **Lists** (§10). `DataItem`, `ListRow`, `ListView` (search, automatic tag filters, collapsed history, paging) and the table variant.
9. **Lists migrated** (§10.5): Admin › Users as a table, Admin › Invitations, Me › Published, Settings › Fetching.
10. **History hub** (§4), on `ListView`. Changes, Activity, Checkpoints, Trash, Fetch log in one window; the Trash tab as rows.
11. **Recent changes, global** (§7), on `ListView`, and the bottom bar.
12. **Delete vault dialog** (§5).
13. **Share dialog** (§6), on `ListView`.
14. **Settings › Access** (§8), on `ListView`, and the unified new-access dialog.

Each pull request adds its entry to the version's changelog in Kumbu² the day it merges.
