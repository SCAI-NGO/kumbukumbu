// SPDX-License-Identifier: AGPL-3.0-or-later
// The note's languages, as its frontmatter names them: `lang: [de, en]` (ADR 0119).

import { frontmatterEnd } from "../frontmatterText";
import { parseProperties, splitFrontmatter } from "../properties";
import type { Edit } from "../textEdit";

const BOM = "﻿";
/** A language tag (BCP 47's shape, loosely): anything else is no language and never reaches the page. */
const tag = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

const propertiesOf = (text: string) => {
  const { frontmatter } = splitFrontmatter(text.startsWith(BOM) ? text.slice(1) : text);
  return frontmatter === null ? [] : parseProperties(frontmatter);
};

/** The languages the note's `lang` names, or null where it names none. */
export function noteLanguages(content: string): string[] | null {
  const lang = propertiesOf(content)?.find((p) => p.key === "lang");
  if (!lang) return null;
  const codes = (Array.isArray(lang.value) ? lang.value : [lang.value]).map((v) => v.trim()).filter((v) => tag.test(v));
  return codes.length ? [...new Set(codes)] : null;
}

/**
 * The note's text with `lang: [de, en]` in its frontmatter, in the place of the `lang` it had or as its last line
 * (a frontmatter made for it where there is none), or without `lang` for null; every other byte as it was. Null
 * where the frontmatter can't be read.
 */
export function withLanguages(content: string, languages: string[] | null): string | null {
  if (!propertiesOf(content)) return null;
  const bom = content.startsWith(BOM) ? BOM : "";
  const lines = content.slice(bom.length).split("\n");
  const cr = lines[0].endsWith("\r") ? "\r" : "";
  const line = languages && `lang: [${languages.filter((l) => tag.test(l)).join(", ")}]${cr}`;
  const end = frontmatterEnd(lines.map((l) => l.replace(/\r$/, "")));
  if (end < 0) return line ? bom + [`---${cr}`, line, `---${cr}`, ...lines].join("\n") : content;
  const at = lines.findIndex((l, i) => i > 0 && i < end && /^lang:/.test(l));
  if (at < 0) return line ? bom + [...lines.slice(0, end), line, ...lines.slice(end)].join("\n") : content;
  let last = at;
  while (last + 1 < end && /^\s+-(\s|$)|^-\s/.test(lines[last + 1])) last++;
  return bom + [...lines.slice(0, at), ...(line ? [line] : []), ...lines.slice(last + 1)].join("\n");
}

/** `withLanguages` as one edit of the text's changed part, the selection kept where it was in the text; null for no change. */
export function languagesEdit(value: string, languages: string[] | null, selStart: number, selEnd: number): Edit | null {
  const next = withLanguages(value, languages);
  if (next === null || next === value) return null;
  let start = 0;
  while (start < value.length && start < next.length && value[start] === next[start]) start++;
  let tail = 0;
  while (tail < value.length - start && tail < next.length - start && value[value.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  const end = value.length - tail;
  const moved = (at: number) => (at >= end ? at + next.length - value.length : Math.min(at, start));
  return { start, end, text: next.slice(start, next.length - tail), selStart: moved(selStart), selEnd: moved(selEnd) };
}
