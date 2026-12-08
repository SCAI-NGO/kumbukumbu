// SPDX-License-Identifier: AGPL-3.0-or-later
// New notes from templates (ADR 0122) and day and week notes from the vault's (ADR 0123): the text they start with.
import { findFolder, type TreeFolder } from "../api/notes";
import { weekId, weekOf } from "../calendar/dates";
import { frontmatterEnd } from "./frontmatterText";
import { atxHeading } from "./outline";
import { formatMoment, templateEdit, templatesFolder, type Context } from "./templates";

/** A folder's default template: `_template.md` in it, any case, which every new note made there starts from. */
export const isFolderTemplate = (path: string) => /(^|\/)_template\.md$/i.test(path);

/** The default template of `folder` (`/Work/Meetings`): its own, not one of a folder above it; null without one. */
export function folderTemplateOf(root: TreeFolder, folder: string): string | null {
  return findFolder(root, folder)?.notes.find((n) => isFolderTemplate(n.path))?.path ?? null;
}

/** Where the note's body starts: past its frontmatter's closing line. */
function bodyStart(text: string): number {
  const lines = text.split("\n");
  const close = frontmatterEnd(lines);
  return close < 0 ? 0 : Math.min(text.length, lines.slice(0, close + 1).join("\n").length + 1);
}

/** The template filled in as a note of its own: its properties as the note's, then its body. */
const filled = (template: string, at: Context) => templateEdit("", 0, 0, template, at).edit.text;

/**
 * The text of a new note made from `template`: its properties and body filled in, `{{title}}` empty, since the note
 * is named by the heading typed first (nameFromHeading.ts). Where the body doesn't start with a level-1 heading, an
 * empty one goes above it for that.
 */
export function newNoteText(template: string, at: Omit<Context, "title">): string {
  const text = filled(template, { ...at, title: "" });
  const start = bodyStart(text);
  const body = text.slice(start);
  const first = body.split("\n").find((l) => l.trim() !== "");
  if (first === undefined) return `${text.slice(0, start)}# `;
  if (atxHeading(first.replace(/\r$/, ""))?.level === 1) return text;
  return `${text.slice(0, start)}# \n\n${body}`;
}

/** Where the caret goes in a note that starts with an empty heading, `# ` (a new one): after it, where the title is typed. */
export function emptyHeadingCaret(text: string): number | null {
  const start = bodyStart(text);
  const line = text.slice(start).split("\n")[0].replace(/\r$/, "");
  return line === "# " ? start + 2 : null;
}

export type Period = "today" | "this-week";

/** The vault's template for day notes or week notes, as Obsidian's Periodic Notes names them by convention. */
export const periodTemplate = (vault: string, period: Period) => `${templatesFolder(vault)}/${period === "today" ? "Daily" : "Weekly"}.md`;

/** The name of today's note (`2026-11-19`) or this week's (`2026-W47`) in `zone`, as the server names them. */
export function periodTitle(period: Period, now: Date, zone: string): string {
  const day = formatMoment(now, zone, "YYYY-MM-DD");
  return period === "today" ? day : weekId(weekOf(day));
}

/** A day or week note's text from the vault's template, `{{title}}` its name: the template decides its heading. */
export const periodNoteText = (template: string, title: string, at: Omit<Context, "title">) => filled(template, { ...at, title });
