// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { parseAst } from "vite";
import { expect, it } from "vitest";

/**
 * Words written straight into the interface, which no language but English would show (ADR 0082): text between JSX
 * tags and the attributes people read or hear. Names and symbols are not words; a place that must stay English says
 * so with `i18n-ignore` on its line.
 */
const src = join(import.meta.dirname, "..");
const read = new Set(["aria-label", "title", "placeholder", "alt", "aria-valuetext", "aria-description", "label"]);
// Letters that make a word: two in a row, so that "×", "⌘K", "A–Z" or "px" alone are not.
const word = /\p{L}{2}/u;
const notWords = new Set(["Kumbu²", "Kumbu", "Markdown", "Python", "CSV", "SVG", "PNG", "PDF", "ZIP", "JSON", "YAML", "OK", "Ctrl", "Alt", "Shift", "Enter", "Esc", "Tab", "px", "KaTeX", "Mermaid", "Obsidian", "WebDAV", "MCP", "XY", "LaTeX", "stderr"]);

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return e.name === "i18n" || e.name === "test" ? [] : files(path);
    return /\.tsx$/.test(e.name) && !/\.test\.tsx$/.test(e.name) ? [path] : [];
  });
}

interface Node {
  type: string;
  start: number;
  [key: string]: unknown;
}

const isNode = (v: unknown): v is Node => typeof v === "object" && v !== null && typeof (v as Node).type === "string";
const literal = (v: unknown): string | null => {
  if (!isNode(v)) return null;
  if (v.type === "Literal" && typeof v.value === "string") return v.value;
  if (v.type === "JSXExpressionContainer") return literal(v.expression);
  if (v.type === "TemplateLiteral" && (v.expressions as unknown[]).length === 0) return ((v.quasis as Node[])[0].value as { cooked: string }).cooked;
  return null;
};

function wordsIn(path: string): string[] {
  const text = readFileSync(path, "utf8");
  const lines = text.split("\n");
  const lineOf = (at: number) => text.slice(0, at).split("\n").length - 1;
  const found: string[] = [];
  const isWords = (s: string) => word.test(s) && !notWords.has(s.trim());
  const report = (node: Node, what: string) => {
    const line = lineOf(node.start);
    if (lines[line].includes("i18n-ignore") || lines[line - 1]?.includes("i18n-ignore")) return;
    found.push(`${relative(src, path)}:${line + 1} ${what.trim().replace(/\s+/g, " ").slice(0, 60)}`);
  };
  const visit = (node: Node) => {
    if (node.type === "JSXText" && isWords(node.value as string)) report(node, node.value as string);
    if (node.type === "JSXAttribute" && read.has((node.name as Node).name as string)) {
      const value = literal(node.value);
      if (value !== null && isWords(value)) report(node, value);
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) child.filter(isNode).forEach(visit);
      else if (isNode(child)) visit(child);
    }
  };
  visit(parseAst(text, { lang: "tsx" }) as unknown as Node);
  return found;
}

it("writes no words straight into the interface", () => {
  expect(files(src).flatMap(wordsIn)).toEqual([]);
});
