// SPDX-License-Identifier: AGPL-3.0-or-later
import { LayoutTemplate } from "lucide-react";
import type { RefObject, SyntheticEvent } from "react";
import { useVisualViewport } from "../hooks/useVisualViewport";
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

/**
 * Write mode's bottom bar (MOBILE_EDITOR §4): formats at the caret, Insert template (workspace spec §4), and Done. It
 * sits above the keyboard; the row scrolls where its buttons don't fit. On a desktop the editor toolbar above the text
 * has the formats (`tools` false), and this bar keeps Insert template and Done.
 */
export default function MarkdownToolbar({
  textarea,
  onChange,
  tools: withTools = true,
  onDone,
  onTemplates,
  templatesOpen,
}: {
  textarea: RefObject<HTMLTextAreaElement | null>;
  onChange(value: string): void;
  tools?: boolean;
  onDone(): void;
  onTemplates(): void;
  /** Whether the templates' list is open, for the button's aria-expanded. */
  templatesOpen: boolean;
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
