// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The editor toolbar's groups, left to right (toolbars spec §3). Insert is shown as one group but folds in two parts:
 * `insert` (Attachment, Code block, Add properties, Table from the web, Emoji) and `editors` (Table, Formula, and Edit
 * Python block where the caret is in one), which stay longer.
 */
export type Group = "history" | "heading" | "inline" | "blocks" | "insert" | "editors" | "cleanup";
export const groups: readonly Group[] = ["history", "heading", "inline", "blocks", "insert", "editors", "cleanup"];

/** The group a part is shown in: `editors` is drawn inside Insert. */
export const shownIn = (g: Group): Group => (g === "editors" ? "insert" : g);

/** Each button is 32 px; Heading ▾ and Callout ▾ are wider for their label and arrow. */
const button = 32;
const widths: Record<Group, number> = {
  history: 2 * button,
  heading: 56,
  inline: 6 * button,
  blocks: 4 * button + 44,
  // Attachment, Code block, Add properties, Table from the web and Emoji, as many as can show.
  insert: 5 * button,
  editors: 2 * button,
  cleanup: button,
};
/** A divider between groups with its margins; Read and Focus mode at the end; ⋯ when anything is folded. */
const divider = 9;

/** The row's content width for `shown` (what its ResizeObserver reports, without its padding), with ⋯ or without. */
export const widthOf = (shown: readonly Group[], overflow: boolean) =>
  shown.reduce((sum, g) => sum + widths[g], 0) + divider * (new Set(shown.map(shownIn)).size - 1) + 2 * button + (overflow ? divider + button : 0);

/** What gives way first: Cleanup, Insert's Attachment, Code block and Add properties, Blocks, Table and Formula, Inline.
 * History and Heading always stay. */
const yields: readonly Group[] = ["cleanup", "insert", "blocks", "editors", "inline"];

/** The groups shown in a row `width` px wide and those folded into ⋯ (in the toolbar's order); 0 is a width not known. */
export function fold(width: number): { shown: Group[]; folded: Group[] } {
  let shown = [...groups];
  if (width <= 0 || widthOf(shown, false) <= width) return { shown, folded: [] };
  for (const g of yields) {
    shown = shown.filter((s) => s !== g);
    if (widthOf(shown, true) <= width) break;
  }
  return { shown, folded: groups.filter((g) => !shown.includes(g)) };
}
