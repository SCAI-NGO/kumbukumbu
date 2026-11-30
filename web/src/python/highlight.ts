// SPDX-License-Identifier: AGPL-3.0-or-later
// A python block's code in Read mode, highlighted (preview spec §3.1): Lezer's parser and its class names, no editor.
import { classHighlighter, highlightCode } from "@lezer/highlight";
import { parser } from "@lezer/python";

/** The code in pieces of text and their tok-* classes ("" for none), line breaks as "\n" pieces. */
export function highlightPython(code: string): { text: string; classes: string }[] {
  const pieces: { text: string; classes: string }[] = [];
  highlightCode(
    code,
    parser.parse(code),
    classHighlighter,
    (text, classes) => pieces.push({ text, classes }),
    () => pieces.push({ text: "\n", classes: "" }),
  );
  return pieces;
}
