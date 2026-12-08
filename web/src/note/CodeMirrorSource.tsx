// SPDX-License-Identifier: AGPL-3.0-or-later
// Write mode's source on CodeMirror 6 (ADR 0118): the raw Markdown, highlighted, with an undo that every toolbar,
// completion and block edit goes into.
import { defaultKeymap, history, historyKeymap, isolateHistory, redo, undo } from "@codemirror/commands";
import { deleteMarkupBackward, insertNewlineContinueMarkupCommand, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { Compartment, EditorSelection, EditorState, Prec, StateEffect, StateField, type Text } from "@codemirror/state";
import { Decoration, EditorView, keymap, type DecorationSet } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import type { Found } from "../find/match";
import type { Caret, SourceArea } from "./sourceArea";
import { moveLines } from "./moveLines";
import { spelling as spellingIn } from "./spelling/codemirror";
import type { Edit } from "./textEdit";

// Keys the app has already: Ctrl/⌘+I is italic (the toolbar), not CodeMirror's "select the syntax around".
const appKeys = new Set(["Mod-i"]);

// Enter on an empty item always ends the list (a nested one moves out a level), as in Obsidian. CodeMirror's default
// makes a tight list loose on its second item instead, with a blank line, and a nested one leaves a space behind.
const markdownKeys = [
  { key: "Enter", run: insertNewlineContinueMarkupCommand({ nonTightLists: false }) },
  { key: "Backspace", run: deleteMarkupBackward },
];
// The toolbar promises Ctrl+Shift+Z for redo everywhere; CodeMirror binds it on Linux and macOS only.
const redoKeys = [{ key: "Mod-Shift-z", run: redo, preventDefault: true }];

// The find bar's marks, as decorations: they scroll and wrap with the text.
const setMarks = StateEffect.define<{ found: Found[]; current: number }>();
const match = Decoration.mark({ class: "cm-find-match" });
const currentMatch = Decoration.mark({ class: "cm-find-match cm-find-current" });
const marks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    let next = set.map(tr.changes);
    for (const effect of tr.effects) {
      if (!effect.is(setMarks)) continue;
      const { found, current } = effect.value;
      // An empty match (a regex like `^`) has nothing to mark; the selection shows where it is.
      next = Decoration.set(found.flatMap((m, i) => (m.end > m.start ? [(i === current ? currentMatch : match).range(m.start, m.end)] : [])));
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

// The app's tokens, which every colour scheme sets; the write size and the font are the host's.
const theme = EditorView.theme({
  "&": { height: "100%", backgroundColor: "transparent", color: "var(--text-body)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "inherit", lineHeight: "1.65" },
  ".cm-content": { caretColor: "var(--accent)", padding: "1.25rem 1.375rem" },
  ".cm-line": { padding: "0" },
  ".cm-cursor": { borderLeftColor: "var(--accent)" },
  ".cm-find-match": { backgroundColor: "var(--highlight)", borderRadius: "2px" },
  // Typewriter scrolling: room below the last line, so it too can stand in the middle.
  "&.cm-typewriter .cm-content": { paddingBottom: "50vh" },
  ".cm-find-current": { backgroundColor: "color-mix(in srgb, var(--accent) 35%, transparent)", outline: "1px solid var(--accent)" },
});

// Markdown's own marks (`#`, `*`, `[`) recede; what they mark keeps the text's colour, so every scheme stays readable.
const markdownStyle = HighlightStyle.define([
  { tag: tags.heading, fontWeight: "600", color: "var(--text)" },
  { tag: tags.strong, fontWeight: "600" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: [tags.link, tags.url], color: "var(--accent-text)" },
  { tag: tags.monospace, color: "var(--code-string)" },
  { tag: [tags.processingInstruction, tags.contentSeparator, tags.meta], color: "var(--muted)" },
  { tag: tags.quote, fontStyle: "italic" },
]);

/**
 * Focus mode's typewriter scrolling (gap report W9): CodeMirror keeps the caret this far from the top and the bottom
 * whenever it scrolls it into view, so the caret's line stays near the middle as one types or moves.
 */
const typewriter = [
  EditorView.scrollMargins.of((view) => {
    const margin = Math.max(0, view.scrollDOM.clientHeight / 2 - view.defaultLineHeight);
    return { top: margin, bottom: margin };
  }),
  EditorView.editorAttributes.of({ class: "cm-typewriter" }),
];

/**
 * The editor while spell checking is on (ADR 0119): its content stays the browser's own editable text. CodeMirror
 * takes typing through EditContext on Chrome for Android, where the browser checks no spelling at all; its static
 * `EDIT_CONTEXT` switch, read as a view is made, turns that off for the views of this class.
 */
class CheckedView extends EditorView {
  static EDIT_CONTEXT = false;
}

/** Alt+↑ and Alt+↓: the lines, or the list item with its children, moved as one step of the undo (`moveLines`). */
function moveBy(by: -1 | 1) {
  return (view: EditorView) => {
    const { from, to, anchor, head } = view.state.selection.main;
    const edit = moveLines(view.state.doc.toString(), from, to, by);
    if (!edit) return true;
    const backward = head < anchor;
    view.dispatch({
      changes: { from: edit.start, to: edit.end, insert: edit.text },
      selection: backward ? EditorSelection.single(edit.selEnd, edit.selStart) : EditorSelection.single(edit.selStart, edit.selEnd),
      scrollIntoView: true,
      userEvent: "move.line",
    });
    return true;
  };
}

/** CodeMirror's view through the surface the code around the editor uses (`SourceArea`). */
class CodeMirrorArea implements SourceArea {
  private readonly events = new EventTarget();
  private text: { doc: Text; value: string } | null = null;

  // Another view as spell checking switches; the same area, which the code around has subscribed to.
  constructor(public view: EditorView) {}

  get value() {
    const { doc } = this.view.state;
    if (this.text?.doc !== doc) this.text = { doc, value: doc.toString() };
    return this.text.value;
  }
  get selectionStart() {
    return this.view.state.selection.main.from;
  }
  get selectionEnd() {
    return this.view.state.selection.main.to;
  }
  get selectionDirection() {
    const { anchor, head } = this.view.state.selection.main;
    return anchor === head ? "none" : head < anchor ? "backward" : "forward";
  }
  setSelectionRange(start: number, end: number, direction?: "forward" | "backward" | "none") {
    const length = this.view.state.doc.length;
    const from = Math.min(Math.max(0, start), length);
    const to = Math.min(Math.max(from, end), length);
    this.view.dispatch({ selection: direction === "backward" ? EditorSelection.single(to, from) : EditorSelection.single(from, to) });
  }
  setRangeText(text: string, start: number, end: number) {
    this.view.dispatch({ changes: { from: start, to: end, insert: text } });
  }
  edit({ start, end, text, selStart, selEnd }: Edit) {
    if (!this.view.hasFocus) this.view.focus();
    // A tool's edit is an undo step of its own: typing right after it would otherwise join it within half a second.
    this.view.dispatch({ changes: { from: start, to: end, insert: text }, selection: EditorSelection.single(selStart, selEnd), scrollIntoView: true, userEvent: "input", annotations: isolateHistory.of("full") });
  }
  focus() {
    // CodeMirror focuses without scrolling.
    this.view.focus();
  }
  get scrollTop() {
    return this.view.scrollDOM.scrollTop;
  }
  set scrollTop(top: number) {
    this.view.scrollDOM.scrollTop = top;
  }
  get clientHeight() {
    return this.view.scrollDOM.clientHeight;
  }
  getBoundingClientRect() {
    return this.view.scrollDOM.getBoundingClientRect();
  }
  get isConnected() {
    return this.view.dom.isConnected;
  }
  contains(node: Node | null) {
    return !!node && this.view.dom.contains(node);
  }
  caret(at: number): Caret {
    const spot = this.view.coordsAtPos(at);
    if (spot) return { left: spot.left, top: spot.top, bottom: spot.bottom };
    // Outside what is drawn: its line by the editor's measures, which it keeps for the whole text.
    const line = this.view.lineBlockAt(at);
    const top = this.view.documentTop + line.top;
    return { left: this.view.contentDOM.getBoundingClientRect().left, top, bottom: top + Math.min(line.height, this.view.defaultLineHeight) };
  }
  undo() {
    undo(this.view);
  }
  redo() {
    redo(this.view);
  }
  mark(found: Found[], current: number) {
    this.view.dispatch({ effects: setMarks.of({ found, current }) });
  }
  addEventListener(type: string, listener: () => void) {
    this.events.addEventListener(type, listener);
  }
  removeEventListener(type: string, listener: () => void) {
    this.events.removeEventListener(type, listener);
  }
  notify(type: "input" | "select" | "focus") {
    this.events.dispatchEvent(new Event(type));
  }
}

export type SourceEvents = {
  /** The user's change, or a toolbar's: the text as it is now. */
  change(text: string): void;
  /** The selection moved; after the editor's update, so the handler may edit. */
  select(): void;
  keyDown(e: KeyboardEvent): void;
  paste(e: ClipboardEvent): void;
  scroll(): void;
  blur(): void;
};

/**
 * The editor, made once; `value` is followed when it changes from outside, and `attributes` (the completions' ARIA)
 * as they change. It puts itself into `area` before the editor's own layout effects run, as a textarea's ref would.
 */
export default function CodeMirrorSource({
  area,
  value,
  label,
  attributes,
  className,
  typewriter: centred = false,
  spelling = null,
  on,
}: {
  area: RefObject<SourceArea | null>;
  value: string;
  label: string;
  attributes: Record<string, string | undefined>;
  className: string;
  /** Focus mode: the caret's line kept near the middle. */
  typewriter?: boolean;
  /** The note's languages, the first its own, for the browser's spell checking; null where it is off (ADR 0119). */
  spelling?: string[] | null;
  on: SourceEvents;
}) {
  const host = useRef<HTMLDivElement>(null);
  const made = useRef<CodeMirrorArea | null>(null);
  const handlers = useRef(on);
  handlers.current = on;
  const aria = useRef(new Compartment());
  const scrolling = useRef(new Compartment());
  const checking = useRef(new Compartment());
  const latestSpelling = useRef(spelling);
  latestSpelling.current = spelling;
  const latestCentred = useRef(centred);
  latestCentred.current = centred;
  // The texts this editor reported that `value` hasn't come back with yet: React may bring them later, and more than
  // the latest one (a completion picked right after typing), so each is known as the editor's own.
  const reported = useRef<string[]>([]);
  const restart = useRef<(text: string, at: number) => void>(() => {});
  const latestAttributes = useRef(attributes);
  latestAttributes.current = attributes;

  // Spell checking switched on or off makes the view again (`CheckedView`), from the state of the one before: its text,
  // caret and undo, and its focus and scroll.
  const checked = !!spelling;
  const kept = useRef<{ source: CodeMirrorArea; state: EditorState; focused: boolean; top: number } | null>(null);

  useLayoutEffect(() => {
    // Through `made`, never this run's view: the state, and so these handlers, may live on in the view made next.
    const base = [
      history(),
      markdownLanguage,
      syntaxHighlighting(markdownStyle),
      EditorView.lineWrapping,
      // First the editor's own keys (completions, toolbar shortcuts, Alt+Enter); what they take, CodeMirror leaves.
      Prec.highest(
        EditorView.domEventHandlers({
          keydown: (e) => (handlers.current.keyDown(e), e.defaultPrevented),
          paste: (e) => (handlers.current.paste(e), e.defaultPrevented),
          focus: () => void made.current?.notify("focus"),
          blur: () => void handlers.current.blur(),
        }),
      ),
      keymap.of([
        { key: "Alt-ArrowUp", run: moveBy(-1) },
        { key: "Alt-ArrowDown", run: moveBy(1) },
        ...markdownKeys,
        ...historyKeymap,
        ...redoKeys,
        ...defaultKeymap.filter((binding) => !binding.key || !appKeys.has(binding.key)),
      ]),
      // As the textarea: its id and label, the phone's autocorrect and capitals, no spelling marks on Markdown.
      EditorView.contentAttributes.of({ id: "markdown-source", "aria-label": label, spellcheck: "false", autocorrect: "on", autocapitalize: "sentences" }),
      marks,
      EditorView.updateListener.of((update) => {
        const source = made.current;
        if (!source) return;
        if (update.docChanged) {
          // Bounded: a host that never echoes its text keeps no backlog.
          reported.current = [...reported.current.slice(-50), source.value];
          handlers.current.change(source.value);
          source.notify("input");
        }
        if (update.docChanged || update.selectionSet) {
          source.notify("select");
          // Not inside the update: a handler may edit (a formula cell recalculated as the caret leaves it).
          queueMicrotask(() => handlers.current.select());
        }
      }),
      theme,
    ];
    const extensions = () => [
      ...base,
      aria.current.of(EditorView.contentAttributes.of(latestAttributes.current as Record<string, string>)),
      scrolling.current.of(latestCentred.current ? typewriter : []),
      checking.current.of(latestSpelling.current ? spellingIn(latestSpelling.current) : []),
    ];
    // A text from outside (the note reloaded, a version kept) starts afresh, as a textarea's undo does: undoing into the
    // text it replaced would bring back what the user chose to leave.
    restart.current = (text, at) => {
      view.setState(EditorState.create({ doc: text, selection: EditorSelection.cursor(Math.min(at, text.length)), extensions: extensions() }));
      made.current?.notify("input");
    };
    const before = kept.current;
    kept.current = null;
    const View = checked ? CheckedView : EditorView;
    const view = new View({ parent: host.current!, state: before?.state ?? EditorState.create({ doc: value, extensions: extensions() }) });
    const source = before?.source ?? new CodeMirrorArea(view);
    source.view = view;
    made.current = source;
    area.current = source;
    if (before) {
      view.scrollDOM.scrollTop = before.top;
      if (before.focused) view.focus();
    }
    const scroll = () => handlers.current.scroll();
    view.scrollDOM.addEventListener("scroll", scroll);
    return () => {
      view.scrollDOM.removeEventListener("scroll", scroll);
      kept.current = { source, state: view.state, focused: view.hasFocus, top: view.scrollDOM.scrollTop };
      if (area.current === source) area.current = null;
      made.current = null;
      view.destroy();
    };
    // Made once, and again as spell checking switches; `value` and `attributes` are followed below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checked]);

  // Only a value that changed from outside: one this editor reported comes back as it is, and may lag its latest text.
  useEffect(() => {
    const source = made.current;
    if (!source) return;
    const own = reported.current.indexOf(value);
    if (own >= 0) return void reported.current.splice(0, own + 1);
    reported.current = [];
    if (source.value === value) return;
    restart.current(value, source.view.state.selection.main.head);
  }, [value]);

  useEffect(() => {
    const view = made.current?.view;
    if (!view || (scrolling.current.get(view.state) === typewriter) === centred) return;
    view.dispatch({
      effects: [scrolling.current.reconfigure(centred ? typewriter : []), ...(centred ? [EditorView.scrollIntoView(view.state.selection.main.head, { y: "center" })] : [])],
    });
  }, [centred]);

  const spellingKey = spelling?.join(" ") ?? null;
  useEffect(() => {
    const view = made.current?.view;
    if (!view) return;
    view.dispatch({ effects: checking.current.reconfigure(spelling ? spellingIn(spelling) : []) });
    // By the languages: the host may make a new list on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spellingKey]);

  const ariaKey = JSON.stringify(attributes);
  useEffect(() => {
    made.current?.view.dispatch({ effects: aria.current.reconfigure(EditorView.contentAttributes.of(attributes as Record<string, string>)) });
    // By its content: the completions make a new object on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ariaKey]);

  return <div ref={host} className={className} />;
}
