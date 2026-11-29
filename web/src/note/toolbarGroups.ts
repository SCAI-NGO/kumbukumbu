// SPDX-License-Identifier: AGPL-3.0-or-later

/** The editor toolbar's groups, left to right (toolbars spec §3). */
export type Group = "history" | "heading" | "inline" | "blocks" | "insert" | "cleanup";
export const groups: readonly Group[] = ["history", "heading", "inline", "blocks", "insert", "cleanup"];

/** Each button is 32 px; Heading ▾ and Callout ▾ are wider for their label and arrow. */
const button = 32;
const widths: Record<Group, number> = { history: 2 * button, heading: 56, inline: 6 * button, blocks: 4 * button + 44, insert: 4 * button, cleanup: button };
/** A divider between groups with its margins; the row's padding; Read and Focus mode at the end; ⋯ when anything is folded. */
const divider = 9;
const padding = 16;

/** The row's width for `shown`, with ⋯ or without. */
export const widthOf = (shown: readonly Group[], overflow: boolean) =>
  shown.reduce((sum, g) => sum + widths[g], 0) + divider * (shown.length - 1) + padding + 2 * button + (overflow ? divider + button : 0);

/** What gives way first: Cleanup, Insert, Blocks, Inline. History and Heading always stay. */
const yields: readonly Group[] = ["cleanup", "insert", "blocks", "inline"];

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
