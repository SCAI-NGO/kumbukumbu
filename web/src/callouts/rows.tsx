// SPDX-License-Identifier: AGPL-3.0-or-later
import { AlertTriangle, HelpCircle, MessageCircle, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { NoteAt } from "../api/paths";
import type { DataItem } from "../components/list/items";
import { StatusPill } from "../components/list/ListRow";
import { i18n } from "../i18n/i18n";
import type { CalloutItem } from "./api";
import { discoveryKey } from "./choice";

/** The inbox's sections, in their order (UX package spec §11.12, P11), as keys: a row's group is the section's name. */
export const NEEDS_YOU = "callouts.sections.needsYou";
export const DISCOVERED = "callouts.sections.discovered";
export const FOR_REFERENCE = "callouts.sections.forReference";
const SECTIONS = [NEEDS_YOU, DISCOVERED, FOR_REFERENCE] as const;

/** A conflict copy as the Obsidian plugin names it: `<name> (conflict <device> 2026-10-27 10-15).md` (sync design §7). */
const conflictName = /^(.*) \(conflict .* (\d{4}-\d{2}-\d{2}) \d{2}-\d{2}\)\.md$/;

/** A conflict copy's callout: the plugin's `[!warning] Kumbu² conflict` in a note named as its copies are. */
export function conflictOf(c: CalloutItem): { original: string; name: string; date: string } | null {
  if (c.type !== "warning" || !c.title.startsWith("Kumbu² conflict")) return null;
  const segments = c.path.split("/");
  const m = conflictName.exec(segments.at(-1)!);
  if (!m) return null;
  return { original: [...segments.slice(0, -1), `${m[1]}.md`].join("/"), name: m[1], date: m[2] };
}

const isOpenQuestion = (c: CalloutItem) => c.type === "question" && c.fold !== "-";
/** A comment that mentions the viewer and isn't resolved (folded with `-`): it needs her (teamwork design §1.4). */
const isMention = (c: CalloutItem) => c.type === "comment" && c.mentionsYou && c.fold !== "-";

/** The type as its chip names it: Sync conflict, Question, Warning, Answer, Comment, Discovery (the keyword stays `inferred`); any other as written. */
export function typeOf(c: CalloutItem): string {
  if (conflictOf(c)) return i18n.t("callouts.types.conflict");
  if (c.type === "inferred") return i18n.t("callouts.types.discovery");
  if (c.type === "question" || c.type === "warning" || c.type === "answer" || c.type === "comment") return i18n.t(`callouts.types.${c.type}`);
  return c.type.charAt(0).toUpperCase() + c.type.slice(1);
}

const dots = {
  conflict: "bg-danger",
  question: "bg-flag-blue",
  warning: "bg-warning",
  answer: "bg-success",
  comment: "bg-flag-yellow",
  discovery: "bg-flag-purple",
} as const;

/** A type chip's label: its colour dot, then its name. */
export function TypeLabel({ type }: { type: string }) {
  const dot = Object.entries(dots).find(([kind]) => i18n.t(`callouts.types.${kind as keyof typeof dots}`) === type)?.[1];
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className={`size-2 flex-none rounded-full ${dot ?? "bg-muted"}`} />
      {type}
    </span>
  );
}

/** A note's name and its folder within the vault: "Can · Work/Grill". */
const where = (path: string) => {
  const segments = path.split("/").slice(1);
  return { note: segments.at(-1)!.replace(/\.md$/, ""), folder: segments.slice(0, -1).join("/") };
};

/** What to ask an agent for, in words to copy into it. */
export function askFor(c: CalloutItem): string {
  const conflict = conflictOf(c);
  if (conflict) return i18n.t("callouts.ask.merge", { path: c.path, original: conflict.original });
  return i18n.t("callouts.ask.answer", { path: c.path, line: c.line });
}

/** What needs the person and what was newly discovered for her, for the Me window's count. */
export function waiting(callouts: readonly CalloutItem[], seen: ReadonlySet<string>): { needs: number; discoveries: number } {
  return {
    needs: callouts.filter((c) => conflictOf(c) || isOpenQuestion(c) || isMention(c)).length,
    discoveries: callouts.filter((c) => c.type === "inferred" && !seen.has(discoveryKey(c.path, c.heading ?? c.title))).length,
  };
}

export type Handlers = {
  href(path: string): string;
  /** Opens the note at the callout's line, in the window's place; `beside`, with another note in the right pane. */
  open(c: CalloutItem, beside?: string): void;
  ask(c: CalloutItem): void;
  seen: ReadonlySet<string>;
};

/**
 * The callouts as the inbox's rows (UX package spec §11.12): a conflict copy, an open question and an unresolved comment
 * that mentions her (teamwork design §1.4) need the person; a discovery stands under its hypothesis's heading, new until
 * opened; everything else is for reference.
 */
export function calloutItems(callouts: readonly CalloutItem[], { href, open, ask, seen }: Handlers): DataItem[] {
  const t = i18n.t;
  const noTitle = t("callouts.noTitle");
  const items = callouts.map((c): DataItem => {
    const { note, folder } = where(c.path);
    const base = {
      id: `${c.path}:${c.line}`,
      tags: [typeOf(c)],
      href: { to: href(c.path), replace: true, state: { line: c.line } satisfies NoteAt },
      searchText: c.title,
    };
    const conflict = conflictOf(c);
    if (conflict)
      return {
        ...base,
        lead: <AlertTriangle size={20} strokeWidth={1.8} aria-hidden className="flex-none text-danger" />,
        title: conflict.name,
        meta: t("callouts.rows.conflictMeta", { folder, date: conflict.date }),
        group: t(NEEDS_YOU),
        // Kumbu² never resolves a conflict itself: the row goes when the copy does.
        primaryAction: { label: t("callouts.rows.openBoth"), now: true, onSelect: () => open(c, conflict.original) },
        control: <AskButton onAsk={() => ask(c)} />,
      };
    if (c.type === "inferred") {
      const hypothesis = c.heading ?? c.title;
      const fresh = !seen.has(discoveryKey(c.path, hypothesis));
      return {
        ...base,
        lead: <Sparkles size={20} strokeWidth={1.8} aria-hidden className="flex-none text-flag-purple" />,
        title: hypothesis || noTitle,
        meta: t("callouts.rows.discoveryMeta", { note, folder }),
        group: t(DISCOVERED),
        badge: fresh ? <StatusPill label={t("callouts.rows.new")} tone="neutral" /> : undefined,
        primaryAction: { label: t("common.open"), onSelect: () => open(c) },
      };
    }
    const meta = `${note} · ${folder}${c.writer ? ` · ${c.writer}` : ""}`;
    if (isOpenQuestion(c))
      return {
        ...base,
        icon: HelpCircle,
        title: c.title || noTitle,
        meta,
        group: t(NEEDS_YOU),
        badge: <StatusPill label={t("callouts.rows.open")} tone="neutral" />,
        primaryAction: { label: t("callouts.rows.askItem"), now: true, onSelect: () => ask(c) },
      };
    if (c.type === "comment") {
      // Untitled, it is named as the note shows it; resolving happens in the note, the inbox stays read-only.
      const comment = { ...base, icon: MessageCircle, title: c.title || t("callouts.types.comment"), meta, primaryAction: { label: t("common.open"), onSelect: () => open(c) } };
      return isMention(c)
        ? { ...comment, group: t(NEEDS_YOU), badge: <StatusPill label={t("callouts.rows.mentionsYou")} tone="neutral" />, primaryAction: { ...comment.primaryAction, now: true } }
        : { ...comment, group: t(FOR_REFERENCE) };
    }
    return { ...base, title: c.title || noTitle, meta, group: t(FOR_REFERENCE), primaryAction: { label: t("common.open"), onSelect: () => open(c) } };
  });
  const order: string[] = SECTIONS.map((s) => t(s));
  return items.sort((a, b) => order.indexOf(a.group!) - order.indexOf(b.group!));
}

function AskButton({ onAsk }: { onAsk(): void }) {
  const { t } = useTranslation();
  return (
    <button type="button" onClick={onAsk} className="min-h-9 flex-none rounded-[8px] border border-line px-3 text-[0.875rem] font-medium text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent">
      {t("callouts.rows.askItem")}
    </button>
  );
}
