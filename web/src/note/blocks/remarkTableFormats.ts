// SPDX-License-Identifier: AGPL-3.0-or-later
import { formatCell } from "./columnFormats";
import { isClose, isOpen, readSettings } from "./tableSettings";

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  position?: { start: { line: number }; end: { line: number } };
}

const textOf = (node: MdNode): string => node.value ?? (node.children ?? []).map(textOf).join("");

/** The formats of a settings comment, by column name; null for any other HTML. */
function formatsOf(html: MdNode) {
  const lines = (html.value ?? "").split("\n").map((l) => l.replace(/\r$/, ""));
  if (lines.length < 2 || !isOpen(lines[0]) || !isClose(lines[lines.length - 1])) return null;
  return readSettings(lines.slice(1, -1))?.formats ?? null;
}

function walk(node: MdNode, locale: string) {
  const children = node.children;
  if (!children) return;
  for (let i = 0; i < children.length; i++) {
    const html = children[i];
    const table = children[i + 1];
    const formats = html.type === "html" && table?.type === "table" && html.position && table.position?.start.line === html.position.end.line + 1 ? formatsOf(html) : null;
    if (formats) {
      // The comment shows nothing; the table's body shows its raw values formatted.
      children.splice(i, 1);
      const [header, ...body] = table.children ?? [];
      const entries = (header?.children ?? []).map((cell) => formats.find(([name]) => name === textOf(cell).trim())?.[1] ?? "");
      for (const row of body)
        (row.children ?? []).forEach((cell, c) => {
          const only = cell.children?.length === 1 ? cell.children[0] : null;
          const shown = only?.type === "text" && entries[c] ? formatCell(only.value!.trim(), entries[c], locale) : null;
          if (shown !== null) only!.value = shown;
        });
    } else walk(html, locale);
  }
}

/**
 * A remark plugin (block editors spec §4.7): a table's settings comment right above it is hidden, and the cells of its
 * formatted columns show their raw values in the reader's language.
 */
export function remarkTableFormats(options: { locale?: string } = {}) {
  const locale = options.locale ?? (typeof navigator === "undefined" ? "en-GB" : navigator.language);
  return (tree: MdNode) => walk(tree, locale);
}
