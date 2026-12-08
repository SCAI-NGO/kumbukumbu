// SPDX-License-Identifier: AGPL-3.0-or-later
// Completion in a python block's editor from the note's live session (Python session tools spec §3, ADR 0109): names,
// attributes, the `kumbu` API with its signatures and a frame's columns, as Python itself lists them. No language
// server; before Python runs, and while a run goes, Python's builtins and the code's own names.
import type { CompletionSource } from "@codemirror/autocomplete";
import { globalCompletion } from "@codemirror/lang-python";
import { syntaxTree } from "@codemirror/language";
import type { PythonSession } from "./session";

const quiet = new Set(["Comment", "String", "FormatString"]);

/** Completions for the caret from `session()`'s Python, Python's builtins where it has none or is busy. */
export function sessionCompletion(session: () => PythonSession | null): CompletionSource {
  return async (context) => {
    const line = context.state.doc.lineAt(context.pos);
    const before = line.text.slice(0, context.pos - line.from);
    const key = /\[["']([^"']*)$/.exec(before);
    const word = /\w*$/.exec(before)![0];
    if (!key && quiet.has(syntaxTree(context.state).resolveInner(context.pos, -1).name)) return null;
    if (!key && !context.explicit && word === "" && !before.endsWith(".")) return null;
    const items = (await session()?.inspect({ what: "complete", before })) ?? null;
    if (context.aborted) return null;
    if (items === null) return key || /\.\w*$/.test(before) ? null : globalCompletion(context);
    return {
      from: context.pos - (key ? key[1].length : word.length),
      options: items.map(({ label, type, detail }) => ({ label, type, detail })),
      validFor: key ? /^[^"']*$/ : /^\w*$/,
    };
  };
}
