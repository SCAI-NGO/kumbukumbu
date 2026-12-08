// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SourceArea } from "./sourceArea";
import type { Edit } from "./textEdit";

/** A dictated passage in place of the selection, with a space before it where it would otherwise run into a word. */
export function dictatedEdit(value: string, start: number, end: number, text: string): Edit {
  const spaced = start === 0 || /\s/.test(value[start - 1]) ? text : ` ${text}`;
  const caret = start + spaced.length;
  return { start, end, text: spaced, selStart: caret, selEnd: caret };
}

/** A committed transcript at the caret, as typed (voice spec, decision 7): one step of undo each. */
export const insertDictated = (area: SourceArea, text: string) => area.edit(dictatedEdit(area.value, area.selectionStart, area.selectionEnd, text));
