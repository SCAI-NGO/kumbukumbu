// SPDX-License-Identifier: AGPL-3.0-or-later

/** The toolbar's targets, in the row's order (UX package spec §3): the tree's tools, then the vault's views. */
export type Tool = "newNote" | "newFolder" | "sort" | "reveal" | "collapse" | "find" | "calendar" | "board" | "history" | "menu";

/** Each icon's target; they sit without a gap, as each is 48 px already. */
const icon = 48;

/** Higher stays longer (spec §3); + New note and ⋯ always stay. */
const priority: Record<Exclude<Tool, "newNote" | "menu">, number> = {
  newFolder: 3,
  find: 2,
  calendar: 2,
  board: 2,
  history: 2,
  sort: 1,
  reveal: 1,
  collapse: 1,
};

/**
 * Which of `tools` fit in a row `width` px wide, + New note being `newNote` px, and which go into ⋯ (at its top, in the
 * toolbar's order): the lowest priority first, and of one priority the rightmost first. A width of 0 is one not known
 * (nothing laid out yet, or no layout at all): everything shows.
 */
export function cut(width: number, tools: readonly Tool[], newNote: number): { shown: Tool[]; inMenu: Tool[] } {
  const widthOf = (shown: readonly Tool[]) => shown.reduce((sum, t) => sum + (t === "newNote" ? newNote : icon), 0);
  const order = tools
    .filter((t): t is keyof typeof priority => t !== "newNote" && t !== "menu")
    .map((t, i) => ({ t, i }))
    .sort((a, b) => priority[a.t] - priority[b.t] || b.i - a.i)
    .map(({ t }) => t);
  let shown = [...tools];
  if (width > 0) {
    for (const t of order) {
      if (widthOf(shown) <= width) break;
      shown = shown.filter((s) => s !== t);
    }
  }
  return { shown, inMenu: tools.filter((t) => !shown.includes(t)) };
}
