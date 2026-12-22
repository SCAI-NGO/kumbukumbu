// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueries, type UseQueryResult } from "@tanstack/react-query";
import { useCallback, useMemo, useState, type RefObject, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { treeQuery, useNote, useTree, useVaults, type TreeView } from "../api/notes";
import { crumbOf, titleOf, vaultOf } from "../api/paths";
import {
  blocksFor,
  completeAddress,
  completeLink,
  completeMarkdown,
  completeSubpath,
  embedsAsImage,
  headingsFor,
  linkedNote,
  linkQuery,
  linkTarget,
  markdownFragment,
  markdownPath,
  MAX_ELSEWHERE,
  notePaths,
  rankNotes,
  type LinkQuery,
} from "./linkCompletion";
import { completeDate, dateOptions } from "./dateShortcuts";
import { headingLink } from "./outline";
import type { SourceArea } from "./sourceArea";
import { webAddress } from "./vaultLinks";

const keepFocus = (e: SyntheticEvent) => e.preventDefault();

/** A row of the list: what it shows, and what picking it inserts (a note's path, a heading's link text or `#fragment`, `^id`); `address`: a note of another vault, linked by it. */
type Option = { key: string; label: string; detail: string; value: string; address?: string };

/** The notes of each tree read so far, no attachments; one array for as long as the trees are the same. */
const notesOf = (trees: UseQueryResult<TreeView>[]) => trees.map((tree) => (tree.data ? notePaths(tree.data.root).filter((p) => /\.md$/i.test(p)) : []));

/** A Markdown link's path as written (`/My%20Plan.md`), decoded where it is well-formed, as the server reads it. */
function decoded(path: string) {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

const listNames = {
  note: "notes",
  markdown: "notes",
  heading: "headings",
  markdownHeading: "headings",
  block: "blocks",
  date: "dates",
} as const satisfies Record<LinkQuery["kind"], string>;

/**
 * Link completion for the editor (a note's name, its headings and blocks, a Markdown link's path): follows the caret,
 * and answers the list to show (between the textarea and the toolbar, so above the on-screen keyboard) and the keys
 * the textarea hands it first.
 */
export function useLinkCompletion(path: string, textarea: RefObject<SourceArea | null>) {
  const { t, i18n } = useTranslation();
  const [at, setAt] = useState<LinkQuery | null>(null);
  // Asked for (or taken from the cache) only once a `[[` is typed.
  const tree = useTree(at && at.kind !== "date" ? vaultOf(path) : null);
  const all = useMemo(() => (tree.data ? notePaths(tree.data.root) : []), [tree.data]);
  // Other vaults' notes, once two characters say what is meant. A discreet vault's are never offered in one that isn't:
  // the link would say for good that it exists (links across vaults design §2).
  const vaults = useVaults({ passive: true }).data;
  const own = vaults?.find((v) => v.name === vaultOf(path));
  const elsewhere = useMemo(() => (own ? vaults!.filter((v) => v !== own && !v.pending && (!v.discreet || own.discreet)) : []), [vaults, own]);
  const wide = (at?.kind === "note" || at?.kind === "markdown") && at.query.trim().length >= 2 && !at.query.startsWith("/");
  const others = useQueries({ queries: elsewhere.map((v) => ({ ...treeQuery(v.name), staleTime: 60_000, enabled: wide })), combine: notesOf });
  // The open note's text as it is written, for its own headings and blocks (`[[#`): taken as the caret moves.
  const [ownText, setOwnText] = useState("");
  const [active, setActive] = useState(0);
  // Escape closes the list for this `[[`; a new one opens it again.
  const [dismissed, setDismissed] = useState<number | null>(null);

  // The note whose headings or blocks are asked for: the open one for `[[#`, else the one the name leads to.
  const target = useMemo(() => {
    if (!at || at.kind === "note" || at.kind === "markdown" || at.kind === "date") return null;
    return at.note === "" ? path : linkedNote(at.kind === "markdownHeading" ? decoded(at.note) : at.note, all, path);
  }, [all, at, path]);
  // Another note is read as the note view reads it, so it comes from the cache when it was open before; and only
  // then, as reading it again would replace the text a view of it (the split view's other pane) shows.
  const other = useNote(target !== path ? target : null, { cached: true });
  const content = target === path ? ownText : other.data?.content;
  const loading = target !== null && target !== path && other.isPending;

  const options = useMemo((): Option[] => {
    if (at?.kind === "date") {
      const long = new Intl.DateTimeFormat(i18n.language, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
      return dateOptions(at.query, new Date(), i18n.language).map((o) => {
        const day = new Date(`${o.iso}T12:00:00`);
        const said = o.days === 0 ? "today" : o.days === 1 ? "tomorrow" : o.days === -1 ? "yesterday" : null;
        const label = said ? t(`note.dateShortcuts.${said}`, { date: long.format(day) }) : long.format(day);
        return { key: o.iso, label, detail: `[[${o.iso}]]`, value: o.iso };
      });
    }
    if (at?.kind === "note" || at?.kind === "markdown") {
      const option = (p: string) => ({ key: p, label: titleOf(p), detail: crumbOf(p), value: p });
      const ids = new Map(elsewhere.map((v) => [v.name, v.id]));
      return [
        ...rankNotes(all.filter((p) => p !== path), at.query).map(option),
        ...(wide ? rankNotes(others.flat(), at.query).slice(0, MAX_ELSEWHERE).map((p) => ({ ...option(p), address: webAddress(ids.get(vaultOf(p))!, p) })) : []),
      ];
    }
    if (!at || content === undefined) return [];
    if (at.kind === "block") return blocksFor(content, at.query).map((b) => ({ key: b.id, label: b.text, detail: `^${b.id}`, value: `^${b.id}` }));
    return headingsFor(content, at.query)
      .filter((h) => headingLink(h.text) !== "")
      // Inserted as shown, not as written: Markdown marks inside a link's brackets keep it from rendering.
      .map((h) => ({ key: String(h.line), label: h.text, detail: `H${h.level}`, value: at.kind === "markdownHeading" ? markdownFragment(h.text) : headingLink(h.text) }));
  }, [all, at, content, elsewhere, others, path, wide, i18n.language, t]);
  const open = !!at && at.start !== dismissed && options.length > 0;
  // In a vault others read, before the link is written: its words and address are theirs to read too.
  const told = open && !!own && (own.shared || !!own.owner) && options.some((o) => o.address);
  const waiting = !!at && at.start !== dismissed && loading;

  /** Called on every change of text or caret. */
  const follow = useCallback(() => {
    const area = textarea.current;
    if (!area) return;
    const next = area.selectionStart === area.selectionEnd ? linkQuery(area.value, area.selectionStart) : null;
    setAt((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    if (next && "note" in next) setOwnText(area.value);
    setActive(0);
  }, [textarea]);

  const pick = (option: Option) => {
    const area = textarea.current;
    if (!area || !at) return;
    const caret = area.selectionStart;
    if (option.address) area.edit(completeAddress(area.value, caret, at, option.label, option.address));
    else if (at.kind === "date") area.edit(completeDate(area.value, caret, at, option.value));
    else if (at.kind === "note") area.edit(completeLink(area.value, caret, at, linkTarget(option.value, all), embedsAsImage(option.value)));
    else if (at.kind === "heading" || at.kind === "block") area.edit(completeSubpath(area.value, caret, at, option.value));
    else if (at.kind === "markdown") area.edit(completeMarkdown(area.value, caret, at, markdownPath(option.value)));
    else area.edit(completeMarkdown(area.value, caret, at, `${at.note}${option.value}`));
    setAt(null);
  };

  /** True when the key was the list's. */
  const onKeyDown = (e: KeyboardEvent) => {
    // While an IME composes (Japanese, Chinese, many phone keyboards), Enter and the arrows are the IME's.
    if (e.isComposing || e.keyCode === 229) return false;
    // While the note loads, Escape takes "Loading…" away; the other keys stay the textarea's.
    if (waiting && e.key === "Escape") setDismissed(at.start);
    else if (!open) return false;
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") setActive((i) => (i + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
    else if (e.key === "Enter" || e.key === "Tab") pick(options[active]);
    else if (e.key === "Escape") setDismissed(at.start);
    else return false;
    e.preventDefault();
    return true;
  };

  const box = "mx-2 mb-1.5 max-h-[40vh] flex-none overflow-y-auto rounded-[12px] border border-line bg-surface-2 p-1 shadow-lg";
  const list = (
    <>
      {open && (
        <ul
          id="link-completion"
          role="listbox"
          aria-label={t(`note.linkCompletion.${listNames[at.kind]}`)}
          aria-describedby={told ? "link-completion-told" : undefined}
          className={box}
        >
          {options.map((option, i) => (
            <li
              key={option.key}
              id={`link-option-${i}`}
              role="option"
              aria-selected={i === active}
              onPointerDown={keepFocus}
              onMouseDown={keepFocus}
              onClick={() => pick(option)}
              className={`flex min-h-11 cursor-pointer flex-col justify-center rounded-[8px] px-3 py-1 ${i === active ? "bg-accent/15" : ""}`}
            >
              <span className="truncate text-[0.9375rem] text-text">{option.label}</span>
              <span className="truncate font-mono text-[0.6875rem] text-dim">{option.detail}</span>
            </li>
          ))}
        </ul>
      )}
      {told && (
        <p id="link-completion-told" className="mx-2 mb-1.5 flex-none px-3 text-[0.8125rem] text-muted">
          {t("note.linkCompletion.told", { vault: own.name })}
        </p>
      )}
      {/* There while a link is typed, before its text, so a screen reader announces "Loading…" when it comes. */}
      {at && (
        <p id="link-completion-status" role="status" className={waiting ? `${box} px-3 py-2 text-[0.9375rem] text-muted` : undefined}>
          {waiting ? t("common.loading") : ""}
        </p>
      )}
    </>
  );

  const textareaProps = {
    "aria-autocomplete": "list" as const,
    "aria-controls": open ? "link-completion" : undefined,
    "aria-activedescendant": open ? `link-option-${active}` : undefined,
  };

  return { list, follow, onKeyDown, textareaProps };
}
