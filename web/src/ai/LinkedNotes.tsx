// SPDX-License-Identifier: AGPL-3.0-or-later
// The studio's choice of linked notes (deepened AI actions spec §3): off until switched on, per run, and never remembered.
// The list says what goes out before anything does; the server resolves and checks every note again.
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../api/error-text";
import { useNote } from "../api/notes";
import { inVault } from "../api/paths";
import { FormError } from "../components/form";
import { formatLocale } from "../i18n/i18n";
import { useLinks, type AiLinkedNote, type AiLinks, type LinkRef } from "./api";

type Row = AiLinkedNote & { /** Whether it goes out. */ out: boolean; /** Ticked, but over the limit. */ over: boolean };

/** The notes that go out: in the order of the note's text, but for the unticked, as many as the limits take. */
export function rowsOf({ notes, maxNotes, maxCharacters }: AiLinks, without: ReadonlySet<string>): Row[] {
  let count = 0;
  let size = 0;
  return notes.map((note) => {
    if (note.leftOut !== null || note.version === null || without.has(note.path)) return { ...note, out: false, over: false };
    const out = count < maxNotes && size + note.size <= maxCharacters;
    if (out) {
      count++;
      size += note.size;
    }
    return { ...note, out, over: !out };
  });
}

/** What was chosen for the note at `path`; `links` is null while the list isn't there, and then nothing may run. */
export function useLinkedNotes(path: string, offered: boolean) {
  const version = useNote(path, { cached: true }).data?.version;
  const [on, setOn] = useState(false);
  const [without, setWithout] = useState<ReadonlySet<string>>(new Set());
  const asked = offered && on;
  const list = useLinks(path, version, asked);
  // While it is read again, it isn't there: nothing goes out that was only just added to it.
  const rows = asked && list.data && !list.isFetching ? rowsOf(list.data, without) : null;
  const links: LinkRef[] | null = !asked ? [] : (rows?.filter((r) => r.out).map((r) => ({ path: r.path, version: r.version! })) ?? null);
  const toggle = (note: string) =>
    setWithout((now) => {
      const next = new Set(now);
      if (!next.delete(note)) next.add(note);
      return next;
    });
  return { on, setOn, toggle, rows, links, limits: list.data, error: asked ? list.error : null };
}

export function LinkedNotes({ chosen }: { chosen: ReturnType<typeof useLinkedNotes> }) {
  const { t } = useTranslation();
  const id = useId();
  const { on, setOn, toggle, rows, limits, error } = chosen;
  const number = (n: number) => n.toLocaleString(formatLocale());
  const out = rows?.filter((r) => r.out) ?? [];
  return (
    <div className="flex flex-col gap-1.5">
      <label className="flex min-h-11 items-center gap-3 text-text">
        <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} aria-describedby={`${id}-hint`} className="size-5 shrink-0 accent-accent" />
        {t("ai.links.with")}
      </label>
      <p id={`${id}-hint`} className="text-sm text-muted">
        {t("ai.links.hint")}
      </p>
      {on && !rows && !error && <p role="status" className="text-sm text-text-body">{t("ai.links.reading")}</p>}
      {on && error && <FormError>{errorText(error)}</FormError>}
      {rows?.length === 0 && <p className="text-sm text-text-body">{t("ai.links.none")}</p>}
      {rows && limits && rows.length > 0 && (
        <>
          <ul aria-label={t("ai.links.list")} className="flex max-h-80 flex-col overflow-y-auto rounded-[12px] border border-line px-3 py-1">
            {rows.map((r) => {
              const why = r.leftOut === "not-for-ai" ? t("ai.links.notForAi") : r.leftOut ? t("ai.links.ambiguous") : r.over ? t("ai.links.over") : null;
              return (
                <li key={`${r.leftOut} ${r.path}`}>
                  <label className="flex min-h-11 items-center gap-3 py-1">
                    <input type="checkbox" checked={r.out} disabled={r.leftOut !== null || r.over} onChange={() => toggle(r.path)} className="size-5 shrink-0 accent-accent" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className={`break-words ${r.out ? "text-text" : "text-muted"}`}>{r.version === null ? r.path : inVault(r.path)}</span>
                      <span className="text-[0.8125rem] text-muted">{[r.version !== null && t("ai.links.chars", { chars: number(r.size) }), why].filter(Boolean).join(" · ")}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <p role="status" className="text-sm text-text-body">
            {t("ai.links.sum", { notes: out.length, maxNotes: limits.maxNotes, chars: number(out.reduce((sum, r) => sum + r.size, 0)), maxChars: number(limits.maxCharacters) })}
          </p>
        </>
      )}
    </div>
  );
}
