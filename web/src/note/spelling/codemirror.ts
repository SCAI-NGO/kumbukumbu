// SPDX-License-Identifier: AGPL-3.0-or-later
// Spell checking in Write mode (ADR 0119): the browser's own, on the editor's content, with each paragraph's language
// on its lines and what isn't prose marked to be left alone.

import { Prec, StateField, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { paragraphLanguages } from "./detect";
import { noSpellRanges } from "./noSpell";

const leftAlone = Decoration.mark({ attributes: { spellcheck: "false" } });
const lineIn = new Map<string, Decoration>();
const line = (lang: string) => lineIn.get(lang) ?? lineIn.set(lang, Decoration.line({ attributes: { lang } })).get(lang)!;

function decorations(state: EditorState, languages: string[]): DecorationSet {
  const text = state.doc.toString();
  const ranges = [];
  for (const p of paragraphLanguages(text, languages)) {
    for (let at = state.doc.lineAt(p.from); ; at = state.doc.line(at.number + 1)) {
      ranges.push(line(p.lang).range(at.from));
      if (at.to >= p.to || at.number === state.doc.lines) break;
    }
  }
  for (const [from, to] of noSpellRanges(text)) if (to > from) ranges.push(leftAlone.range(from, to));
  return Decoration.set(ranges, true);
}

/** Spell checking in the given languages, the first one the note's: detected again as the text changes. */
export function spelling(languages: string[]): Extension {
  const field = StateField.define<DecorationSet>({
    create: (state) => decorations(state, languages),
    update: (set, tr) => (tr.docChanged ? decorations(tr.state, languages) : set),
    provide: (f) => EditorView.decorations.from(f),
  });
  // Above the editor's own `spellcheck: false`: the first of the attributes wins.
  return [field, Prec.high(EditorView.contentAttributes.of({ spellcheck: "true", lang: languages[0] }))];
}
