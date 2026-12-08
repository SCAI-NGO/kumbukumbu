// SPDX-License-Identifier: AGPL-3.0-or-later
import { ChevronRight, FileText, Folder } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { titleOf } from "../api/paths";
import { formatLocale } from "../i18n/i18n";
import { useNoteHref } from "../shell/openInPane";
import { useInWindow } from "../windows/context";
import { useMarkSeen, useWatches, watchPath, type WatchView } from "./api";

const rowClass = "flex min-h-12 items-center gap-2.5 rounded-[10px] px-2 text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent";

/**
 * What's on's "Watched" (ADR 0139): one row per watched note or folder with the count of changes she hasn't seen; a
 * folder's row unfolds to its changed notes, with "Mark all seen". A watch whose note or folder was deleted shows here
 * once, and has ended. Nothing while she watches nothing.
 */
export default function WatchedSection() {
  const { t } = useTranslation();
  const watches = useWatches();
  const list = watches.data?.watches ?? [];
  if (list.length === 0) return null;
  return (
    <section aria-labelledby="watched-title" className="flex flex-col gap-1">
      <h2 id="watched-title" className="px-2 text-[0.8125rem] font-semibold tracking-wide text-muted uppercase">
        {t("watch.title")}
      </h2>
      <ul className="flex flex-col">
        {list.map((w) => (
          <li key={`${w.kind}:${w.vault}/${w.path}`}>{w.kind === "folder" && !w.gone ? <FolderRow watch={w} /> : <NoteRow watch={w} />}</li>
        ))}
      </ul>
    </section>
  );
}

/** "3 changes", or nothing new. */
function Count({ count }: { count: number }) {
  const { t } = useTranslation();
  return count > 0 ? (
    <span className="flex-none rounded-full border border-line bg-surface-2 px-2 py-0.5 text-xs font-semibold tabular-nums">
      {t("watch.changes", { count, n: count.toLocaleString(formatLocale()) })}
    </span>
  ) : (
    <span className="flex-none text-xs text-muted">{t("watch.none")}</span>
  );
}

function NoteLink({ path, children }: { path: string; children: React.ReactNode }) {
  const noteHref = useNoteHref();
  // In What's on's window the note takes the window's place in the history.
  const inWindow = useInWindow();
  return (
    <Link to={noteHref(path)} replace={inWindow} className={rowClass}>
      {children}
    </Link>
  );
}

function NoteRow({ watch }: { watch: WatchView }) {
  const { t } = useTranslation();
  const path = watchPath(watch);
  const name = (
    <>
      {watch.kind === "folder" ? <Folder size={18} aria-hidden className="flex-none text-muted" /> : <FileText size={18} aria-hidden className="flex-none text-muted" />}
      <span className="min-w-0 flex-1 truncate">
        {watch.kind === "folder" ? watch.path.slice(watch.path.lastIndexOf("/") + 1) : titleOf(path)}
        <span className="ml-2 text-xs text-muted">{watch.vault}</span>
      </span>
    </>
  );
  if (watch.gone) {
    return (
      <div className={`${rowClass} hover:bg-transparent`}>
        {name}
        <span className="flex-none text-xs text-muted">{t("watch.gone")}</span>
      </div>
    );
  }
  return (
    <NoteLink path={path}>
      {name}
      <Count count={watch.count} />
    </NoteLink>
  );
}

function FolderRow({ watch }: { watch: WatchView }) {
  const { t } = useTranslation();
  const seen = useMarkSeen();
  const folder = watch.path.slice(watch.path.lastIndexOf("/") + 1);
  const notes = watch.notes ?? [];
  return (
    <details className="group">
      <summary className={`${rowClass} cursor-pointer list-none`}>
        <ChevronRight size={14} aria-hidden className="flex-none text-dim transition-transform group-open:rotate-90" />
        <Folder size={18} aria-hidden className="flex-none text-muted" />
        <span className="min-w-0 flex-1 truncate">
          {folder}
          <span className="ml-2 text-xs text-muted">{watch.vault}</span>
        </span>
        <Count count={watch.count} />
      </summary>
      <div className="flex flex-col pl-6">
        {notes.length > 0 && (
          <ul aria-label={t("watch.notes", { folder })} className="flex flex-col">
            {notes.map((n) => (
              <li key={n.path}>
                <NoteLink path={`/${watch.vault}/${n.path}`}>
                  <FileText size={16} aria-hidden className="flex-none text-muted" />
                  <span className="min-w-0 flex-1 truncate">{titleOf(n.path)}</span>
                  <Count count={n.count} />
                </NoteLink>
              </li>
            ))}
          </ul>
        )}
        {watch.count > 0 && (
          <button
            type="button"
            disabled={seen.isPending}
            onClick={() => seen.mutate(watchPath(watch))}
            className="inline-flex min-h-11 items-center self-start rounded-[8px] px-2 text-sm font-medium text-accent-text hover:underline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40"
          >
            {t("watch.markAllSeen")}
          </button>
        )}
      </div>
    </details>
  );
}
