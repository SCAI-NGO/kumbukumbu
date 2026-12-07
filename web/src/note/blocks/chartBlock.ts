// SPDX-License-Identifier: AGPL-3.0-or-later
import { guessChart } from "./chartData";
import { readChart, type ChartSettings } from "./chartSettings";
import { computeNote, writeValues } from "./tableFormulas";
import { chartWritten, withChart, type Table } from "./tableModel";
import { MAX_LINES } from "./tableSettings";

/**
 * An embedded chart (embeddable charts spec, ADR 0091): a `kumbu:chart` comment right above an embed of a table by its
 * block id draws that table as a chart, live from the note it is in.
 *
 *     <!-- kumbu:chart -->
 *     ![[Sales#^q3]]
 *
 * An empty comment draws the table's own chart; one with the keys of a table's `chart` section, at its top level, draws
 * a view of its own.
 */

const ONE_LINE = /^<!--[ \t]*kumbu:chart[ \t]*-->$/;
const OPEN = "<!-- kumbu:chart";

/** The settings lines of a chart comment (none for a one-line one); null for any other HTML. */
export function chartComment(html: string): string[] | null {
  const lines = html.split("\n").map((l) => l.replace(/\r$/, ""));
  if (lines.length === 1) return ONE_LINE.test(lines[0].trim()) ? [] : null;
  if (lines.length > MAX_LINES || lines[0].trimEnd() !== OPEN || lines[lines.length - 1].trim() !== "-->") return null;
  return lines.slice(1, -1);
}

/** The chart a comment's lines set out; null where they set out nothing, and the table's own chart is drawn. */
export function ownChart(lines: string[]): ChartSettings | null {
  if (lines.every((l) => l.trim() === "" || /^[ \t]*#/.test(l))) return null;
  return readChart(["chart:", ...lines.map((l) => `  ${l}`)]);
}

export type EmbeddedChart = { kind: "chart"; table: Table } | { kind: "noTable" };

/**
 * The table of `content` whose block id is `id` (ignoring case, as a block reference finds it), its formula columns
 * holding their values as Read mode computes them, and drawn as `own` says or, without it, as its own chart. A Read mode
 * view's sort and filter play no part: they are the reader's, on one device (ADR 0089).
 */
export function embeddedChart(content: string, id: string, own: ChartSettings | null): EmbeddedChart {
  const { tables, results } = computeNote(content);
  const at = tables.findIndex((t) => t.id?.toLowerCase() === id.toLowerCase());
  if (at < 0) return { kind: "noTable" };
  const table = results?.[at] ? writeValues(tables[at].table, results[at]) : tables[at].table;
  return { kind: "chart", table: own ? withChart(table, own) : table };
}

/** A note's path as an embed names it: its path in its vault, without `.md` (`/Work/Reports/Sales.md` → `Reports/Sales`). */
export const embedTarget = (path: string) => path.split("/").slice(2).join("/").replace(/\.md$/i, "");

/** The chart as the editor shows it (the first guess where the table has none), as a chart comment above its embed. */
export function chartBlock(target: string, id: string, table: Table): string {
  const shown = table.chart ? table : guessChart(table);
  const lines = chartWritten(shown)!.slice(1).map((l) => l.slice(2));
  return ["<!-- kumbu:chart", ...lines, "-->", `![[${target}#^${id}]]`].join("\n");
}

const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");

/** A block id for a table, six letters and digits, as Obsidian makes them, that no `^id` of the note has. */
export function newBlockId(content: string, random = randomId): string {
  const taken = new Set([...content.matchAll(/\^([A-Za-z0-9-]+)/g)].map((m) => m[1].toLowerCase()));
  for (;;) {
    const id = random();
    if (!taken.has(id)) return id;
  }
}

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: { hProperties?: Record<string, unknown> } & Record<string, unknown>;
  position?: { start: { line: number }; end: { line: number } };
}

/**
 * A remark plugin, before the wiki links (which show raw HTML as text): a chart comment shows nothing, and the
 * paragraph on the line right below it carries its settings (`dataChart`, the lines as JSON) for `remarkChartEmbeds`.
 */
export function remarkChartComments() {
  const walk = (node: MdNode) => {
    const children = node.children;
    if (!children) return;
    for (let i = 0; i < children.length; i++) {
      const html = children[i];
      const lines = html.type === "html" ? chartComment(html.value ?? "") : null;
      if (lines === null) {
        walk(html);
        continue;
      }
      children.splice(i--, 1);
      const next = children[i + 1];
      if (next?.type === "paragraph" && html.position && next.position?.start.line === html.position.end.line + 1)
        next.data = { ...next.data, hProperties: { ...next.data?.hProperties, dataChart: JSON.stringify(lines) } };
    }
  };
  return (tree: MdNode) => walk(tree);
}

/**
 * A remark plugin, after the wiki links: a paragraph that is one embed on a line of its own (`![[Sales#^q3]]`) hands its
 * chart settings to the embed, which draws the table as a chart; any other paragraph drops them.
 */
export function remarkChartEmbeds() {
  const walk = (node: MdNode) => {
    node.children?.forEach(walk);
    const settings = node.data?.hProperties?.dataChart;
    if (settings === undefined) return;
    delete node.data!.hProperties!.dataChart;
    const embeds = (node.children ?? []).filter((c) => c.type === "wikiLink" && c.data?.hProperties?.dataEmbed === "block");
    if (embeds.length === 1) embeds[0].data!.hProperties!.dataChart = settings;
  };
  return (tree: MdNode) => walk(tree);
}
