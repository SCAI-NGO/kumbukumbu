// SPDX-License-Identifier: AGPL-3.0-or-later

// A comment is a `> [!comment]` callout under the block it speaks of (teamwork design §1.1, ADR 0125).

const EXCERPT = 60;

/** A comment's title: the commented text in quotes, on one line, cut to 60 characters with "…"; empty without any. */
export function commentTitle(selection: string): string {
  const text = [...selection.replace(/\s+/g, " ").trim()];
  if (text.length === 0) return "";
  return `"${text.length > EXCERPT ? `${text.slice(0, EXCERPT).join("").trimEnd()}…` : text.join("")}"`;
}

/**
 * The source with a comment written after its 1-based line `end` (the end of the outermost block that holds the end of
 * the selection), with a blank line before and after it; every other byte unchanged, in the note's line endings.
 */
export function insertComment(source: string, end: number, title: string, text: string): string {
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const lines = source.split(eol);
  const body = text.split(/\r?\n/).map((line) => (line.trim() === "" ? ">" : `> ${line}`));
  const callout = [`> [!comment]${title ? ` ${title}` : ""}`, ...body];
  const after = lines.slice(end);
  return [...lines.slice(0, end), "", ...callout, ...(after.length > 0 && after[0].trim() !== "" ? [""] : []), ...after].join(eol);
}

// A comment callout's first line, at any quote depth: `> [!comment]`, `[!comment]+` or `[!comment]-`.
const comment = /^( {0,3}>(?:[ \t]*>)*[ \t]*\[!comment\])([+-]?)/i;

/**
 * The source with the comment on 1-based `line` resolved (folded, `[!comment]-`) or, resolved, reopened
 * (`[!comment]`), every other byte unchanged; null when that line holds no comment.
 */
export function commentToggle(source: string, line: number): string | null {
  const lines = source.split("\n");
  const at = line - 1;
  if (at < 0 || at >= lines.length || !comment.test(lines[at])) return null;
  lines[at] = lines[at].replace(comment, (_, head: string, fold: string) => `${head}${fold === "-" ? "" : "-"}`);
  return lines.join("\n");
}
