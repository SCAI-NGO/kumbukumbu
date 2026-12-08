// SPDX-License-Identifier: AGPL-3.0-or-later
// A text file's content in the lightbox, and a fenced block in Read mode, highlighted as a python block's is: a Lezer
// parser (CodeMirror's legacy modes where Lezer has none in the app) and its tok-* class names, no editor. Read mode
// loads this module on demand (CodeBlock), so its modes stay out of the reading bundle.
import { StreamLanguage, type StreamParser } from "@codemirror/language";
import { c, cpp, csharp, java, kotlin } from "@codemirror/legacy-modes/mode/clike";
import { css } from "@codemirror/legacy-modes/mode/css";
import { diff } from "@codemirror/legacy-modes/mode/diff";
import { dockerFile } from "@codemirror/legacy-modes/mode/dockerfile";
import { go } from "@codemirror/legacy-modes/mode/go";
import { javascript, json, typescript } from "@codemirror/legacy-modes/mode/javascript";
import { lua } from "@codemirror/legacy-modes/mode/lua";
import { powerShell } from "@codemirror/legacy-modes/mode/powershell";
import { r } from "@codemirror/legacy-modes/mode/r";
import { ruby } from "@codemirror/legacy-modes/mode/ruby";
import { rust } from "@codemirror/legacy-modes/mode/rust";
import { standardSQL } from "@codemirror/legacy-modes/mode/sql";
import { swift } from "@codemirror/legacy-modes/mode/swift";
import { properties } from "@codemirror/legacy-modes/mode/properties";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { html, xml } from "@codemirror/legacy-modes/mode/xml";
import { yaml } from "@codemirror/legacy-modes/mode/yaml";
import { classHighlighter, highlightCode } from "@lezer/highlight";
import { highlightPython } from "../python/highlight";
import type { CodeLanguage } from "../note/fenceLanguage";

const modes = {
  yaml, json, toml, xml, html, properties, shell, javascript, typescript, css, sql: standardSQL, c, cpp, csharp, java, kotlin, go, rust, diff,
  dockerfile: dockerFile, powershell: powerShell, ruby, swift, lua, r,
} as Record<Exclude<CodeLanguage, "python">, StreamParser<unknown>>;
const parsers = new Map<CodeLanguage, StreamLanguage<unknown>["parser"]>();

/** The code in pieces of text and their tok-* classes ("" for none), line breaks as "\n" pieces. */
export function highlightText(code: string, language: CodeLanguage): { text: string; classes: string }[] {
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
