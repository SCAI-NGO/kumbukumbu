// SPDX-License-Identifier: AGPL-3.0-or-later
import { useIsFetching, useIsMutating } from "@tanstack/react-query";
import { useEffect, useRef, type ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { deviceOf } from "../api/activity";
import { HttpError } from "../api/client";
import { useVersionPoll, type NoteVersion } from "../api/history";
import { useNoteHref } from "../shell/openInPane";
import { ago, shownWriter } from "./AgentBanner";

/**
 * A write of the open note made elsewhere (an agent, another tab or device): the server's version differs from the
 * one shown and was written after it. A version is a hash of the text, so going back to a text shown before (a
 * restore) is a change too; the time tells it from an older answer. An external note's version is of its main
 * language's text only, so there a later write alone counts: another of its languages may have changed. `gone` when the
 * note isn't at its path any more.
 * Nothing counts while the view's own save or restore is under way, or the note is being read again: their answer
 * is the version they bring, which the view then holds.
 */
export function useChangedElsewhere(
  path: string,
  shown: { version: string; lastWriteAt: string; source?: boolean } | undefined,
): { change: NoteVersion | null; gone: boolean; movedTo: string | null } {
  const poll = useVersionPoll(path, shown !== undefined);
  const busy =
    useIsMutating({ mutationKey: ["save", path] }) + useIsMutating({ mutationKey: ["restore"] }) + useIsFetching({ queryKey: ["note", path], exact: true }) > 0;
  const data = poll.data;
  // A failed poll keeps its last answer, which says nothing about now.
  const change =
    !busy && !poll.isError && shown && data && data.path === path && (shown.source || data.version !== shown.version) && Date.parse(data.lastWriteAt) > Date.parse(shown.lastWriteAt) ? data : null;
  const gone = !busy && poll.error instanceof HttpError && poll.error.status === 404;
  return { change, gone, movedTo: gone ? movedTo((poll.error as HttpError).message) : null };
}

/**
 * Where a moved note is now, from the 404's sentence (`Moves.HintAsync` on the server, inside `NoteApi.MissingAsync`'s:
 * "There is no note at /Work/a.md; it was moved to /Work/b.md on 2026-10-25 09:03 UTC (if it was removed, it is in the
 * trash)."); null if it wasn't moved, or isn't there any more either. Nothing after the time is relied on.
 */
export function movedTo(message: string): string | null {
  const m = /; it was moved to (\/.+?\.md) on \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC\b/.exec(message);
  return m && !message.includes(", and is not there any more") ? m[1] : null;
}

/** "This note was moved elsewhere, to <link>", or "… moved or removed elsewhere." */
export function GoneText({ movedTo }: { movedTo: string | null }) {
  const { t } = useTranslation();
  const noteHref = useNoteHref();
  if (!movedTo) return <>{t("note.elsewhere.gone")}</>;
  return (
    <Trans
      i18nKey="note.elsewhere.movedTo"
      values={{ to: movedTo.slice(1) }}
      components={{ target: <Link to={noteHref(movedTo)} className="font-medium text-accent-text underline underline-offset-2" /> }}
    />
  );
}

/** A bar's buttons and the bar itself, also the publication's above the note. */
export const barButtonClass = "h-11 flex-none rounded-[8px] px-2.5 font-medium text-accent-text focus-visible:outline-2 focus-visible:outline-accent";
export const barClass = "flex min-h-11 flex-none flex-wrap items-center gap-x-1 border-b border-line bg-surface pr-1.5 pl-4 text-[0.8125rem] text-muted";

/**
 * "liz changed this note just now"; "You changed this note in Obsidian (Laptop) …" for a write by one of the user's
 * devices, and "You changed this note elsewhere …" for their own write in another tab. Which writes are the user's
 * the server says (`self`), never a comparison of names; another person's writer is named as the server shows her
 * them. In Write mode (`write`), where the user's own text is on screen: "Bob saved a newer version".
 */
export function ChangeText({ change, write = false }: { change: NoteVersion; write?: boolean }) {
  const { t } = useTranslation();
  const writer = shownWriter(change.lastWriter, change.lastWriterKind);
  const when = ago(change.lastWriteAt);
  if (change.lastWriterKind === "device") {
    const device = deviceOf(writer);
    return <>{write ? t("note.elsewhere.deviceSaved", { device }) : t("note.elsewhere.deviceChanged", { device, when })}</>;
  }
  if (change.lastWriterKind === "self") return <>{write ? t("note.elsewhere.selfSaved") : t("note.elsewhere.selfChanged", { when })}</>;
  return (
    <Trans
      i18nKey={write ? "note.elsewhere.otherSaved" : "note.elsewhere.otherChanged"}
      values={{ writer, when }}
      components={{ code: <code className="font-mono text-text" /> }}
    />
  );
}

/** The quiet bar over the note: what changed elsewhere, and what the user can do about it. */
export function ElsewhereBar({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <section aria-label={t("note.elsewhere.label")} className={barClass}>
      <span aria-hidden className="size-2 flex-none rounded-full bg-accent" />
      <span role="status" className="min-w-0 flex-1 py-2 pl-1.5">
        {children}
      </span>
      {actions}
    </section>
  );
}

export function BarButton({ onClick, children }: { onClick(): void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={barButtonClass}>
      {children}
    </button>
  );
}

/** Calls `onTimeout` once, `ms` after `active` turned true, unless it turns false first. */
export function useTimeout(active: boolean, ms: number, onTimeout: () => void) {
  const callback = useRef(onTimeout);
  callback.current = onTimeout;
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => callback.current(), ms);
    return () => clearTimeout(timer);
  }, [active, ms]);
}
