# UX package (0.9.0) — plan

Spec: [`2026-12-04-ux-package-design.md`](../specs/2026-12-04-ux-package-design.md). One pull request per step, each reviewable and mergeable on its own, in this order: the shared pieces first, then the surfaces that use them.

1. **Foundations.** The `danger`, `danger-solid`, `on-danger` and `raised` tokens; `dangerButtonClass`; the Undo toast (`components/Toast.tsx`, mounted once in the shell); the flag swatch row (`flags/FlagSwatches.tsx`); menu items with blocks (`group`, a divider between blocks), `danger`, `hint` and a row of their own (`render`). The spec and this plan.
2. **Note menu** (§1). Five blocks; the swatch row; the publishing toggle with its lock; Move to trash with Undo; the Flag dialog's check; F2 and Del on the focused tree row.
3. **Folder lifecycle on the server** (§2, data model). `.vaultkeep` in every folder, written wherever a folder comes into being; an idempotent migration; any folder to the trash as one entry, restored as a whole. xUnit first; an ADR.
4. **Folder menu** (§2). Copy file path; Move to trash with the count, the inline confirmation and Undo.
5. **Vault menu** (§3). The fixed blocks; the toolbar's overflow by priority; the clock opens the History hub.
6. **History hub** (§4). Changes, Activity, Checkpoints, Trash, Fetch log in one window; the Trash tab as rows.
7. **Recent changes, global** (§7), and the bottom bar.
8. **Delete vault dialog** (§5).
9. **Share dialog** (§6).
10. **Settings › Access** and the unified new-access dialog (§8).

Each pull request adds its entry to the version's changelog in Kumbu² the day it merges.
