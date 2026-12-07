// SPDX-License-Identifier: AGPL-3.0-or-later
// A code editor on CodeMirror 6 (python preview spec §3.2): the text, its language's highlighting and indentation, in
// the app's colours. It knows nothing of notes or of running code, so other languages and editors can move into it.
import { defaultKeymap, history, historyKeymap, indentWithTab, toggleTabFocusMode } from "@codemirror/commands";
import { pythonLanguage } from "@codemirror/lang-python";
import { bracketMatching, indentOnInput, syntaxHighlighting } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { classHighlighter } from "@lezer/highlight";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

const languages = { python: pythonLanguage };

// The keys of the window around the editor: Esc is its Cancel and Ctrl/⌘+Enter its Done, so CodeMirror leaves them.
const windowKeys = new Set(["Escape", "Mod-Enter"]);

// The app's tokens, which every colour scheme sets, light and dark; the code's colours are the tok-* classes (index.css).
const theme = EditorView.theme({
  "&": { height: "100%", backgroundColor: "var(--bg)", color: "var(--text-body)" },
  "&.cm-focused": { outline: "2px solid var(--accent)", outlineOffset: "-2px" },
  ".cm-scroller": { fontFamily: "inherit", lineHeight: "1.6" },
  ".cm-content": { caretColor: "var(--accent)", padding: "8px 0" },
  ".cm-cursor": { borderLeftColor: "var(--accent)" },
  ".cm-gutters": { backgroundColor: "var(--surface)", color: "var(--muted)", borderRight: "1px solid var(--line)" },
  // As the base theme's own rule for a focused editor, which would outrank a plain `.cm-matchingBracket`.
  "&.cm-focused .cm-matchingBracket": { backgroundColor: "var(--surface-2)", outline: "1px solid var(--line)" },
});

/**
 * Tab indents, and Ctrl+M (`toggleTabFocusMode`) makes it move the focus instead, which the label says, so the keyboard
 * never gets stuck; Shift+Enter is `onRun`. `value` is followed when it changes from outside; `label` and `language`
 * are read when the editor is made.
 */
export default function CodeEditor({
  value,
  onChange,
  language,
  label,
  onRun,
  autoFocus = false,
}: {
  value: string;
  onChange(next: string): void;
  language: keyof typeof languages;
  label: string;
  onRun?(): void;
  autoFocus?: boolean;
}) {
  const { t } = useTranslation();
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const handlers = useRef({ onChange, onRun });
  handlers.current = { onChange, onRun };

  useEffect(() => {
    const made = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          history(),
          indentOnInput(),
          bracketMatching(),
          languages[language],
          syntaxHighlighting(classHighlighter),
          keymap.of([
            { key: "Shift-Enter", run: () => (handlers.current.onRun ? (handlers.current.onRun(), true) : false) },
            { key: "Ctrl-m", run: toggleTabFocusMode },
            indentWithTab,
            ...historyKeymap,
            ...defaultKeymap.filter((binding) => !binding.key || !windowKeys.has(binding.key)),
          ]),
          // A tabindex, so a dialog's focus trap counts the editor among its controls (Shift+Tab out of it goes back);
          // data-autofocus, so a dialog that opens with the editor in it already focuses the editor, not its first control.
          EditorView.contentAttributes.of({ "aria-label": t("editor.code.label", { label }), tabindex: "0", ...(autoFocus ? { "data-autofocus": "" } : {}) }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) handlers.current.onChange(update.state.doc.toString());
          }),
          theme,
        ],
      }),
    });
    view.current = made;
    if (autoFocus) made.focus();
    return () => {
      made.destroy();
      view.current = null;
    };
    // Made once; `value` is followed below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const current = view.current;
    if (current && current.state.doc.toString() !== value) current.dispatch({ changes: { from: 0, to: current.state.doc.length, insert: value } });
  }, [value]);

  // 16 px, as the app's text fields: iOS zooms in on smaller ones.
  return <div ref={host} className="h-full min-h-0 font-mono text-[max(1rem,16px)]" />;
}
