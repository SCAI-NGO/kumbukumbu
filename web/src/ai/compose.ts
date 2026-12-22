// SPDX-License-Identifier: AGPL-3.0-or-later
// What Accept writes (AI actions spec §8.3, §8.4): the body only, the note's frontmatter kept byte for byte.
import { languages } from "../i18n/i18n";
import { frontmatterEnd } from "../note/frontmatterText";
import { MAX_NAME } from "../note/nameFromHeading";
import type { AiMode } from "./api";

/** The note's frontmatter block with its closing line's break, and the body after it, as the server splits them. */
export function noteParts(content: string): { head: string; body: string } {
  const lines = content.split("\n");
  const end = frontmatterEnd(lines.map((l) => l.replace(/\r$/, "")));
  if (end < 0) return { head: "", body: content };
  return { head: lines.slice(0, end + 1).join("\n") + "\n", body: lines.slice(end + 1).join("\n") };
}

/** The note's body: what a run was sent, and what Changes compares the result with. */
export const bodyOf = (content: string) => noteParts(content).body;

/** Whether an AI action can run on this range of a note: below the properties, and not blank (deepened AI actions spec §1). */
export const selectable = (content: string, from: number, to: number) => to > from && content.slice(from, to).trim() !== "" && from >= noteParts(content).head.length;

/** A line of a frontmatter block: `key: value`, a list item, an indented line, or blank. */
const yamlLine = /^([A-Za-z_][\w .-]*:(\s|$)|-(\s|$)|\s|$)/;

/**
 * A result as a body: a frontmatter block it starts with is dropped, so a model's answer never sets a note's properties;
 * a block that doesn't read as one (a thematic break, then text) is kept.
 */
const resultBody = (result: string) => {
  const text = result.trim();
  const lines = text.split("\n").map((l) => l.replace(/\r$/, ""));
  const end = frontmatterEnd(lines);
  if (end < 0 || !lines.slice(1, end).every((l) => yamlLine.test(l))) return text;
  return noteParts(text).body.trim();
};

/** The note's text once the result is accepted: the body replaced, or the result on top of it with a rule between. */
export function accepted(mode: Exclude<AiMode, "new">, content: string, result: string): string {
  const { head, body } = noteParts(content);
  const text = resultBody(result);
  return mode === "replace" ? `${head}${text}\n` : `${head}${text}\n\n---\n\n${body.replace(/^\s*\n/, "")}`;
}

/** The note's text once a result on a selection is accepted: the range replaced, the white space around its text kept. */
export function acceptedOn({ from, to }: { from: number; to: number }, content: string, result: string): string {
  const range = content.slice(from, to);
  const start = from + (range.length - range.trimStart().length);
  const end = to - (range.length - range.trimEnd().length);
  const text = content.slice(0, start) + resultBody(result) + content.slice(end);
  // A rule at the note's start and one further down would read as properties: a blank line before it keeps it a rule.
  return !noteParts(content).head && noteParts(text).head ? `\n${text}` : text;
}

/** The interface language a target names, by its own name or its code ("Deutsch", "de"), else null. */
export const languageOf = (target: string): string | null => {
  const wanted = target.trim().toLowerCase();
  return languages.find((l) => l.name.toLowerCase() === wanted || l.code.toLowerCase() === wanted)?.code ?? null;
};

/**
 * Where the `n`th try of a new note goes: `<name> (<suffix>).md` beside the original, from 2 on numbered; the suffix a
 * translation's target, or a custom prompt's name.
 */
export function newNoteName(path: string, target: string, n: number): string {
  const slash = path.lastIndexOf("/");
  const name = path.slice(slash + 1).replace(/\.md$/i, "");
  const suffix = ` (${target.trim().replace(/[/\\]/g, "-")})${n > 1 ? ` ${n}` : ""}`;
  // The original's name is cut so the file name stays within what the server allows.
  const room = Math.max(MAX_NAME - ".md".length - suffix.length, 1);
  return `${path.slice(0, slash + 1)}${[...name].slice(0, room).join("")}${suffix}.md`;
}

/** A new note's text: a translation's with its language in the frontmatter where the target is one of the interface's. */
export function newNoteText(target: string | null, result: string): string {
  const code = target === null ? null : languageOf(target);
  return `${code ? `---\nlang: ${code}\n---\n` : ""}${resultBody(result)}\n`;
}
