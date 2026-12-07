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
  Minimize2,
  ListPlus,
  Paperclip,
  Pilcrow,
  Quote,
  Redo2,
  RemoveFormatting,
  Sigma,
  SquareCode,
  SquareTerminal,
  Strikethrough,
  Table,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";
import { Menu, type MenuItem, type MenuSection } from "../components/Menu";
import { isMac } from "../palette/usePaletteShortcut";
import { isKey } from "../shortcuts/keys";
import type { BlockKind } from "./blocks/BlockOverlay";
import { calloutIcon, calloutName } from "./calloutIcons";
import { calloutTypes } from "./callouts";
import { addFrontmatter, clearFormatting, formatState, setHeading, toggleBlock, toggleCallout, toggleCodeBlock, toggleInline, toggleLink, type Block, type Inline } from "./format";
import { apply, type Edit } from "./textEdit";
import { fold, shownIn, type Group } from "./toolbarGroups";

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

type Change = (value: string, start: number, end: number) => Edit;

const inlines: { kind: Inline; name: string; icon: LucideIcon; keys: Keys }[] = [
  { kind: "bold", name: "Bold", icon: Bold, keys: { code: "KeyB", key: "B" } },
  { kind: "italic", name: "Italic", icon: Italic, keys: { code: "KeyI", key: "I" } },
  { kind: "strike", name: "Strikethrough", icon: Strikethrough, keys: { shift: true, code: "KeyX", key: "X" } },
  { kind: "highlight", name: "Highlight", icon: Highlighter, keys: { shift: true, code: "KeyH", key: "H" } },
  // Ctrl+E is Read and Write (as in Obsidian): inline code takes Ctrl+Shift+C.
  { kind: "code", name: "Inline code", icon: Code, keys: { shift: true, code: "KeyC", key: "C" } },
];
const linkKeys: Keys = { code: "KeyK", key: "K" };

const blocks: { kind: Block | "quote"; name: string; icon: LucideIcon; keys: Keys }[] = [
  { kind: "bullet", name: "Bullet list", icon: List, keys: { shift: true, code: "Digit8", key: "8" } },
  { kind: "numbered", name: "Numbered list", icon: ListOrdered, keys: { shift: true, code: "Digit7", key: "7" } },
  { kind: "task", name: "Checklist", icon: ListTodo, keys: { shift: true, code: "Digit9", key: "9" } },
  { kind: "quote", name: "Quote", icon: Quote, keys: { shift: true, code: "Period", key: "." } },
];
const calloutKeys: Keys = { shift: true, code: "KeyL", key: "L" };

const headingIcons = [Pilcrow, Heading1, Heading2, Heading3, Heading4, Heading5, Heading6];
const headingName = (level: number) => (level === 0 ? "Paragraph" : `Heading ${level}`);
const headingKeys = (level: number): Keys => ({ code: `Digit${level}`, key: String(level) });


const attachKeys: Keys = { shift: true, code: "KeyA", key: "A" };
const codeBlockKeys: Keys = { alt: true, code: "KeyC", key: "C" };
// M for metadata: Obsidian's Ctrl+; needs Shift on German and other layouts.
const propertiesKeys: Keys = { shift: true, code: "KeyM", key: "M" };
const clearKeys: Keys = { shift: true, code: "Space", key: "Space" };
const focusKeys: Keys = { shift: true, code: "Enter", key: "Enter" };
const readKeys: Keys = { code: "KeyE", key: "E" };
const undoKeys: Keys = { code: "KeyZ", key: "Z" };
const redoKeys: Keys = { shift: true, code: "KeyZ", key: "Z" };

const tip = (name: string, keys: Keys) => `${name} (${keysText(keys)})`;

/** Keeps the focus, and the caret, in the textarea while a button is pressed. */
const keepFocus = (e: { preventDefault(): void }) => e.preventDefault();

const buttonClass =
  "flex size-8 flex-none items-center justify-center rounded-[6px] text-muted hover:bg-surface-2 hover:text-text aria-pressed:bg-surface-2 aria-pressed:text-accent-text focus-visible:outline-2 focus-visible:outline-accent";

function ToolButton({ name, keys, icon: Icon, active, onClick }: { name: string; keys: Keys; icon: LucideIcon; active?: boolean; onClick(): void }) {
  return (
    <button
      type="button"
      aria-label={name}
      title={tip(name, keys)}
      aria-keyshortcuts={keysAria(keys)}
      aria-pressed={active === undefined ? undefined : active}
      onPointerDown={keepFocus}
      onMouseDown={keepFocus}
      onClick={onClick}
      className={buttonClass}
    >
      <Icon size={17} strokeWidth={1.9} aria-hidden />
    </button>
  );
}

/** Alt+Enter (⌥+Enter), which opens the table's, formula's or Python block's editor at the caret: the editor's own key, not a Ctrl one. */
const editBlockText = () => `${isMac() ? "⌥" : "Alt"}+Enter`;

/** Table and Formula (block editors spec §3.4): "Edit …" and highlighted where the caret is in one, else "Insert …". */
const blockButtons = [
  { kind: "table", noun: "table", icon: Table },
  { kind: "formula", noun: "formula", icon: Sigma },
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

/** The shortcut, at the end of a menu item. */
const Kbd = ({ keys }: { keys: Keys }) => <kbd className="font-sans text-xs text-muted">{keysText(keys)}</kbd>;

/**
 * The editor toolbar above the note in Write mode (toolbars spec §3): History, Heading ▾, Inline, Blocks with Callout ▾,
 * Insert, Cleanup, and Focus mode at the end. Every button writes plain Markdown and is a toggle; each shows whether its
 * format is on at the caret, and has a shortcut, in its tooltip, that works while the caret is in the note. Where the row
 * is too narrow, Cleanup, Insert's Attachment, Code block and Add properties, Blocks, Table and Formula, and Inline fold
 * into ⋯ in that order; History and Heading stay.
 */
export default function EditorToolbar({
  textarea,
  onChange,
  onAttach,
  focus,
  onRead,
  onKeys,
  here,
  onBlock,
}: {
  textarea: RefObject<HTMLTextAreaElement | null>;
  onChange(value: string): void;
  /** Picks files to upload beside the note and puts their embeds at the caret; null where nothing may be uploaded. */
  onAttach: (() => void) | null;
  focus: { on: boolean; toggle(): void };
  /** Ends Write mode, as Done does; its shortcut (Ctrl+E) is the editor's, which toggles. */
  onRead(): void;
  /** Hands the editor the toolbar's shortcuts, for the textarea's keydown. */
  onKeys(handler: (e: ReactKeyboardEvent) => void): void;
  /** Whether the caret is in a table, a formula or a Python block, and opening its editor (or a new table's or formula's). */
  here: Record<BlockKind, boolean>;
  onBlock(kind: BlockKind): void;
}) {
  // The state at the caret is read on every render: a caret move, a selection or a change renders again.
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

  const area = textarea.current;
  const state = area ? formatState(area.value, area.selectionStart, area.selectionEnd) : null;
  const change = (f: Change) => {
    const a = textarea.current;
    if (!a) return;
    apply(a, f(a.value, a.selectionStart, a.selectionEnd), onChange);
    refresh();
  };
  const history = (command: "undo" | "redo") => {
    const a = textarea.current;
    if (!a) return;
    if (document.activeElement !== a) a.focus({ preventScroll: true });
    // As Ctrl+Z does: the browser's own undo stack, which the toolbar's edits go into by `insertText`.
    document.execCommand(command);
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
    { keys: clearKeys, go: () => change(clearFormatting) },
    { keys: focusKeys, go: focus.toggle },
  ];
  const onKeyDown = (e: ReactKeyboardEvent) => {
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
      heading: "Inline",
      items: [
        ...inlines.map((i) => ({ label: i.name + on(state?.inline.has(i.kind)), icon: i.icon, onSelect: () => change((v, s, e) => toggleInline(v, s, e, i.kind)), after: <Kbd keys={i.keys} /> })),
        { label: "Link" + on(state?.link), icon: Link, onSelect: () => change(toggleLink), after: <Kbd keys={linkKeys} /> },
      ],
    },
    blocks: {
      heading: "Blocks",
      items: [
        ...blocks.map((b) => ({
          label: b.name + on(b.kind === "quote" ? state?.quote : state?.block === b.kind),
          icon: b.icon,
          onSelect: () => change((v, s, e) => toggleBlock(v, s, e, b.kind)),
          after: <Kbd keys={b.keys} />,
        })),
        ...calloutItems.map((i) => ({ ...i, label: `Callout: ${i.label}` })),
      ],
    },
    insert: {
      heading: "Insert",
      items: [
        ...(onAttach ? [{ label: "Attachment", icon: Paperclip, onSelect: onAttach, needsConnection: true, after: <Kbd keys={attachKeys} /> }] : []),
        { label: "Code block" + on(state?.codeBlock), icon: SquareCode, onSelect: () => change(toggleCodeBlock), after: <Kbd keys={codeBlockKeys} /> },
        ...(bare ? [{ label: "Add properties", icon: ListPlus, onSelect: () => change(addFrontmatter), after: <Kbd keys={propertiesKeys} /> }] : []),
      ],
    },
    editors: {
      heading: "Insert",
      items: [
        ...blockButtons.map((b) => ({
          label: `${here[b.kind] ? "Edit" : "Insert"} ${b.noun}`,
          icon: b.icon,
          onSelect: () => onBlock(b.kind),
          after: here[b.kind] ? <kbd className="font-sans text-xs text-muted">{editBlockText()}</kbd> : undefined,
        })),
        // A Python block has no Insert: Code block writes one.
        ...(here.python ? [{ label: "Edit Python block", icon: SquareTerminal, onSelect: () => onBlock("python"), after: <kbd className="font-sans text-xs text-muted">{editBlockText()}</kbd> }] : []),
      ],
    },
    cleanup: { heading: "Cleanup", items: [{ label: "Clear formatting", icon: RemoveFormatting, onSelect: () => change(clearFormatting), after: <Kbd keys={clearKeys} /> }] },
  };

  const parts: Record<Group, ReactNode> = {
    history: (
      <>
        <ToolButton name="Undo" keys={undoKeys} icon={Undo2} onClick={() => history("undo")} />
        <ToolButton name="Redo" keys={redoKeys} icon={Redo2} onClick={() => history("redo")} />
      </>
    ),
    heading: (
      <Menu
        label={`Block type: ${headingName(level)}`}
        title={`Block type (${keysText(headingKeys(0))} … ${keysText(headingKeys(6))})`}
        items={headingItems}
        placement="below"
        className={`${buttonClass} w-14 gap-0.5 font-mono text-[13px] font-semibold`}
      >
        <span aria-hidden>{level === 0 ? "¶" : `H${level}`}</span>
        <ChevronDown size={13} aria-hidden />
      </Menu>
    ),
    inline: (
      <>
        {inlines.map((i) => (
          <ToolButton key={i.kind} name={i.name} keys={i.keys} icon={i.icon} active={!!state?.inline.has(i.kind)} onClick={() => change((v, s, e) => toggleInline(v, s, e, i.kind))} />
        ))}
        <ToolButton name="Link" keys={linkKeys} icon={Link} active={!!state?.link} onClick={() => change(toggleLink)} />
      </>
    ),
    blocks: (
      <>
        {blocks.map((b) => (
          <ToolButton
            key={b.kind}
            name={b.name}
            keys={b.keys}
            icon={b.icon}
            active={b.kind === "quote" ? !!state?.quote : state?.block === b.kind}
            onClick={() => change((v, s, e) => toggleBlock(v, s, e, b.kind))}
          />
        ))}
        <div ref={callout}>
          <Menu
            label={state?.callout ? `Callout: ${calloutName(state.callout)}` : "Callout"}
            title={tip("Callout", calloutKeys)}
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
        {onAttach && <ToolButton name="Attachment" keys={attachKeys} icon={Paperclip} onClick={onAttach} />}
        <ToolButton name="Code block" keys={codeBlockKeys} icon={SquareCode} active={!!state?.codeBlock} onClick={() => change(toggleCodeBlock)} />
        {bare && <ToolButton name="Add properties" keys={propertiesKeys} icon={ListPlus} onClick={() => change(addFrontmatter)} />}
      </>
    ),
    editors: (
      <>
        {blockButtons.map((b) => (
          <BlockButton key={b.kind} name={`${here[b.kind] ? "Edit" : "Insert"} ${b.noun}`} here={here[b.kind]} icon={b.icon} onClick={() => onBlock(b.kind)} />
        ))}
        {here.python && <BlockButton name="Edit Python block" here icon={SquareTerminal} onClick={() => onBlock("python")} />}
      </>
    ),
    cleanup: <ToolButton name="Clear formatting" keys={clearKeys} icon={RemoveFormatting} onClick={() => change(clearFormatting)} />,
  };

  const { shown, folded } = fold(width);
  // Insert's two parts are one group on the row, and one section in ⋯.
  const visible = [...new Set(shown.map(shownIn))];
  const sections = folded
    .filter((g) => g !== "editors" || !folded.includes("insert"))
    .map((g) =>
      g === "insert" && folded.includes("editors") ? { heading: "Insert", items: [...menuItems.insert.items, ...menuItems.editors.items] } : menuItems[g as keyof typeof menuItems],
    );
  return (
    <div ref={row} role="toolbar" aria-label="Formatting" className="flex flex-none items-center border-b border-line bg-bg px-2 py-1">
      {visible.map((g, i) => (
        <Fragment key={g}>
          {i > 0 && <span aria-hidden className="mx-1 h-5 w-px flex-none bg-line" />}
          <div role="group" aria-label={g[0].toUpperCase() + g.slice(1)} className="flex flex-none items-center">
            {shown.filter((part) => shownIn(part) === g).map((part) => (
              <Fragment key={part}>{parts[part]}</Fragment>
            ))}
          </div>
        </Fragment>
      ))}
      {folded.length > 0 && (
        <>
          <span aria-hidden className="mx-1 h-5 w-px flex-none bg-line" />
          <Menu label="More formatting" title="More formatting" items={[]} sections={sections} placement="below" className={buttonClass}>
            <Ellipsis size={17} aria-hidden />
          </Menu>
        </>
      )}
      <div className="ml-auto flex flex-none items-center">
        <ToolButton name="Switch to Read" keys={readKeys} icon={BookOpen} onClick={onRead} />
        <ToolButton name={focus.on ? "Leave focus mode" : "Focus mode"} keys={focusKeys} icon={focus.on ? Minimize2 : Maximize2} active={focus.on} onClick={focus.toggle} />
      </div>
    </div>
  );
}
