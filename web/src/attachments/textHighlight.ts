// SPDX-License-Identifier: AGPL-3.0-or-later
// A text file's content in the lightbox, highlighted as a python block's is in Read mode: a Lezer parser (CodeMirror's
// legacy modes where Lezer has none in the app) and its tok-* class names, no editor.
import { StreamLanguage, type StreamParser } from "@codemirror/language";
import { javascript, json, typescript } from "@codemirror/legacy-modes/mode/javascript";
import { properties } from "@codemirror/legacy-modes/mode/properties";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { xml } from "@codemirror/legacy-modes/mode/xml";
import { yaml } from "@codemirror/legacy-modes/mode/yaml";
import { classHighlighter, highlightCode } from "@lezer/highlight";
import { highlightPython } from "../python/highlight";
import type { TextLanguage } from "./textPreview";

const modes = { yaml, json, toml, xml, properties, shell, javascript, typescript } as Record<Exclude<TextLanguage, "python">, StreamParser<unknown>>;
const parsers = new Map<TextLanguage, StreamLanguage<unknown>["parser"]>();

/** The code in pieces of text and their tok-* classes ("" for none), line breaks as "\n" pieces. */
export function highlightText(code: string, language: TextLanguage): { text: string; classes: string }[] {
  if (language === "python") return highlightPython(code);
  let parser = parsers.get(language);
  if (!parser) parsers.set(language, (parser = StreamLanguage.define(modes[language]).parser));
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
