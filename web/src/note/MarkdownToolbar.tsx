// SPDX-License-Identifier: AGPL-3.0-or-later
import { LayoutTemplate, Mic, Sigma, SquareTerminal, Table } from "lucide-react";
import type { RefObject, SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { useVisualViewport } from "../hooks/useVisualViewport";
import { isMac } from "../palette/usePaletteShortcut";
import type { BlockKind } from "./blocks/BlockOverlay";
import { setHeading, toggleBlock, toggleInline, toggleLink } from "./format";
import type { Edit } from "./textEdit";
import type { SourceArea } from "./sourceArea";
import SpellingTools, { type Spelling } from "./spelling/SpellingTools";

/** `name` is the key of the button's name. */
type Tool = { label: string; name: string; edit(value: string, start: number, end: number): Edit };

// The same toggles as the editor toolbar's (format.ts): on a format that is there, a tap takes it off.
const tools = [
  { label: "[[ ]]", name: "note.markdownToolbar.wikiLink", edit: toggleLink },
  { label: "##", name: "note.markdownToolbar.heading", edit: (v, s, e) => setHeading(v, s, e, 2) },
  { label: "- [ ]", name: "note.markdownToolbar.task", edit: (v, s, e) => toggleBlock(v, s, e, "task") },
  { label: "•", name: "note.markdownToolbar.listItem", edit: (v, s, e) => toggleBlock(v, s, e, "bullet") },
  { label: "B", name: "note.format.inline.bold", edit: (v, s, e) => toggleInline(v, s, e, "bold") },
  { label: "`", name: "note.format.inline.code", edit: (v, s, e) => toggleInline(v, s, e, "code") },
  { label: ">", name: "note.format.block.quote", edit: (v, s, e) => toggleBlock(v, s, e, "quote") },
] as const satisfies readonly Tool[];

/** Keeps the focus (and the on-screen keyboard) in the textarea when a button is pressed. */
const keepFocus = (e: SyntheticEvent) => e.preventDefault();

const blockButtons = [
  { kind: "table", Icon: Table },
  { kind: "formula", Icon: Sigma },
] as const;

/**
 * Write mode's bottom bar (MOBILE_EDITOR §4): insert or wrap at the caret, a table's and a formula's editor (block
 * editors spec §3.4: "Edit …" and highlighted where the caret is in one, `here`, else "Insert …"), Insert template
 * (workspace spec §4), and Done. It sits above the keyboard; the row scrolls where its buttons don't fit. On a
 * desktop the editor toolbar above the text has the formats, the table and the formula (`tools` false), and this bar keeps the rest.
 */
export default function MarkdownToolbar({
  textarea,
  tools: withTools = true,
  onDone,
  onTemplates,
  templatesOpen,
  here,
  onBlock,
  dictation = null,
  spelling,
}: {
  textarea: RefObject<SourceArea | null>;
  tools?: boolean;
  onDone(): void;
  onTemplates(): void;
  /** Whether the templates' list is open, for the button's aria-expanded. */
  templatesOpen: boolean;
  /** Which kinds of block the caret is in. */
  here: Record<BlockKind, boolean>;
  onBlock(kind: BlockKind): void;
  /** Dictation, with the tools: on a desktop the editor toolbar has it; null where voice isn't offered. */
  dictation?: { on: boolean; toggle(): void } | null;
  /** Spell checking's switch and the note's languages (ADR 0119), on the phone's bar; the editor toolbar has them on a desktop. */
  spelling?: Spelling;
}) {
  const { t } = useTranslation();
  const keyboard = useVisualViewport();
  const run = (tool: Tool) => {
    const area = textarea.current;
    if (!area) return;
    area.edit(tool.edit(area.value, area.selectionStart, area.selectionEnd));
  };

  return (
    <div
      role="toolbar"
      aria-label="Markdown"
      style={keyboard > 0 ? { paddingBottom: keyboard + 8 } : undefined}
      className="flex flex-none items-center gap-1.5 border-t border-line bg-surface px-2 pt-2 pb-[max(18px,env(safe-area-inset-bottom))]"
    >
      <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
        {withTools &&
          tools.map((tool) => (
          <button
            key={tool.name}
            type="button"
            aria-label={t(tool.name)}
            onPointerDown={keepFocus}
            onMouseDown={keepFocus}
            onClick={() => run(tool)}
            className="h-11 min-w-11 flex-none rounded-[10px] bg-surface-2 px-2.5 font-mono text-sm text-text focus-visible:outline-2 focus-visible:outline-accent"
          >
            {tool.label}
          </button>
        ))}
        {withTools &&
          blockButtons.map(({ kind, Icon }) => {
          const label = t(here[kind] ? `note.format.edit.${kind}` : `note.format.insert.${kind}`);
          return (
            <button
              key={kind}
              type="button"
              aria-label={label}
              aria-pressed={here[kind]}
              aria-keyshortcuts={here[kind] ? "Alt+Enter" : undefined}
              title={here[kind] ? `${label} (${isMac() ? "⌥" : "Alt"}+Enter)` : label}
              onPointerDown={keepFocus}
              onMouseDown={keepFocus}
              onClick={() => onBlock(kind)}
              className={`flex h-11 min-w-11 flex-none items-center justify-center rounded-[10px] px-2.5 text-text focus-visible:outline-2 focus-visible:outline-accent ${here[kind] ? "bg-accent/15" : "bg-surface-2"}`}
            >
              <Icon size={18} strokeWidth={1.8} aria-hidden />
            </button>
          );
        })}
        {/* A Python block has no Insert: Code block writes one. */}
        {withTools && here.python && (
          <button
            type="button"
            aria-label={t("note.format.edit.python")}
            aria-pressed
            aria-keyshortcuts="Alt+Enter"
            title={`${t("note.format.edit.python")} (${isMac() ? "⌥" : "Alt"}+Enter)`}
            onPointerDown={keepFocus}
            onMouseDown={keepFocus}
            onClick={() => onBlock("python")}
            className="flex h-11 min-w-11 flex-none items-center justify-center rounded-[10px] bg-accent/15 px-2.5 text-text focus-visible:outline-2 focus-visible:outline-accent"
          >
            <SquareTerminal size={18} strokeWidth={1.8} aria-hidden />
          </button>
        )}
        {withTools && dictation && (
          <button
            type="button"
            aria-label={t("voice.dictation.start")}
            aria-pressed={dictation.on}
            onPointerDown={keepFocus}
            onMouseDown={keepFocus}
            onClick={dictation.toggle}
            className={`flex h-11 min-w-11 flex-none items-center justify-center rounded-[10px] px-2.5 focus-visible:outline-2 focus-visible:outline-accent ${dictation.on ? "animate-pulse bg-accent/15 text-accent-text motion-reduce:animate-none" : "bg-surface-2 text-text"}`}
          >
            <Mic size={18} strokeWidth={1.8} aria-hidden />
          </button>
        )}
        <button
          type="button"
          aria-label={t("note.templates.insert")}
          aria-haspopup="listbox"
          aria-expanded={templatesOpen}
          onPointerDown={keepFocus}
          onMouseDown={keepFocus}
          onClick={onTemplates}
          className="flex h-11 min-w-11 flex-none items-center justify-center rounded-[10px] bg-surface-2 px-2.5 text-text focus-visible:outline-2 focus-visible:outline-accent"
        >
          <LayoutTemplate size={18} strokeWidth={1.8} aria-hidden />
        </button>
        {withTools && spelling && <SpellingTools spelling={spelling} phone />}
      </div>
      <button
        type="button"
        onPointerDown={keepFocus}
        onMouseDown={keepFocus}
        onClick={onDone}
        className="h-11 flex-none rounded-[10px] bg-accent px-4 text-sm font-semibold text-on-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        {t("common.done")}
      </button>
    </div>
  );
}
