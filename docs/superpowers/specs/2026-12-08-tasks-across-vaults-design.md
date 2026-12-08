# Tasks across vaults (gap report U3)

- **Date:** 2026-12-08
- **Status:** Built (Run 2, stream WS-B)
- **Decision record:** [ADR 0137](../../adr/0137-tasks-are-read-from-the-notes-on-demand.md)

Every `- [ ]` line in every vault, in one list, with its dates read as Obsidian Tasks and Dataview write them, ticked from
the list. The defaults below were confirmed by the maintainer on 2026-12-08.

## 1. What a task is

- A list item with a checkbox, behind any quote markers, indentation or a list on the same line (`- [ ]`, `* [x]`,
  `1. [/]`, `> - [ ]`, `1. - [ ]`), as Read mode's checkbox reads it (`web/src/note/taskToggle.ts`), with text after it.
- Not in the frontmatter, fenced code or `%%` comments.
- Not in a template: the vault's `Templates/` folder at its top (the folder Insert template reads) and every
  `_template.md` (a folder's default template, ADR 0122). Not in the archive (`_archive/`). A folder named `Templates`
  lower in the vault is an ordinary folder.
- A task without a date is still a task.

**Statuses.** `[ ]`, `[/]` and every other character are open; `[x]`, `[X]` and `[-]` (cancelled) are done and hidden.

**What its line says.** Obsidian Tasks' emoji: 📅 due, ⏳ scheduled, 🛫 start, ✅ done, ➕ created and ❌ cancelled
(read only to be left out of the title), 🔺 ⏫ 🔼 🔽 ⏬ priority, 🔁 recurrence (shown as text, no logic). Dataview's
`[due:: …]` or `(due:: …)`, with `scheduled`, `start`, `completion`, `created`, `priority` and `repeat`. A date that
isn't one (`📅 2026-13-40`) stays in the title. A block id (`^abc`) at the end goes. **Tags:** those on the task's line
and in its note's frontmatter: a task in a note tagged `#project/kumbu` belongs to that project, as a calendar entry does.

## 2. Groups and order

A task's day is its due date, else its scheduled date, else its start date, in the person's time zone.

- **Overdue:** a due or scheduled day before today. A start date alone is never overdue: it says when a task may begin,
  so once that day has come the task has no date to keep and goes to No date.
- **Today**, **Next 7 days** (tomorrow to today + 7), **Later**, **No date**.
- Within a group: priority (highest, high, medium, none, low, lowest, as Obsidian Tasks ranks them), then day, then
  where it stands.

## 3. Where they show

- **Me › Tasks** (`/me/tasks`), a tab after What's on: every open task of every vault the session shows (a hidden
  discreet vault's are not read). The vaults as chips above the list (All vaults or one), the tags as the list's chips,
  its search. **No date** is folded at the end: it is the largest group.
- **In a vault:** the drawer has **Tasks** under Calendar, which opens Me › Tasks with that vault chosen
  (`/me/tasks?vault=Work`).
- **What's on:** a Tasks section under the agenda with the tasks overdue, due today or within 7 days, and **All tasks**.
- **The vault's calendar:** a day lists its open dated tasks under its entries, in the week and the month list.
- **Agents:** `sh tasks [path] [--due today|week|overdue] [--tag T]`, the same list as text:
  `path:line  [status] title  due 2026-12-08 · high · repeats every week`, under the group headings. `--due week` is
  today and the next 7 days. It is a reader, so it runs on a checkpoint too, and in the web console.
- The palette's Me level has **Tasks**.

## 4. Ticking

☐ beside a task writes `[x]` in place of its status and nothing else: no ✅ date (Obsidian Tasks adds one only with its
own setting on, and a silently added date surprises). The message "Done: …" offers **Undo**, which writes the status the
task had back (`[/]` stays `[/]`).

`POST /api/vaults/{vault}/tasks/tick` with `{path, line, text, status}`: the line must still hold a task with exactly
that text, else `409` and nothing is written (the note changed since the list was read). `status` is one character, not
a bracket. It is a write as the caller, so a member who may only read gets `403` and sees no box.

## 5. Not done

- No recurrence logic: ticking a 🔁 task does not make the next one.
- No editing of dates from the list; the note is one tap away.
- No stored index: see ADR 0137.

## 6. Manual verification

1. In a vault, write a note with `- [ ] Pay rent 📅 <today>`, `- [ ] Call ⏫`, `- [/] Draft [due:: <yesterday>]` and
   `- [x] Done`. Open Me › Tasks: Draft under Overdue (red), Pay rent under Today, Call folded under No date · 1.
2. Tick Pay rent: it goes, "Done: Pay rent · Undo" shows, the note reads `- [x] Pay rent`. Undo: `- [ ]` again.
3. Put a task in `Templates/Daily.md` and in a folder's `_template.md`: neither shows.
4. In a shared vault where you may only read, its tasks show without a box.
5. The drawer's Tasks opens the list with that vault's chip pressed.
6. What's on shows Draft and Pay rent in its Tasks section; the calendar shows Pay rent on today.
7. Ask an agent to run `tasks --due today`.
