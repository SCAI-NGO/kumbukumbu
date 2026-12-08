// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  Check,
  ChevronDown,
  ChevronUp,
  Globe,
  LayoutTemplate,
  Link,
  ListPlus,
  MessageSquareText,
  Mic,
  Paperclip,
  Plus,
  Redo2,
  RemoveFormatting,
  Sigma,
  Smile,
  SquareCode,
  SquareTerminal,
  Table,
  Type,
  Undo2,
  ListTree,
  Heading1,
  Heading2,
  Heading3,
  type LucideIcon,
} from "lucide-react";
import { useState, type ReactNode, type RefObject, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { Menu } from "../components/Menu";
import EmojiPicker, { type Anchor } from "../emoji/EmojiPicker";
import { useVisualViewport } from "../hooks/useVisualViewport";
import { isMac } from "../palette/usePaletteShortcut";
import type { BlockKind } from "./blocks/BlockOverlay";
import { calloutIcon, calloutName } from "./calloutIcons";
import { calloutTypes } from "./callouts";
import { caretOf } from "./caretOf";
import { blocks, inlines, useCaretFormat } from "./EditorToolbar";
import { addFrontmatter, clearFormatting, setHeading, toggleBlock, toggleCallout, toggleCodeBlock, toggleInline, toggleLink } from "./format";
import type { SourceArea } from "./sourceArea";
import { SpellingMenu, type Spelling } from "./spelling/SpellingTools";

/** Keeps the focus (and the on-screen keyboard) in the text when a button is pressed. */
const keepFocus = (e: SyntheticEvent) => e.preventDefault();

const target = "flex h-11 min-w-11 flex-none items-center justify-center rounded-[10px] px-2.5 text-text focus-visible:outline-2 focus-visible:outline-accent";
// The bar's own buttons are 40 px wide, so that eight of them fit a 360 px phone; 44 px high.
const narrow = "flex h-11 w-10 flex-none items-center justify-center rounded-[10px] text-text focus-visible:outline-2 focus-visible:outline-accent";

/** A button of the bar or of a group's row: 44 px, named, keeping the focus in the text. */
function Tool({ name, icon: Icon, active, pressed, title, onClick, bar = false }: {
  name: string;
  icon: LucideIcon;
  /** On at the caret: highlighted and told as pressed. */
  active?: boolean;
  pressed?: boolean;
  title?: string;
  onClick(): void;
  /** On the bar itself: 40 px wide. */
  bar?: boolean;
}) {
  const on = active ?? pressed;
  return (
    <button
      type="button"
      aria-label={name}
      title={title ?? name}
      aria-pressed={on}
      onPointerDown={keepFocus}
      onMouseDown={keepFocus}
      onClick={onClick}
      className={`${bar ? narrow : target} ${on ? "bg-accent/15 text-accent-text" : "bg-surface-2"}`}
    >
      <Icon size={18} strokeWidth={1.8} aria-hidden />
    </button>
  );
}

type Group = "format" | "blocks" | "insert";

const groupIcons: Record<Group, LucideIcon> = { format: Type, blocks: ListTree, insert: Plus };
const groupNames = { format: "note.markdownToolbar.format", blocks: "note.format.groups.blocks", insert: "note.format.groups.insert" } as const satisfies Record<Group, string>;
const headingIcons = [Heading1, Heading2, Heading3];

/** Table and Formula (block editors spec §3.4): "Edit …" and highlighted where the caret is in one, else "Insert …". */
const blockButtons = [
  { kind: "table", Icon: Table },
  { kind: "formula", Icon: Sigma },
] as const;

/**
 * Write mode's bottom bar. On a phone (grouped phone toolbar spec): Undo, Redo, the groups Format, Blocks and Insert,
 * each opening its row above the bar until it is tapped again, Dictate, Spell check and Done (✓), in one row that
 * fits 360 px; the rows take the editor toolbar's tools and toggles. On a desktop (`tools` false) the editor toolbar
 * above the text has those, and this bar keeps Insert template and Done. It sits above the keyboard.
 */
export default function MarkdownToolbar({
  textarea,
  tools: withTools = true,
  onDone,
  onTemplates,
  templatesOpen,
  here,
  onBlock,
  onAttach = null,
  onTableFromWeb = null,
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
  /** Picks files to upload beside the note; null where nothing may be uploaded. */
  onAttach?: (() => void) | null;
  /** A new table from a named source; null where the server doesn't fetch. */
  onTableFromWeb?: (() => void) | null;
  /** Dictation, with the tools: on a desktop the editor toolbar has it; null where voice isn't offered. */
  dictation?: { on: boolean; toggle(): void } | null;
  /** Spell checking's switch and the note's languages (ADR 0119), on the phone's bar; the editor toolbar has them on a desktop. */
  spelling?: Spelling;
}) {
  const { t } = useTranslation();
  const keyboard = useVisualViewport();
  const { state, change, refresh } = useCaretFormat(textarea);
  // Closed with every Write mode: a row takes room from the text above the keyboard.
  const [open, setOpen] = useState<Group | null>(null);
  const [emojiAt, setEmojiAt] = useState<Anchor | null>(null);
  const history = (command: "undo" | "redo") => {
    textarea.current?.[command]();
    refresh();
  };
  const level = state?.heading ?? 0;
  const bare = state?.frontmatter === false;
  // A format on at the caret shows on its group's button while the row is closed.
  const on: Record<Group, boolean> = {
    format: !!state && (level > 0 || state.inline.size > 0 || state.link),
    blocks: !!state && (!!state.block || state.quote || !!state.callout),
    insert: !!state?.codeBlock || here.table || here.formula || here.python,
  };
  const editText = `${isMac() ? "⌥" : "Alt"}+Enter`;

  const rows: Record<Group, ReactNode> = {
    format: (
      <>
        {headingIcons.map((icon, i) => (
          <Tool
            key={i}
            name={t("note.format.heading", { level: i + 1 })}
            icon={icon}
            active={level === i + 1}
            onClick={() => change((v, s, e) => setHeading(v, s, e, level === i + 1 ? 0 : i + 1))}
          />
        ))}
        {inlines.map((i) => (
          <Tool key={i.kind} name={t(`note.format.inline.${i.kind}`)} icon={i.icon} active={!!state?.inline.has(i.kind)} onClick={() => change((v, s, e) => toggleInline(v, s, e, i.kind))} />
        ))}
        <Tool name={t("note.format.link")} icon={Link} active={!!state?.link} onClick={() => change(toggleLink)} />
      </>
    ),
    blocks: (
      <>
        {blocks.map((b) => (
          <Tool
            key={b.kind}
            name={t(`note.format.block.${b.kind}`)}
            icon={b.icon}
            active={b.kind === "quote" ? !!state?.quote : state?.block === b.kind}
            onClick={() => change((v, s, e) => toggleBlock(v, s, e, b.kind))}
          />
        ))}
        <Menu
          label={state?.callout ? t("note.format.calloutType", { name: calloutName(state.callout) }) : t("note.format.callout")}
          items={calloutTypes.map(({ type }) => ({
            label: calloutName(type),
            icon: calloutIcon(type),
            checked: state?.callout === type,
            onSelect: () => change((v, s, e) => toggleCallout(v, s, e, type)),
          }))}
          placement="above"
          className={`${target} gap-0.5 ${state?.callout ? "bg-accent/15 text-accent-text" : "bg-surface-2"}`}
        >
          <MessageSquareText size={18} strokeWidth={1.8} aria-hidden />
          <ChevronDown size={12} aria-hidden />
        </Menu>
      </>
    ),
    insert: (
      <>
        {onAttach && <Tool name={t("note.format.attachment")} icon={Paperclip} onClick={onAttach} />}
        <Tool name={t("note.format.codeBlock")} icon={SquareCode} active={!!state?.codeBlock} onClick={() => change(toggleCodeBlock)} />
        {bare && <Tool name={t("note.format.addProperties")} icon={ListPlus} onClick={() => change(addFrontmatter)} />}
        {onTableFromWeb && <Tool name={t("note.format.tableFromWeb")} icon={Globe} onClick={onTableFromWeb} />}
        <Tool
          name={t("note.format.emoji")}
          icon={Smile}
          onClick={() => {
            const a = textarea.current;
            if (a) setEmojiAt(caretOf(a));
          }}
        />
        {blockButtons.map(({ kind, Icon }) => {
          const name = t(here[kind] ? `note.format.edit.${kind}` : `note.format.insert.${kind}`);
          return <Tool key={kind} name={name} icon={Icon} pressed={here[kind]} title={here[kind] ? `${name} (${editText})` : name} onClick={() => onBlock(kind)} />;
        })}
        {/* A Python block has no Insert: Code block writes one. */}
        {here.python && <Tool name={t("note.format.edit.python")} icon={SquareTerminal} pressed title={`${t("note.format.edit.python")} (${editText})`} onClick={() => onBlock("python")} />}
        <button
          type="button"
          aria-label={t("note.templates.insert")}
          title={t("note.templates.insert")}
          aria-haspopup="listbox"
          aria-expanded={templatesOpen}
          onPointerDown={keepFocus}
          onMouseDown={keepFocus}
          onClick={onTemplates}
          className={`${target} bg-surface-2`}
        >
          <LayoutTemplate size={18} strokeWidth={1.8} aria-hidden />
        </button>
        <Tool name={t("note.format.clearFormatting")} icon={RemoveFormatting} onClick={() => change(clearFormatting)} />
      </>
    ),
  };

  const done = (
    <button
      type="button"
      aria-label={withTools ? t("common.done") : undefined}
      title={withTools ? t("common.done") : undefined}
      onPointerDown={keepFocus}
      onMouseDown={keepFocus}
      onClick={onDone}
      className={`ml-auto h-11 flex-none rounded-[10px] bg-accent text-sm font-semibold text-on-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${withTools ? "flex w-11 items-center justify-center" : "px-4"}`}
    >
      {withTools ? <Check size={20} strokeWidth={2.4} aria-hidden /> : t("common.done")}
    </button>
  );

  return (
    <div style={keyboard > 0 ? { paddingBottom: keyboard + 8 } : undefined} className={`flex flex-none flex-col border-t border-line bg-surface pt-2 ${withTools ? "px-1" : "px-2"} pb-[max(18px,env(safe-area-inset-bottom))]`}>
      {withTools && open && (
        <div role="toolbar" aria-label={t(groupNames[open])} className="mb-2 flex gap-1 overflow-x-auto px-1">
          {rows[open]}
        </div>
      )}
      <div role="toolbar" aria-label="Markdown" className="flex items-center gap-1">
        {withTools ? (
          <>
            <Tool bar name={t("common.undo")} icon={Undo2} onClick={() => history("undo")} />
            <Tool bar name={t("note.format.redo")} icon={Redo2} onClick={() => history("redo")} />
            {(["format", "blocks", "insert"] as const).map((g) => {
              const Icon = groupIcons[g];
              return (
                <button
                  key={g}
                  type="button"
                  aria-label={t(groupNames[g])}
                  title={t(groupNames[g])}
                  aria-haspopup="true"
                  aria-expanded={open === g}
                  onPointerDown={keepFocus}
                  onMouseDown={keepFocus}
                  onClick={() => setOpen(open === g ? null : g)}
                  className={`relative ${narrow} ${open === g ? "bg-accent/15 text-accent-text" : "bg-surface-2"}`}
                >
                  <Icon size={18} strokeWidth={1.8} aria-hidden />
                  <ChevronUp size={10} strokeWidth={2.2} aria-hidden className={`absolute top-0.5 left-1/2 -translate-x-1/2 ${open === g ? "rotate-180" : ""}`} />
                  {on[g] && open !== g && <span aria-hidden data-testid={`on-${g}`} className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-accent" />}
                </button>
              );
            })}
            {dictation && (
              <button
                type="button"
                aria-label={t("voice.dictation.start")}
                aria-pressed={dictation.on}
                onPointerDown={keepFocus}
                onMouseDown={keepFocus}
                onClick={dictation.toggle}
                className={`${narrow} ${dictation.on ? "animate-pulse bg-accent/15 text-accent-text motion-reduce:animate-none" : "bg-surface-2"}`}
              >
                <Mic size={18} strokeWidth={1.8} aria-hidden />
              </button>
            )}
            {spelling && <SpellingMenu spelling={spelling} />}
          </>
        ) : (
          <>
            <button
              type="button"
              aria-label={t("note.templates.insert")}
              aria-haspopup="listbox"
              aria-expanded={templatesOpen}
              onPointerDown={keepFocus}
              onMouseDown={keepFocus}
              onClick={onTemplates}
              className={`${target} bg-surface-2`}
            >
              <LayoutTemplate size={18} strokeWidth={1.8} aria-hidden />
            </button>
          </>
        )}
        {done}
      </div>
      {emojiAt && (
        <EmojiPicker
          title={t("emoji.insert")}
          anchor={emojiAt}
          onPick={(emoji) => change((_, s, e) => ({ start: s, end: e, text: emoji, selStart: s + emoji.length, selEnd: s + emoji.length }))}
          onClose={() => setEmojiAt(null)}
        />
      )}
    </div>
  );
}
