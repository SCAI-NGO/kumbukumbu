// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNote } from "../api/notes";
import { errorText } from "../api/error-text";
import { noteUrl } from "../api/paths";
import ParamForm from "../queries/ParamForm";
import { readQuery } from "../queries/noteQuery";
import { argOf, missingParam, searchOfArgs } from "../queries/params";
import type { ListedQuery } from "../queries/queryList";
import { engineCheck } from "../queries/useQueryArgs";

/**
 * The palette's small form for a query that asks for something (5.7, Q2): the query note's form, read from the note
 * as its view reads it; Enter or Run opens the note with the arguments in its address. The palette runs nothing itself.
 */
export default function QueryRunForm({ query, onRun }: { query: ListedQuery; onRun(url: string): void }) {
  const { t } = useTranslation();
  const note = useNote(query.path);
  const params = useMemo(() => (note.data ? readQuery(query.path, note.data.content).params : null), [note.data, query.path]);
  const [values, setValues] = useState<Record<string, string[]>>({});
  const [tried, setTried] = useState(false);
  if (note.isError) return <p className="px-3 py-2.5 text-sm text-muted">{errorText(note.error)}</p>;
  if (params === null) return <p className="px-3 py-2.5 text-sm text-muted">{t("palette.runForm.loading")}</p>;

  const errors = Object.fromEntries(params.map((p) => [p.name, tried || (argOf(values, p.name)).length > 0 ? engineCheck(p, argOf(values, p.name)) : null]));
  const missing = missingParam(params, values);
  const run = () => {
    setTried(true);
    if (missing !== null || params.some((p) => engineCheck(p, argOf(values, p.name)) !== null)) return;
    const search = searchOfArgs(params, values, new URLSearchParams()).toString();
    onRun(`${noteUrl(query.path)}${search ? `?${search}` : ""}`);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    // Enter in a chip field adds a chip; anywhere else it runs.
    if (e.key !== "Enter" || e.nativeEvent.isComposing || (e.target as HTMLElement).closest("[data-chip-input]")) return;
    e.preventDefault();
    run();
  };
  return (
    <section aria-label={t("palette.runForm.label", { title: query.title })} onKeyDown={onKeyDown} className="flex flex-col gap-1 px-3 py-2">
      <h3 className="text-[0.9375rem] font-semibold text-text">{query.title}</h3>
      <ParamForm
        params={params}
        values={values}
        errors={errors}
        highlight={tried ? missing : null}
        onChange={(name, v) => setValues((all) => ({ ...all, [name]: v }))}
        onLeave={() => {}}
      />
      {tried && missing !== null && <p className="text-sm text-warning">{t("palette.runForm.missing", { name: missing })}</p>}
      <button type="button" onClick={run} className="min-h-10 self-start rounded-[8px] bg-accent px-4 font-medium text-on-accent focus-visible:outline-2 focus-visible:outline-accent">
        {t("palette.runForm.run")}
      </button>
    </section>
  );
}
