// SPDX-License-Identifier: AGPL-3.0-or-later
import { ChevronDown } from "lucide-react";
import { lazy, Suspense, useId, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { errorText } from "../api/error-text";
import { useNoteHref } from "../shell/openInPane";
import { expiryText, useBundleCopies, useBundledIn, useFollow, useNotePublication, usePublishEnabled, useUpdatePublication, useWithdraw } from "../api/publications";
const PublishDialog = lazy(() => import("../shell/PublishDialog"));
const CompareCopy = lazy(() => import("./CompareCopy"));
const LinkSettings = lazy(() => import("./LinkSettings"));
import { primaryButtonClass, secondaryButtonClass } from "../components/form";
import { CopyButton } from "../components/shownOnce";
import { useDialog } from "../hooks/useDialog";
import { formatLocale, i18n } from "../i18n/i18n";
import { barButtonClass as buttonClass, barClass } from "./ChangedElsewhere";

const dayAndTime = () => new Intl.DateTimeFormat(formatLocale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const timeOnly = () => new Intl.DateTimeFormat(formatLocale(), { hour: "2-digit", minute: "2-digit" });
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** "16:05", or "6 Nov, 16:05" when it isn't the snapshot's day: a change's time, in the reader's own time. */
const changedWhen = (snapshot: Date, changed: Date) => (sameDay(snapshot, changed) ? timeOnly : dayAndTime)().format(changed);

/** "Published 5 Nov, 14:32 · changed 16:05", in the reader's own time; the change's day only when it isn't the snapshot's. Called while rendering. */
function olderText(snapshotAt: string, changedAt: string | null) {
  const snapshot = new Date(snapshotAt);
  const changed = changedAt ? new Date(changedAt) : null;
  const published = dayAndTime().format(snapshot);
  if (!changed) return i18n.t("note.publication.publishedAt", { published });
  return i18n.t("note.publication.publishedAndChanged", { published, changed: changedWhen(snapshot, changed) });
}

/**
 * Above a published note (publish spec §3.11): for the owner its state, green when the copy is up to date, yellow when
 * the note changed since, with the link to copy again, Update copy and Unpublish. A member learns only that it is
 * published (§3.10). Switched off, only Unpublish is left: withdrawing always works. On a phone the buttons are folded
 * away behind a toggle and the state takes one line (Chris, 2026-12-12): the note, not the bar, fills the screen.
 */
export default function PublicationBar({ path, owner, lastWriteAt }: { path: string; owner: boolean; lastWriteAt?: string }) {
  const { t } = useTranslation();
  const publication = useNotePublication(path);
  const enabled = usePublishEnabled();
  const update = useUpdatePublication(path);
  const withdraw = useWithdraw(path);
  const follow = useFollow();
  const [asking, setAsking] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [settings, setSettings] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const buttonsId = useId();
  const starts = useBundledIn(path);

  const p = publication.data;
  // A note published with another one's bundle (Publish 2.0 decision 7): where it went out, for owner and member alike.
  if (!p && starts.length > 0) return <BundledBar starts={owner ? starts : null} enabled={enabled === true} lastWriteAt={lastWriteAt} />;
  if (!p) return null;

  if (!owner) {
    return (
      <section aria-label={t("note.publication.label")} className={barClass}>
        <span className="py-2">{t("note.publication.byOwner")}</span>
      </section>
    );
  }
  // Not before the session says whether publishing is on: the bar would offer Update for a moment, or hide it.
  if (enabled === undefined) return null;

  const older = p.older === true && enabled;
  const tone = !enabled ? undefined : older ? "yellow" : "green";
  const error = update.error ?? withdraw.error ?? follow.error;
  const auto = p.auto === true;
  const depth = Number(p.depth ?? 0);
  const bundle = depth > 0;
  // This note's own text is not after the copy: what made the copy older is a linked note or an embedded file.
  const linked = older && !!p.snapshotAt && !!lastWriteAt && new Date(lastWriteAt) <= new Date(p.snapshotAt);
  return (
    <>
      <section aria-label={t("note.publication.label")} data-tone={tone} className={barClass}>
        <span aria-hidden className={`size-2 flex-none rounded-full ${tone === "green" ? "bg-success" : tone === "yellow" ? "bg-warning" : "bg-dim"}`} />
        {/* A status, as the bar about a write elsewhere: a failure or a changed state is announced. */}
        {/* Room for a few words before the buttons wrap below it, rather than a word to each line beside them. */}
        <span role="status" className={`min-w-0 flex-[1_1_14rem] py-2 pl-1.5 ${open ? "" : "max-sm:truncate"}`}>
          {!enabled
            ? t("note.publication.switchedOff")
            : older
              ? linked
                ? p.changedAt
                  ? t("note.publication.linkedChangedAt", { when: changedWhen(new Date(p.snapshotAt!), new Date(p.changedAt)) })
                  : t("note.publication.linkedChanged")
                : p.snapshotAt
                  ? t("note.publication.olderAt", { times: olderText(p.snapshotAt, p.changedAt) })
                  : t("note.publication.older")
              : t("note.publication.upToDate")}
          {bundle && Number(p.notes ?? 1) > 1 && ` · ${t("note.publication.withLinked", { count: Number(p.notes) - 1 })}`}
          {enabled && auto && ` · ${t("note.publication.autoOn")}`}
          {p.expiresAt && ` · ${t(p.expired ? "note.publication.expired" : "note.publication.expires", { when: expiryText(p.expiresAt) })}`}
          {p.password && ` · ${t("note.publication.password")}`}
          {error && <span className="block text-text">{errorText(error)}</span>}
          {copyFailed && <span className="block text-text">{t("note.publication.copyFailed")}</span>}
        </span>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={buttonsId}
          aria-label={t("note.publication.details")}
          title={t("note.publication.details")}
          onClick={() => setOpen(!open)}
          className={`${buttonClass} flex items-center sm:hidden`}
        >
          <ChevronDown size={18} strokeWidth={1.9} aria-hidden className={`transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
        {/* Contents on a wide screen, so the buttons stay in the bar's row; on a phone shown only when asked. */}
        <div id={buttonsId} className={`contents ${open ? "" : "max-sm:hidden"}`}>
          {/* The answer holds the link: reset once in, so the mutation keeps none. */}
          {/* A bundle's update walks again: its list is shown first, as when it was published. */}
          {enabled && older && (
            <button
              type="button"
              disabled={update.isPending}
              onClick={() => (bundle ? setUpdating(true) : update.mutate(undefined, { onSuccess: () => update.reset() }))}
              className={buttonClass}
            >
              {t("note.publication.update")}
            </button>
          )}
          {older && p.copied && p.copied.length > 0 && (
            <button type="button" onClick={() => setComparing(true)} className={buttonClass}>
              {t("note.publication.compare")}
            </button>
          )}
          {enabled && p.link && <CopyButton value={p.link} label={t("note.publication.copyLink")} className={buttonClass} onResult={(ok) => setCopyFailed(!ok)} />}
          {/* Off works while publishing is switched off, as Unpublish does; on is offered disabled, with the reason. */}
          <label className={`${buttonClass} flex items-center gap-1.5`} title={!enabled && !auto ? t("note.publication.switchedOff") : t("note.publication.autoHint")}>
            <input
              type="checkbox"
              checked={auto}
              disabled={follow.isPending || (!enabled && !auto)}
              onChange={(e) => follow.mutate({ path, auto: e.target.checked })}
              className="size-4 accent-accent"
            />
            {t("note.publication.auto")}
          </label>
          {enabled && (
            <button type="button" onClick={() => setSettings(true)} className={buttonClass}>
              {t("note.publication.settings")}
            </button>
          )}
          <button type="button" onClick={() => setAsking(true)} className={buttonClass}>
            {t("note.publication.unpublish")}
          </button>
          </div>
      </section>
      {settings && (
        <Suspense fallback={null}>
          <LinkSettings path={path} publication={p} onClose={() => setSettings(false)} />
        </Suspense>
      )}
      {updating && (
        <Suspense fallback={null}>
          <PublishDialog path={path} update={{ depth, without: p.without ?? [] }} onClose={() => setUpdating(false)} />
        </Suspense>
      )}
      {comparing && p.copied && (
        <Suspense fallback={null}>
          <CompareCopy start={path} copied={p.copied} onClose={() => setComparing(false)} />
        </Suspense>
      )}
      {asking && (
        <ConfirmWithdraw
          busy={withdraw.isPending}
          onKeep={() => setAsking(false)}
          onWithdraw={() => withdraw.mutate(undefined, { onSettled: () => setAsking(false) })}
        />
      )}
    </>
  );
}

const titleOf = (path: string) => path.split("/").at(-1)!.replace(/\.md$/i, "");

/** "Published with Plan": this note went out inside the bundle of each start note named, yellow when a copy is older
 * than the note, its update at the start note; a member learns only that it is published (publish spec §3.10). */
function BundledBar({ starts, enabled, lastWriteAt }: { starts: string[] | null; enabled: boolean; lastWriteAt?: string }) {
  const { t } = useTranslation();
  const noteHref = useNoteHref();
  const copies = useBundleCopies(starts ?? [], enabled);
  if (!starts) {
    return (
      <section aria-label={t("note.publication.label")} className={barClass}>
        <span className="py-2">{t("note.publication.byOwner")}</span>
      </section>
    );
  }
  // The starts whose copy is older than the note, oldest first; a copy without a time is never older.
  const stale = starts
    .map((start, i) => ({ start, at: copies[i] }))
    .filter((c): c is { start: string; at: string } => !!c.at && !!lastWriteAt && Date.parse(lastWriteAt) > Date.parse(c.at))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const older = stale.length > 0;
  // Older, it says where the copy is updated: from its start note, which the bar names.
  const named = older ? stale.map((c) => c.start) : starts;
  // The start notes as a list in the interface's language, each a link.
  const names = new Intl.ListFormat(formatLocale(), { type: "conjunction" }).formatToParts(named).map((part, i) =>
    part.type === "element" ? (
      <Link key={i} to={noteHref(part.value)} className="font-medium text-accent-text underline underline-offset-2">
        {titleOf(part.value)}
      </Link>
    ) : (
      part.value
    ),
  );
  return (
    <section aria-label={t("note.publication.label")} data-tone={older ? "yellow" : undefined} className={barClass}>
      {older && <span aria-hidden className="size-2 flex-none rounded-full bg-warning" />}
      {/* A status from the start, so the yellow is announced when the start's copy answers. */}
      <span role="status" className={older ? "min-w-0 flex-1 py-2 pl-1.5" : "py-2"}>
        {older ? (
          <Trans i18nKey="note.publication.bundledOlder" count={stale.length} values={{ times: olderText(stale[0].at, lastWriteAt ?? null) }} components={{ names: <>{names}</> }} />
        ) : (
          <Trans i18nKey="note.publication.bundled" components={{ names: <>{names}</> }} />
        )}
      </span>
    </section>
  );
}

/** Asks before a link is withdrawn: here and in the Published window. */
export function ConfirmWithdraw({ busy, onKeep, onWithdraw }: { busy: boolean; onKeep(): void; onWithdraw(): void }) {
  const { t } = useTranslation();
  const dialog = useDialog<HTMLDivElement>(onKeep);
  const id = useId();
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center">
      <div
        ref={dialog}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className="flex w-full max-w-sm flex-col gap-4 rounded-[14px] border border-line bg-surface-2 p-5"
      >
        <p id={`${id}-title`} className="text-text-body">
          {t("note.publication.withdraw")}
        </p>
        <div className="flex gap-3">
          <button type="button" data-autofocus onClick={onKeep} className={`${secondaryButtonClass} flex-1`}>
            {t("note.publication.keep")}
          </button>
          <button type="button" disabled={busy} onClick={onWithdraw} className={`${primaryButtonClass} flex-1`}>
            {t("note.publication.unpublish")}
          </button>
        </div>
      </div>
    </div>
  );
}
