// SPDX-License-Identifier: AGPL-3.0-or-later
// Export as Word… (ADR 0142): the note shown, or a manuscript, as print draws it, saved as a .docx. The converter and
// docx load only here.
import { showToast, dismissToast } from "../components/Toast";
import { i18n } from "../i18n/i18n";
import { parseProperties, splitFrontmatter } from "../note/properties";
import { whileDrawn } from "./printing";

/** The document's title: the note's `title:` property, else its name (`name`). */
export function wordTitle(name: string, content: string | null): string {
  const { frontmatter } = splitFrontmatter(content ?? "");
  const title = frontmatter === null ? undefined : parseProperties(frontmatter)?.find((p) => p.key === "title")?.value;
  return typeof title === "string" && title.trim() ? title.trim() : name;
}

/** US Letter where the browser's region uses it (the United States and Canada), else A4. */
export const usesLetter = (language = navigator.language) => /-(US|CA)\b/i.test(language);

/** A file name from the title: without the characters file systems refuse. */
export const fileName = (title: string) => `${title.replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ").replace(/\s+/g, " ").trim() || "Note"}.docx`;

export async function exportWord(title: string, root?: HTMLElement) {
  showToast(i18n.t("print.word.making"));
  try {
    const word = await import("./word");
    const file = await whileDrawn(root, async (marked) => word.wordFile(await word.noteHtml(marked), title, usesLetter()));
    dismissToast();
    if (!file) return;
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName(title);
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch {
    showToast(i18n.t("print.word.failed"));
  }
}
