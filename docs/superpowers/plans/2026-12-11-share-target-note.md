# Share to a chosen note Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/capture` lets her pick the note a share lands in: the vault's Inbox, a recent note, any note through the folders, or a new note.

**Architecture:** A small per-device store of recent targets (`web/src/capture/targets.ts`), `saveShare` taking a target instead of always `Inbox.md`, and a `TargetPicker` component under the vault dropdown of `CapturePage`.

**Tech Stack:** React, TanStack Query, i18next, Vitest + Testing Library (`web/`).

**Spec:** `docs/superpowers/specs/2026-12-11-share-target-note-design.md`

## Global Constraints

- British English in code, comments and docs; UI strings in `web/src/i18n/locales/en/capture.ts`, and every other locale under `web/src/i18n/locales/*/capture.ts` gets a translation (they `satisfies Messages<typeof en>`).
- Saving still only on a tap (ADR 0162); nothing is written while the picker is used.
- At most 5 recent targets per vault; storage key `kumbu.capture.targets`; forgotten by `forgetCaptures`.
- Files of a share always go to `Inbox/` of the chosen vault.
- Commands: `pnpm -C web test --run <file>`, `pnpm -C web build` (type check), `pnpm -C web lint` if present.

## Review Focus

1. A remembered target that was deleted or moved: not offered, Inbox preselected; a save to a picked note that vanished meanwhile fails with the server's error and does not create it.
2. A read-only note (`readOnlyMine` or `readOnlyOwner`) is neither offered as recent nor pickable in the browser.
3. A new note name that exists in the folder, differing only in case: refused before any write.
4. Corrupt or foreign JSON under `kumbu.capture.targets` (or storage throwing): treated as no recents, no crash.
5. A discreet vault while hidden: none of its recents shown (they follow the vault list).

---

### Task 1: Recent targets and saving into a chosen note

**Files:**
- Create: `web/src/capture/targets.ts`, `web/src/capture/targets.test.ts`
- Modify: `web/src/capture/inbox.ts` (`appendEntry` heading), `web/src/capture/inbox.test.ts`, `web/src/capture/save.ts`, `web/src/capture/shares.ts` (`forgetCaptures`)

**Interfaces:**
- Produces:
  - `export type Target = { kind: "inbox" } | { kind: "note"; path: string } | { kind: "new"; path: string }` — `path` relative to the vault, with `.md` (`"Projects/Pump.md"`).
  - `export const CAPTURE_TARGETS = "kumbu.capture.targets"` (in `shares.ts`, next to `CAPTURE_VAULT`).
  - `recentTargets(vault: string): string[]` — most recent first, at most 5, `[]` on any storage or parse problem.
  - `rememberTarget(vault: string, path: string): void` — moves `path` to the front of that vault's list (exact-match dedupe), keeps 5; swallows storage errors. The Inbox is never stored (callers don't call it for `inbox`).
  - `appendEntry(current: string | null, entry: string, heading = "Inbox"): string` — a new note starts `# ${heading}\n\n${entry}\n`.
  - `saveShare(share, vault, target: Target, fileAt, now, zone): Promise<string>` — target inserted as third parameter.

- [ ] **Step 1: Tests** in `targets.test.ts`: empty → `[]`; remember A, B, A → `["A","B"]`; 6 paths → 5 kept, oldest dropped; vaults kept apart; garbage JSON (`"{"`, `"[1]"`, `'{"Work":"x"}'`) → `[]`; `forgetCaptures()` removes the key. In `inbox.test.ts`: `appendEntry(null, "- x", "Pump")` → `"# Pump\n\n- x\n"`. Save tests go through `CapturePage.test.tsx` in Task 2.
- [ ] **Step 2:** Run, see them fail.
- [ ] **Step 3:** Implement. In `saveShare`: the note path is `INBOX_NOTE` for inbox, else `target.path`. For `note`, a 404 on read throws `HttpError(404, …)` instead of creating. For `new`, never read: PUT without version once, with content `appendEntry(null, entry, titleOf(path))` (title = file name without `.md`); any error (409 included) throws. Inbox unchanged. Files unchanged (`Inbox/`). When the entry is null (nothing but failed files), answer as today.
- [ ] **Step 4:** Run tests, pass. `forgetCaptures` also removes `CAPTURE_TARGETS`.
- [ ] **Step 5:** Commit "Remember recent share targets and save a share into a chosen note".

### Task 2: The note picker on /capture

**Files:**
- Create: `web/src/capture/TargetPicker.tsx`
- Modify: `web/src/capture/CapturePage.tsx`, `web/src/capture/CapturePage.test.tsx`, `web/src/i18n/locales/*/capture.ts`

**Interfaces:**
- Consumes: `Target`, `recentTargets`, `rememberTarget`, `saveShare` from Task 1; `useTree(vault)`, `findFolder`, `TreeFolder` from `web/src/api/notes.ts`.
- Produces: `TargetPicker({ vault, value, onChange }: { vault: string; value: Target; onChange(t: Target): void })`.

Behaviour (spec, "The page", 1–8): radio rows (min-h-11) — Inbox first, then `recentTargets(vault)` that exist in the tree as notes (`kind === "note"`) and are not read-only, plus a picked note not among them; labels are the path without `.md`, `/` shown as ` / `. "Choose another note…" swaps the rows for a browser (breadcrumb buttons, folders then notes of `kind === "note"` and not read-only, "Back"); picking returns to the rows. "New note…" shows a name input and folder `<select>` (all folders; top level labelled like the move dialog's "Work (top level)") with a button "Use this name"; refused with `capture.exists` when a note of that path (ignoring case) exists, `capture.badName` when empty or containing `/`; adds `.md` unless typed. `CapturePage`: holds `target`; on vault change or once the tree is known, preselects the first valid recent, else inbox; the Save label is `capture.saveTo` with `{{vault}}` and `{{note}}` ("Save to Work › Pump", "Save to Work › Inbox"); after success calls `rememberTarget(vault, path)` for non-inbox targets.

New English strings (`en/capture.ts`): `note: "Note"`, `inbox: "Inbox"`, `choose: "Choose another note…"`, `newNote: "New note…"`, `back: "Back"`, `name: "Name"`, `folder: "Folder"`, `topLevel: "{{vault}} (top level)"`, `useName: "Use this name"`, `exists: "There's a note named {{name}} already."`, `badName: "A name can't be empty or contain /."`, `empty: "No notes here."`, `saveTo: "Save to {{vault}} › {{note}}"`; `save` may go if unused.

- [ ] **Step 1: Tests** in `CapturePage.test.tsx` (tree with `Projects/Pump.md`, `Reading list.md`, a read-only `Locked.md`, an image): existing test's button becomes "Save to Work › Inbox"; recent `Projects/Pump.md` stored → preselected, Save writes the entry at the end of Pump.md with its version; browse into Projects, pick Pump → selected, saved there; read-only and deleted recents not offered, Inbox checked; New note "Ideas" in Projects → PUT `/api/notes/Work/Projects/Ideas.md` with `{ content: "# Ideas\n\n- 2026-12-08 09:14 …\n" }` and no version, then it is the first recent; New note "pump" in Projects refused with "There's a note named pump.md already."; switching vault selects that vault's recent or Inbox; a picked note deleted meanwhile (404 on read) shows the error and writes nothing.
- [ ] **Step 2:** Run, see them fail.
- [ ] **Step 3:** Implement `TargetPicker` and the page changes; add the strings to all locales.
- [ ] **Step 4:** `pnpm -C web test --run src/capture src/i18n` and `pnpm -C web build` pass.
- [ ] **Step 5:** Commit "Let a share go to a note she picks".

### Task 3: Docs

- [ ] README's "Share to Kumbu²" paragraph: the Note choice (Inbox, recent, Choose another note…, New note…), the entry at the end of the chosen note, files still in `Inbox/`, ADR 0168. Commit "Describe choosing the note a share lands in".
