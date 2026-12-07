// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import { boardUrl, vaultOf } from "../api/paths";
import { useNoteHref } from "../shell/openInPane";
import type { CouldntReadView } from "./api";
import { cameFromHere, withCameFrom } from "./backLink";
import DateDialog, { readableFields } from "./DateDialog";

/** "`when: tomorrow` – I need a date like 2026-11-20", the value as code. */
function Plain({ text }: { text: string }) {
  return (
    <>
      {text.split("`").map((part, i) =>
        i % 2 === 1 ? (
          <code key={i} className="rounded-[4px] bg-surface-2 px-1 font-mono text-[0.8125rem] text-text">
            {part}
          </code>
        ) : (
          part
        ),
      )}
    </>
  );
}

/** A board's card: a note directly in `/<vault>/Board/`. Its date is the board's, put right there, not in the date dialog. */
export const onBoard = (path: string) => /^\/[^/]+\/Board\/[^/]+$/.test(path);

const actionClass = "flex min-h-12 flex-none items-center rounded-[10px] px-3 font-medium text-accent-text focus-visible:outline-2 focus-visible:outline-accent";

/**
 * Dates I couldn't read (spec §7.12): each note with what is wrong in plain words and, for one who may write, Fix…,
 * which opens the date dialog with what could be read; a card's, Open the board instead, as its date is the board's. The
 * note's title opens it. What's on links here,
 * `#couldnt-read`. Left out when every date could be read.
 */
export default function CouldntRead({ notes, canWrite }: { notes: CouldntReadView[]; canWrite: boolean }) {
  const { t } = useTranslation();
  const noteHref = useNoteHref();
  const [fixing, setFixing] = useState<CouldntReadView | null>(null);
  const location = useLocation();
  if (notes.length === 0) return null;
  return (
    <section id="couldnt-read" aria-labelledby="couldnt-read-heading" className="mx-auto mt-8 flex max-w-3xl flex-col gap-2">
      <h2 id="couldnt-read-heading" className="text-[0.9375rem] font-bold text-text">
        {t("calendar.couldntRead.heading")}
      </h2>
      <ul className="flex flex-col gap-1">
        {notes.map((note) => (
          <li key={note.path} className="flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1 rounded-[10px] bg-surface px-3 py-1.5 text-sm text-text-body">
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <Link to={noteHref(note.path)} state={withCameFrom(undefined, cameFromHere(location))} className="inline-flex min-h-12 items-center font-medium text-text hover:underline focus-visible:outline-2 focus-visible:outline-accent">
                {note.title}
              </Link>
              {" — "}
              <Plain text={note.plain} />
            </span>
            {onBoard(note.path) ? (
              <Link to={boardUrl(vaultOf(note.path))} aria-label={t("calendar.couldntRead.openBoardFor", { title: note.title })} className={actionClass}>
                {t("calendar.openBoard")}
              </Link>
            ) : (
              canWrite && (
                <button type="button" aria-label={t("calendar.couldntRead.fixFor", { title: note.title })} onClick={() => setFixing(note)} className={actionClass}>
                  {t("calendar.fix")}
                </button>
              )
            )}
          </li>
        ))}
      </ul>
      {fixing && <DateDialog path={fixing.path} initial={readableFields(fixing)} onClose={() => setFixing(null)} />}
    </section>
  );
}
