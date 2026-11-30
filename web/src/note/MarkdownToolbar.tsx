// SPDX-License-Identifier: AGPL-3.0-or-later
import { LayoutTemplate, Sigma, SquareTerminal, Table } from "lucide-react";
import type { RefObject, SyntheticEvent } from "react";
import { useVisualViewport } from "../hooks/useVisualViewport";
import { isMac } from "../palette/usePaletteShortcut";
import type { BlockKind } from "./blocks/BlockOverlay";
import { setHeading, toggleBlock, toggleInline, toggleLink } from "./format";
import { apply, type Edit } from "./textEdit";

type Tool = { label: string; name: string; edit(value: string, start: number, end: number): Edit };

// The same toggles as the editor toolbar's (format.ts): on a format that is there, a tap takes it off.
const tools: Tool[] = [
  { label: "[[ ]]", name: "Wiki link", edit: toggleLink },
  { label: "##", name: "Heading", edit: (v, s, e) => setHeading(v, s, e, 2) },
  { label: "- [ ]", name: "Task", edit: (v, s, e) => toggleBlock(v, s, e, "task") },
  { label: "•", name: "List item", edit: (v, s, e) => toggleBlock(v, s, e, "bullet") },
  { label: "B", name: "Bold", edit: (v, s, e) => toggleInline(v, s, e, "bold") },
  { label: "`", name: "Inline code", edit: (v, s, e) => toggleInline(v, s, e, "code") },
  { label: ">", name: "Quote", edit: (v, s, e) => toggleBlock(v, s, e, "quote") },
];

/** Keeps the focus (and the on-screen keyboard) in the textarea when a button is pressed. */
const keepFocus = (e: SyntheticEvent) => e.preventDefault();

const blockButtons = [
  { kind: "table", noun: "table", Icon: Table },
  { kind: "formula", noun: "formula", Icon: Sigma },
] as const;

/**
 * Write mode's bottom bar (MOBILE_EDITOR §4): insert or wrap at the caret, a table's and a formula's editor (block
 * editors spec §3.4: "Edit …" and highlighted where the caret is in one, `here`, else "Insert …"), Insert template
 * (workspace spec §4), and Done. It sits above the keyboard; the row scrolls where its buttons don't fit. On a
 * desktop the editor toolbar above the text has the formats, the table and the formula (`tools` false), and this bar keeps the rest.
 */
export default function MarkdownToolbar({
  textarea,
  onChange,
  tools: withTools = true,
  onDone,
  onTemplates,
  templatesOpen,
  here,
  onBlock,
}: {
  textarea: RefObject<HTMLTextAreaElement | null>;
  onChange(value: string): void;
  tools?: boolean;
  onDone(): void;
  onTemplates(): void;
  /** Whether the templates' list is open, for the button's aria-expanded. */
  templatesOpen: boolean;
  /** Which kinds of block the caret is in. */
  here: Record<BlockKind, boolean>;
  onBlock(kind: BlockKind): void;
}) {
  const keyboard = useVisualViewport();
  const run = (tool: Tool) => {
    const area = textarea.current;
    if (!area) return;
    apply(area, tool.edit(area.value, area.selectionStart, area.selectionEnd), onChange);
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
            aria-label={tool.name}
            onPointerDown={keepFocus}
            onMouseDown={keepFocus}
            onClick={() => run(tool)}
            className="h-11 min-w-11 flex-none rounded-[10px] bg-surface-2 px-2.5 font-mono text-sm text-text focus-visible:outline-2 focus-visible:outline-accent"
          >
            {tool.label}
          </button>
        ))}
        {withTools &&
          blockButtons.map(({ kind, noun, Icon }) => {
          const label = `${here[kind] ? "Edit" : "Insert"} ${noun}`;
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
            aria-label="Edit Python block"
            aria-pressed
            aria-keyshortcuts="Alt+Enter"
            title={`Edit Python block (${isMac() ? "⌥" : "Alt"}+Enter)`}
            onPointerDown={keepFocus}
            onMouseDown={keepFocus}
            onClick={() => onBlock("python")}
            className="flex h-11 min-w-11 flex-none items-center justify-center rounded-[10px] bg-accent/15 px-2.5 text-text focus-visible:outline-2 focus-visible:outline-accent"
          >
            <SquareTerminal size={18} strokeWidth={1.8} aria-hidden />
          </button>
        )}
        <button
          type="button"
          aria-label="Insert template"
          aria-haspopup="listbox"
          aria-expanded={templatesOpen}
          onPointerDown={keepFocus}
          onMouseDown={keepFocus}
          onClick={onTemplates}
          className="flex h-11 min-w-11 flex-none items-center justify-center rounded-[10px] bg-surface-2 px-2.5 text-text focus-visible:outline-2 focus-visible:outline-accent"
        >
          <LayoutTemplate size={18} strokeWidth={1.8} aria-hidden />
        </button>
      </div>
      <button
        type="button"
        onPointerDown={keepFocus}
        onMouseDown={keepFocus}
        onClick={onDone}
        className="h-11 flex-none rounded-[10px] bg-accent px-4 text-sm font-semibold text-on-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        Done
      </button>
    </div>
  );
}
