// SPDX-License-Identifier: AGPL-3.0-or-later
// Read mode's Update from source (update tables from source spec §5.1): the line below a table that names a named
// source. What is missing to run it is said, with the link that fixes it (ADR 0060's way in); pressed, the server fetches
// the source with her sites and keys, the rows go into the table, and the note is written once at its version.
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { HttpError } from "../../api/client";
import { errorText } from "../../api/error-text";
import { fetchSourceBody, useTableSource } from "../../api/fetchSites";
import { useSaveNote, type NoteView } from "../../api/notes";
import { noteUrl, vaultOf } from "../../api/paths";
import { afterEntryWrite, editorSettled } from "../../calendar/api";
import { useNoteQuery } from "../../queries/noteQuery";
import { useCurlEnabled } from "../../routes/MayFetch";
import { formatLocale } from "../../i18n/i18n";
import { blockText, tableBlocks, withPrefix } from "./blockAt";
import { recalculated } from "./recalculate";
import { parseTable, serialiseTable } from "./tableModel";
import { rowsFromBody, updatedTable } from "./tableSource";
import type { SourceRef } from "./tableSettings";

/** The source note's path in the app's form (`/Work/Sources/heating.md`), from the table's vault and the path in it; null for one that leaves it. */
export function sourcePath(vault: string, note: string): string | null {
  if (!note.startsWith("/") || note.split("/").some((s) => s === "." || s === "..")) return null;
  return `/${vault}${note}`;
}

/** The table's parameter values as the server takes them, `name=value`. */
export const paramsOf = (ref: SourceRef) => ref.params.map(([n, v]) => `${n}=${v}`);

/** The settings' link that allows a host, filled in (named sources spec §6.2). */
export const allowLink = (host: string) => `/settings/fetching?${new URLSearchParams({ add: host })}`;

/** The confirmation of a source another member last changed (audit 0.8.0, D5). */
export const confirmLink = (path: string) => `/settings/fetching?${new URLSearchParams({ confirm: path })}`;

/** The table at `offset` in the note shown, and what it names: the block, the table and the source; null where there is none. */
function tableAt(content: string, offset: number) {
  const block = tableBlocks(content).find((b) => b.start <= offset && offset < b.end);
  if (!block) return null;
  const table = parseTable(blockText(content, block));
  return table.source ? { block, table, source: table.source } : null;
}

const linkClass = "text-accent-text underline";

export default function TableSourceLine({ offset }: { offset: number }) {
  const { t } = useTranslation();
  const nq = useNoteQuery();
  const curl = useCurlEnabled();
  const queryClient = useQueryClient();
  const describedBy = useId();
  const [status, setStatus] = useState<{ text: string; link?: { to: string; label: string } } | null>(null);
  const [busy, setBusy] = useState(false);
  const path = nq?.path ?? "";
  const save = useSaveNote(path);
  const found = nq ? tableAt(nq.content, nq.bodyStart + offset) : null;
  const note = found ? sourcePath(vaultOf(path), found.source.note) : null;
  const params = found ? paramsOf(found.source) : [];
  const view = useTableSource(curl && nq?.onWriteAt ? note : null, params);
  if (!nq || !found || !curl || !nq.onWriteAt) return null;

  // What stands in the way, with the link that fixes it; null when Update can run.
  const blocked = ((): { text: string; link?: { to: string; label: string } } | null => {
    if (!note) return { text: t("blocks.source.outside", { path: found.source.note }) };
    if (view.isPending) return { text: t("blocks.source.looking") };
    if (view.isError) {
      return view.error instanceof HttpError && view.error.status === 404
        ? { text: t("blocks.source.missing", { path: note }) }
        : { text: errorText(view.error) };
    }
    const v = view.data;
    if (v.problems.length) return { text: t("blocks.source.problems", { problems: v.problems.join(" ") }), link: { to: noteUrl(v.path), label: t("blocks.source.openSource") } };
    if (v.byOther && !v.confirmed) return { text: t("blocks.source.byOther"), link: { to: confirmLink(v.path), label: t("blocks.source.lookFirst") } };
    if (!v.site && v.host) return { text: t("blocks.source.notAllowed", { host: v.host }), link: { to: allowLink(v.host), label: t("blocks.source.allow", { host: v.host }) } };
    return null;
  })();

  const update = async () => {
    if (!view.data || !note) return;
    setBusy(true);
    setStatus({ text: t("blocks.source.updating") });
    try {
      const { body, contentType } = await fetchSourceBody(note, view.data.version, params);
      const read = rowsFromBody(body, null, contentType);
      if ("error" in read) return setStatus({ text: t("blocks.source.notUpdated", { error: read.error }) });
      if (!(await editorSettled(path))) return setStatus({ text: t("blocks.source.changed") });
      const latest = queryClient.getQueryData<NoteView>(["note", path]);
      if (!latest || latest.content !== nq.content) return setStatus({ text: t("blocks.source.changed") });
      const at = tableAt(latest.content, nq.bodyStart + offset);
      if (!at) return setStatus({ text: t("blocks.source.changed") });
      const text = withPrefix(serialiseTable(updatedTable(at.table, read.rows)), at.block.prefix);
      const next = recalculated(latest.content.slice(0, at.block.start) + text + latest.content.slice(at.block.end));
      if (next === latest.content) return setStatus({ text: t("blocks.source.upToDate") });
      const saved = await save.mutateAsync({ content: next, version: latest.version });
      if ("conflict" in saved) return setStatus({ text: t("blocks.source.changed") });
      void afterEntryWrite(queryClient, vaultOf(path), path);
      setStatus({ text: t("blocks.source.updated", { count: read.rows.length - 1, n: (read.rows.length - 1).toLocaleString(formatLocale()) }) });
    } catch (err) {
      const code = err instanceof HttpError ? err.code : undefined;
      // A refusal that settings fix: the view asks again, and shows its link.
      if (code === "not_allowed" || code === "unconfirmed" || (err instanceof HttpError && err.status === 409)) void view.refetch();
      setStatus({ text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  const shown = status ?? blocked;
  const url = view.data?.bound ?? view.data?.url ?? undefined;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
      <button
        type="button"
        disabled={blocked !== null || busy}
        onClick={() => void update()}
        title={url}
        aria-describedby={describedBy}
        className="flex min-h-8 items-center gap-1.5 rounded-[8px] px-2 text-muted hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60 disabled:hover:bg-transparent"
      >
        <RefreshCw size={15} strokeWidth={1.9} aria-hidden className={busy ? "animate-spin motion-reduce:animate-none" : undefined} />
        {t("blocks.source.update")}
      </button>
      <span id={describedBy} className="sr-only">
        {url ? t("blocks.source.fetches", { url }) : ""}
      </span>
      {view.data?.host && <span>{t("blocks.source.from", { host: view.data.host })}</span>}
      <span aria-live="polite">
        {shown && (
          <>
            {shown.text}
            {shown.link && (
              <>
                {" "}
                <Link to={shown.link.to} className={linkClass}>
                  {shown.link.label}
                </Link>
              </>
            )}
          </>
        )}
      </span>
    </div>
  );
}
