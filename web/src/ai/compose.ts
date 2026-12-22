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

/**
 * The text of a note without properties, which no result gives it: a blank line before a rule at its start keeps it a rule.
 * A block a result starts with is never dropped, as it may be the person's own lines: Accept writes what the view shows.
 */
const headless = (text: string) => (noteParts(text).head ? `\n${text}` : text);

/** The note's text once the result is accepted: the body replaced, or the result on top of it with a rule between. */
export function accepted(mode: Exclude<AiMode, "new">, content: string, result: string): string {
  const { head, body } = noteParts(content);
  const next = mode === "replace" ? `${result.trim()}\n` : `${result.trim()}\n\n---\n\n${body.replace(/^\s*\n/, "")}`;
  return head ? head + next : headless(next);
}

/** The note's text once a result on a selection is accepted: the range replaced, the white space around its text kept. */
export function acceptedOn({ from, to }: { from: number; to: number }, content: string, result: string): string {
  const range = content.slice(from, to);
  const start = from + (range.length - range.trimStart().length);
  const end = to - (range.length - range.trimEnd().length);
  const text = content.slice(0, start) + result.trim() + content.slice(end);
  return noteParts(content).head ? text : headless(text);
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
  return numberedName(path.slice(0, slash + 1), path.slice(slash + 1).replace(/\.md$/i, ""), ` (${target.trim().replace(/[/\\]/g, "-")})`, n);
}

/** `<name><suffix>.md` in `folder` (with its slash), from 2 on numbered; the name is cut so the file name stays within what the server allows. */
export function numberedName(folder: string, name: string, suffix: string, n: number): string {
  const end = `${suffix}${n > 1 ? ` ${n}` : ""}`;
  const room = Math.max(MAX_NAME - ".md".length - end.length, 1);
  return `${folder}${[...name].slice(0, room).join("")}${end}.md`;
}

/** A new note's text: a translation's with its language in the frontmatter where the target is one of the interface's. */
export function newNoteText(target: string | null, result: string): string {
  const code = target === null ? null : languageOf(target);
  const text = `${result.trim()}\n`;
  return code ? `---\nlang: ${code}\n---\n${text}` : headless(text);
}
