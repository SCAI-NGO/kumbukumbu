// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BookOpen,
  Bold,
  ChevronDown,
  Code,
  Ellipsis,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  Highlighter,
  Italic,
  Link,
  List,
  ListOrdered,
  ListTodo,
  Maximize2,
  MessageSquareText,
  Mic,
  Minimize2,
  ListPlus,
  Globe,
  Paperclip,
  Pilcrow,
  Quote,
  Redo2,
  RemoveFormatting,
  Sigma,
  Smile,
  SquareCode,
  SquareTerminal,
  Strikethrough,
  Table,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Menu, type MenuItem, type MenuSection } from "../components/Menu";
import EmojiPicker, { type Anchor } from "../emoji/EmojiPicker";
import { i18n } from "../i18n/i18n";
import { isMac } from "../palette/usePaletteShortcut";
import { isKey } from "../shortcuts/keys";
import SpellingTools, { type Spelling } from "./spelling/SpellingTools";
import type { BlockKind } from "./blocks/BlockOverlay";
import { calloutIcon, calloutName } from "./calloutIcons";
import { caretOf } from "./caretOf";
import { calloutTypes } from "./callouts";
import { addFrontmatter, clearFormatting, formatState, setHeading, toggleBlock, toggleCallout, toggleCodeBlock, toggleInline, toggleLink, type Block, type Inline } from "./format";
import type { Edit } from "./textEdit";
import { fold, shownIn, type Group } from "./toolbarGroups";
import type { SourceArea } from "./sourceArea";

/**
 * A shortcut: Ctrl (⌘ on a Mac), with Shift or Alt (⌥) or neither, and the key: a letter by the letter typed, any other
 * key by its place (`code`) or its character (`isKey`), so that it holds on every layout. Only keys that every common
 * Western layout types without AltGr: letters, digits, Space, Enter, and `.`.
 */
type Keys = { shift?: boolean; alt?: boolean; code: string; key: string };

const keysText = (k: Keys) =>
  isMac() ? `⌘${k.alt ? "⌥" : ""}${k.shift ? "⇧" : ""}${k.key}` : `Ctrl+${k.alt ? "Alt+" : ""}${k.shift ? "Shift+" : ""}${k.key}`;
const keysAria = (k: Keys) => `${isMac() ? "Meta" : "Control"}+${k.alt ? "Alt+" : ""}${k.shift ? "Shift+" : ""}${k.key}`;
const pressed = (e: KeyboardEvent | ReactKeyboardEvent, k: Keys) =>
  (isMac() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && e.altKey === !!k.alt && e.shiftKey === !!k.shift && isKey(e, k.key, k.code);

export type Change = (value: string, start: number, end: number) => Edit;

// Each named by its kind, `note.format.inline.<kind>`.
export const inlines: { kind: Inline; icon: LucideIcon; keys: Keys }[] = [
  { kind: "bold", icon: Bold, keys: { code: "KeyB", key: "B" } },
  { kind: "italic", icon: Italic, keys: { code: "KeyI", key: "I" } },
  { kind: "strike", icon: Strikethrough, keys: { shift: true, code: "KeyX", key: "X" } },
  { kind: "highlight", icon: Highlighter, keys: { shift: true, code: "KeyH", key: "H" } },
  // Ctrl+E is Read and Write (as in Obsidian): inline code takes Ctrl+Shift+C.
  { kind: "code", icon: Code, keys: { shift: true, code: "KeyC", key: "C" } },
];
const linkKeys: Keys = { code: "KeyK", key: "K" };

// Each named by its kind, `note.format.block.<kind>`.
export const blocks: { kind: Block | "quote"; icon: LucideIcon; keys: Keys }[] = [
  { kind: "bullet", icon: List, keys: { shift: true, code: "Digit8", key: "8" } },
  { kind: "numbered", icon: ListOrdered, keys: { shift: true, code: "Digit7", key: "7" } },
  { kind: "task", icon: ListTodo, keys: { shift: true, code: "Digit9", key: "9" } },
  { kind: "quote", icon: Quote, keys: { shift: true, code: "Period", key: "." } },
];
const calloutKeys: Keys = { shift: true, code: "KeyL", key: "L" };

export const headingIcons = [Pilcrow, Heading1, Heading2, Heading3, Heading4, Heading5, Heading6];
// Called while the toolbar renders.
export const headingName = (level: number) => (level === 0 ? i18n.t("note.format.paragraph") : i18n.t("note.format.heading", { level }));
const headingKeys = (level: number): Keys => ({ code: `Digit${level}`, key: String(level) });


const attachKeys: Keys = { shift: true, code: "KeyA", key: "A" };
const codeBlockKeys: Keys = { alt: true, code: "KeyC", key: "C" };
// M for metadata: Obsidian's Ctrl+; needs Shift on German and other layouts.
const propertiesKeys: Keys = { shift: true, code: "KeyM", key: "M" };
// Close to the systems' own emoji keys (Win+.), by its place or its character (vault icons design §2.6).
const emojiKeys: Keys = { code: "Period", key: "." };
const clearKeys: Keys = { shift: true, code: "Space", key: "Space" };
const focusKeys: Keys = { shift: true, code: "Enter", key: "Enter" };
const readKeys: Keys = { code: "KeyE", key: "E" };
// Beside the emoji key, as the spec's Ctrl+Shift+. is Quote's (voice spec, decision 7).
const dictateKeys: Keys = { shift: true, code: "KeyD", key: "D" };
const undoKeys: Keys = { code: "KeyZ", key: "Z" };
const redoKeys: Keys = { shift: true, code: "KeyZ", key: "Z" };

const tip = (name: string, keys: Keys) => `${name} (${keysText(keys)})`;

/** Keeps the focus, and the caret, in the textarea while a button is pressed. */
const keepFocus = (e: { preventDefault(): void }) => e.preventDefault();

const buttonClass =
  "flex size-8 flex-none items-center justify-center rounded-[6px] text-muted hover:bg-surface-2 hover:text-text aria-pressed:bg-surface-2 aria-pressed:text-accent-text focus-visible:outline-2 focus-visible:outline-accent";

function ToolButton({ name, keys, icon: Icon, active, onClick, className = "" }: { name: string; keys?: Keys; icon: LucideIcon; active?: boolean; onClick(): void; className?: string }) {
  return (
    <button
      type="button"
      aria-label={name}
      title={keys ? tip(name, keys) : name}
      aria-keyshortcuts={keys ? keysAria(keys) : undefined}
      aria-pressed={active === undefined ? undefined : active}
      onPointerDown={keepFocus}
      onMouseDown={keepFocus}
      onClick={onClick}
      className={`${buttonClass} ${className}`}
    >
      <Icon size={17} strokeWidth={1.9} aria-hidden />
    </button>
  );
}

/** Alt+Enter (⌥+Enter), which opens the table's, formula's or Python block's editor at the caret: the editor's own key, not a Ctrl one. */
const editBlockText = () => `${isMac() ? "⌥" : "Alt"}+Enter`;

/** Table and Formula (block editors spec §3.4): "Edit …" and highlighted where the caret is in one, else "Insert …". */
const blockButtons = [
  { kind: "table", icon: Table },
  { kind: "formula", icon: Sigma },
] as const;

function BlockButton({ name, here, icon: Icon, onClick }: { name: string; here: boolean; icon: LucideIcon; onClick(): void }) {
  return (
    <button
      type="button"
      aria-label={name}
      title={here ? `${name} (${editBlockText()})` : name}
      aria-keyshortcuts={here ? "Alt+Enter" : undefined}
      aria-pressed={here}
      onPointerDown={keepFocus}
      onMouseDown={keepFocus}
      onClick={onClick}
      className={`${buttonClass} ${here ? "bg-accent/15" : ""}`}
    >
      <Icon size={17} strokeWidth={1.9} aria-hidden />
    </button>
  );
}

/**
 * The formats at the caret, read again on every caret move, selection or change; and `change`, which applies a format
 * as one step of the undo. Shared by the editor toolbar and the phone's bar.
 */
export function useCaretFormat(textarea: RefObject<SourceArea | null>) {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const area = textarea.current;
    if (!area) return;
    const events = ["select", "keyup", "mouseup", "input", "focus"] as const;
    events.forEach((e) => area.addEventListener(e, refresh));
    document.addEventListener("selectionchange", refresh);
    return () => {
      events.forEach((e) => area.removeEventListener(e, refresh));
      document.removeEventListener("selectionchange", refresh);
    };
  }, [textarea]);
  const area = textarea.current;
  const state = area ? formatState(area.value, area.selectionStart, area.selectionEnd) : null;
  const change = (f: Change) => {
    const a = textarea.current;
    if (!a) return;
    a.edit(f(a.value, a.selectionStart, a.selectionEnd));
    refresh();
  };
  return { state, change, refresh };
}

/** The shortcut, at the end of a menu item. */
const Kbd = ({ keys }: { keys: Keys }) => <kbd className="font-sans text-xs text-muted">{keysText(keys)}</kbd>;

/**
 * The editor toolbar above the note in Write mode (toolbars spec §3): History, Heading ▾, Inline, Blocks with Callout ▾,
 * Insert, Cleanup, and Focus mode at the end. Every button writes plain Markdown and is a toggle; each shows whether its
 * format is on at the caret, and has a shortcut, in its tooltip, that works while the caret is in the note. Where the row
 * is too narrow, Cleanup, Insert's Attachment, Code block, Add properties and Emoji, Blocks, Table and Formula, and Inline fold
 * into ⋯ in that order; History and Heading stay.
 */
export default function EditorToolbar({
  textarea,
  onAttach,
  focus,
  onRead,
  onKeys,
  here,
  onBlock,
  onTableFromWeb = null,
  dictation = null,
  spelling,
}: {
  textarea: RefObject<SourceArea | null>;
  /** Picks files to upload beside the note and puts their embeds at the caret; null where nothing may be uploaded. */
  onAttach: (() => void) | null;
  focus: { on: boolean; toggle(): void };
  /** Ends Write mode, as Done does; its shortcut (Ctrl+E) is the editor's, which toggles. */
  onRead(): void;
  /** Hands the editor the toolbar's shortcuts, for the textarea's keydown. */
  onKeys(handler: (e: KeyboardEvent) => void): void;
  /** Whether the caret is in a table, a formula or a Python block, and opening its editor (or a new table's or formula's). */
  here: Record<BlockKind, boolean>;
  onBlock(kind: BlockKind): void;
  /** A new table from a named source (update tables from source spec §5.3); null where the server doesn't fetch. */
  onTableFromWeb?: (() => void) | null;
  /** Dictation, whether it runs and starting or stopping it; null where voice isn't offered (voice spec, decision 7). */
  dictation?: { on: boolean; toggle(): void } | null;
  /** Spell checking's switch and the note's languages (ADR 0119). */
  spelling?: Spelling;
}) {
  const { t } = useTranslation();
  const { state, change, refresh } = useCaretFormat(textarea);

  const row = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const box = row.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  const callout = useRef<HTMLDivElement>(null);
  // The emoji picker, open at the caret.
  const [emojiAt, setEmojiAt] = useState<Anchor | null>(null);
  const openEmoji = () => {
    const a = textarea.current;
    if (a) setEmojiAt(caretOf(a));
  };
  const insertEmoji = (emoji: string) => change((_, s, e) => ({ start: s, end: e, text: emoji, selStart: s + emoji.length, selEnd: s + emoji.length }));

  const history = (command: "undo" | "redo") => {
    const a = textarea.current;
    if (!a) return;
    a[command]();
    refresh();
  };

  const level = state?.heading ?? 0;
  // Properties are added only to a note that has none yet; with them, the button gives way.
  const bare = state?.frontmatter === false;
  const run: { keys: Keys; go(): void }[] = [
    ...[0, 1, 2, 3, 4, 5, 6].map((l) => ({ keys: headingKeys(l), go: () => change((v, s, e) => setHeading(v, s, e, l)) })),
    ...inlines.map((i) => ({ keys: i.keys, go: () => change((v, s, e) => toggleInline(v, s, e, i.kind)) })),
    { keys: linkKeys, go: () => change(toggleLink) },
    ...blocks.map((b) => ({ keys: b.keys, go: () => change((v, s, e) => toggleBlock(v, s, e, b.kind)) })),
    { keys: calloutKeys, go: () => callout.current?.querySelector<HTMLButtonElement>("button")?.click() },
    ...(onAttach ? [{ keys: attachKeys, go: onAttach }] : []),
    { keys: codeBlockKeys, go: () => change(toggleCodeBlock) },
    { keys: propertiesKeys, go: () => { if (bare) change(addFrontmatter); } },
    { keys: emojiKeys, go: openEmoji },
    { keys: clearKeys, go: () => change(clearFormatting) },
    { keys: focusKeys, go: focus.toggle },
    ...(dictation ? [{ keys: dictateKeys, go: dictation.toggle }] : []),
  ];
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    const hit = run.find((r) => pressed(e, r.keys));
    if (!hit) return;
    e.preventDefault();
    hit.go();
  };
  // The editor's keydown asks the toolbar of this render.
  const latest = useRef(onKeyDown);
  latest.current = onKeyDown;
  useEffect(() => {
    onKeys((e) => latest.current(e));
  }, [onKeys]);

  const headingItems: MenuItem[] = [0, 1, 2, 3, 4, 5, 6].map((l) => ({
    label: `${headingName(l)}${l === level ? " ✓" : ""}`,
    icon: headingIcons[l],
    onSelect: () => change((v, s, e) => setHeading(v, s, e, l)),
    after: <Kbd keys={headingKeys(l)} />,
  }));
  const calloutItems: MenuItem[] = calloutTypes.map(({ type }) => ({
    label: `${calloutName(type)}${state?.callout === type ? " ✓" : ""}`,
    icon: calloutIcon(type),
    onSelect: () => change((v, s, e) => toggleCallout(v, s, e, type)),
  }));
  const on = (b: boolean | undefined) => (b ? " ✓" : "");
  const menuItems: Record<Exclude<Group, "history" | "heading">, MenuSection> = {
    inline: {
      heading: t("note.format.groups.inline"),
      items: [
        ...inlines.map((i) => ({ label: t(`note.format.inline.${i.kind}`) + on(state?.inline.has(i.kind)), icon: i.icon, onSelect: () => change((v, s, e) => toggleInline(v, s, e, i.kind)), after: <Kbd keys={i.keys} /> })),
        { label: t("note.format.link") + on(state?.link), icon: Link, onSelect: () => change(toggleLink), after: <Kbd keys={linkKeys} /> },
      ],
    },
    blocks: {
      heading: t("note.format.groups.blocks"),
      items: [
        ...blocks.map((b) => ({
          label: t(`note.format.block.${b.kind}`) + on(b.kind === "quote" ? state?.quote : state?.block === b.kind),
          icon: b.icon,
          onSelect: () => change((v, s, e) => toggleBlock(v, s, e, b.kind)),
          after: <Kbd keys={b.keys} />,
        })),
        ...calloutItems.map((i) => ({ ...i, label: t("note.format.calloutType", { name: i.label }) })),
      ],
    },
    insert: {
      heading: t("note.format.groups.insert"),
      items: [
        ...(onAttach ? [{ label: t("note.format.attachment"), icon: Paperclip, onSelect: onAttach, needsConnection: true, after: <Kbd keys={attachKeys} /> }] : []),
        { label: t("note.format.codeBlock") + on(state?.codeBlock), icon: SquareCode, onSelect: () => change(toggleCodeBlock), after: <Kbd keys={codeBlockKeys} /> },
        ...(bare ? [{ label: t("note.format.addProperties"), icon: ListPlus, onSelect: () => change(addFrontmatter), after: <Kbd keys={propertiesKeys} /> }] : []),
        ...(onTableFromWeb ? [{ label: t("note.format.tableFromWeb"), icon: Globe, onSelect: onTableFromWeb, needsConnection: true }] : []),
        { label: t("note.format.emoji"), icon: Smile, onSelect: openEmoji, after: <Kbd keys={emojiKeys} /> },
      ],
    },
    editors: {
      heading: t("note.format.groups.insert"),
      items: [
        ...blockButtons.map((b) => ({
          label: t(here[b.kind] ? `note.format.edit.${b.kind}` : `note.format.insert.${b.kind}`),
          icon: b.icon,
          onSelect: () => onBlock(b.kind),
          after: here[b.kind] ? <kbd className="font-sans text-xs text-muted">{editBlockText()}</kbd> : undefined,
        })),
        // A Python block has no Insert: Code block writes one.
        ...(here.python ? [{ label: t("note.format.edit.python"), icon: SquareTerminal, onSelect: () => onBlock("python"), after: <kbd className="font-sans text-xs text-muted">{editBlockText()}</kbd> }] : []),
      ],
    },
    cleanup: { heading: t("note.format.groups.cleanup"), items: [{ label: t("note.format.clearFormatting"), icon: RemoveFormatting, onSelect: () => change(clearFormatting), after: <Kbd keys={clearKeys} /> }] },
  };

  const parts: Record<Group, ReactNode> = {
    history: (
      <>
        <ToolButton name={t("common.undo")} keys={undoKeys} icon={Undo2} onClick={() => history("undo")} />
        <ToolButton name={t("note.format.redo")} keys={redoKeys} icon={Redo2} onClick={() => history("redo")} />
      </>
    ),
    heading: (
      <Menu
        label={t("note.format.blockType", { name: headingName(level) })}
        title={t("note.format.blockTypeTip", { from: keysText(headingKeys(0)), to: keysText(headingKeys(6)) })}
        items={headingItems}
        placement="below"
        className={`${buttonClass} w-14 gap-0.5 font-mono text-[0.8125rem] font-semibold`}
      >
        <span aria-hidden>{level === 0 ? "¶" : `H${level}`}</span>
        <ChevronDown size={13} aria-hidden />
      </Menu>
    ),
    inline: (
      <>
        {inlines.map((i) => (
          <ToolButton key={i.kind} name={t(`note.format.inline.${i.kind}`)} keys={i.keys} icon={i.icon} active={!!state?.inline.has(i.kind)} onClick={() => change((v, s, e) => toggleInline(v, s, e, i.kind))} />
        ))}
        <ToolButton name={t("note.format.link")} keys={linkKeys} icon={Link} active={!!state?.link} onClick={() => change(toggleLink)} />
      </>
    ),
    blocks: (
      <>
        {blocks.map((b) => (
          <ToolButton
            key={b.kind}
            name={t(`note.format.block.${b.kind}`)}
            keys={b.keys}
            icon={b.icon}
            active={b.kind === "quote" ? !!state?.quote : state?.block === b.kind}
            onClick={() => change((v, s, e) => toggleBlock(v, s, e, b.kind))}
          />
        ))}
        <div ref={callout}>
          <Menu
            label={state?.callout ? t("note.format.calloutType", { name: calloutName(state.callout) }) : t("note.format.callout")}
            title={tip(t("note.format.callout"), calloutKeys)}
            items={calloutItems}
            placement="below"
            className={`${buttonClass} w-11 gap-0.5 ${state?.callout ? "bg-surface-2 text-accent-text" : ""}`}
          >
            <MessageSquareText size={17} strokeWidth={1.9} aria-hidden />
            <ChevronDown size={12} aria-hidden />
          </Menu>
        </div>
      </>
    ),
    insert: (
      <>
        {onAttach && <ToolButton name={t("note.format.attachment")} keys={attachKeys} icon={Paperclip} onClick={onAttach} />}
        <ToolButton name={t("note.format.codeBlock")} keys={codeBlockKeys} icon={SquareCode} active={!!state?.codeBlock} onClick={() => change(toggleCodeBlock)} />
        {bare && <ToolButton name={t("note.format.addProperties")} keys={propertiesKeys} icon={ListPlus} onClick={() => change(addFrontmatter)} />}
        {onTableFromWeb && <ToolButton name={t("note.format.tableFromWeb")} icon={Globe} onClick={onTableFromWeb} />}
        <ToolButton name={t("note.format.emoji")} keys={emojiKeys} icon={Smile} onClick={openEmoji} />
      </>
    ),
    editors: (
      <>
        {blockButtons.map((b) => (
          <BlockButton key={b.kind} name={t(here[b.kind] ? `note.format.edit.${b.kind}` : `note.format.insert.${b.kind}`)} here={here[b.kind]} icon={b.icon} onClick={() => onBlock(b.kind)} />
        ))}
        {here.python && <BlockButton name={t("note.format.edit.python")} here icon={SquareTerminal} onClick={() => onBlock("python")} />}
      </>
    ),
    cleanup: <ToolButton name={t("note.format.clearFormatting")} keys={clearKeys} icon={RemoveFormatting} onClick={() => change(clearFormatting)} />,
  };

  // The microphone stands at the end, beside Read and Focus mode, and never folds.
  const { shown, folded } = fold(dictation ? width - 32 : width);
  // Insert's two parts are one group on the row, and one section in ⋯.
  const visible = [...new Set(shown.map(shownIn))];
  const sections = folded
    .filter((g) => g !== "editors" || !folded.includes("insert"))
    .map((g) =>
      g === "insert" && folded.includes("editors") ? { heading: t("note.format.groups.insert"), items: [...menuItems.insert.items, ...menuItems.editors.items] } : menuItems[g as keyof typeof menuItems],
    );
  return (
    <div ref={row} role="toolbar" aria-label={t("note.format.toolbar")} className="flex flex-none items-center border-b border-line bg-bg px-2 py-1">
      {visible.map((g, i) => (
        <Fragment key={g}>
          {i > 0 && <span aria-hidden className="mx-1 h-5 w-px flex-none bg-line" />}
          <div role="group" aria-label={t(`note.format.groups.${g}`)} className="flex flex-none items-center">
            {shown.filter((part) => shownIn(part) === g).map((part) => (
              <Fragment key={part}>{parts[part]}</Fragment>
            ))}
          </div>
        </Fragment>
      ))}
      {folded.length > 0 && (
        <>
          <span aria-hidden className="mx-1 h-5 w-px flex-none bg-line" />
          <Menu label={t("note.format.more")} title={t("note.format.more")} items={[]} sections={sections} placement="below" className={buttonClass}>
            <Ellipsis size={17} aria-hidden />
          </Menu>
        </>
      )}
      <div className="ml-auto flex flex-none items-center">
        {dictation && (
          <ToolButton
            name={t("voice.dictation.start")}
            keys={dictateKeys}
            icon={Mic}
            active={dictation.on}
            onClick={dictation.toggle}
            className={dictation.on ? "animate-pulse motion-reduce:animate-none" : ""}
          />
        )}
        {spelling && <SpellingTools spelling={spelling} />}
        <ToolButton name={t("note.format.switchToRead")} keys={readKeys} icon={BookOpen} onClick={onRead} />
        <ToolButton name={focus.on ? t("note.format.leaveFocus") : t("note.format.focus")} keys={focusKeys} icon={focus.on ? Minimize2 : Maximize2} active={focus.on} onClick={focus.toggle} />
      </div>
      {emojiAt && <EmojiPicker title={t("emoji.insert")} anchor={emojiAt} onPick={insertEmoji} onClose={() => setEmojiAt(null)} />}
    </div>
  );
}
