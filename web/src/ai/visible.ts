// SPDX-License-Identifier: AGPL-3.0-or-later

// Everything that shows nothing, turns text around or passes for a space: control, format, private-use, unassigned and
// separator characters, what Unicode says to ignore (variation selectors, tags, Hangul fillers) and the blank Braille pattern.
const hidden = /[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/gu;

/** A text whose hidden characters show as their code, `⟨U+202E⟩`; tab, line feed and space stay (deepened AI actions spec §2.2). */
export const visible = (text: string) =>
  text.replace(hidden, (c) => (c === "\t" || c === "\n" || c === " " ? c : `⟨U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟩`));
