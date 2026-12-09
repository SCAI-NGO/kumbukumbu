// SPDX-License-Identifier: AGPL-3.0-or-later
// From a source… (update tables from source spec §5.2): a named source of the note's vault for the table, or a new one
// made from a URL; picked, it is fetched and its rows fill the grid. The table then names it in its settings.
import { useQueryClient } from "@tanstack/react-query";
import { useId, useMemo, useState, type FormEvent } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { api, call, HttpError } from "../../api/client";
import { errorText } from "../../api/error-text";
import { fetchSourceBody, useVaultFilters, useVaultSources } from "../../api/fetchSites";
import { primaryButtonClass, secondaryButtonClass } from "../../components/form";
import { useDialog } from "../../hooks/useDialog";
import { formatLocale } from "../../i18n/i18n";
import { useFiltersEnabled } from "../../routes/MayFetch";
import SourceFilterFields from "./SourceFilterFields";
import { argsOf, type FilterChoice } from "./sourceFilter";
import { rowsFromBody } from "./tableSource";
import type { SourceRef } from "./tableSettings";
import { allowLink, confirmLink, paramsOf, sourcePath } from "./TableSourceLine";

/** Sources the list shows at once; the filter finds the others. */
const SHOWN = 50;

/** Where a source made from a URL is written, in the note's vault. */
export const SOURCES_FOLDER = "/Sources";

/** A fetch's outcome: the rows, or what stands in the way, with the link that fixes it. */
export type Fetched = { rows: string[][] } | { text: string; link?: { href: string; label: string } };

/**
 * The rows of the source `note` (`/Sources/heating.md`) of `vault` with the table's parameters: what the server says of
 * it first (as Read mode's line does), then its body read as a table.
 */
export async function fetchRows(t: TFunction, vault: string, ref: SourceRef): Promise<Fetched> {
  const path = sourcePath(vault, ref.note);
  if (!path) return { text: t("blocks.source.outside", { path: ref.note }) };
  const params = paramsOf(ref);
  try {
    const view = await call(api.GET("/api/account/fetch-sources", { params: { query: { path, param: params } } }));
    if (view.problems.length) return { text: t("blocks.source.problems", { problems: view.problems.join(" ") }) };
    if (view.byOther && !view.confirmed) return { text: t("blocks.source.byOther"), link: { href: confirmLink(view.path), label: t("blocks.source.lookFirst") } };
    if (!view.site && view.host) return { text: t("blocks.source.notAllowed", { host: view.host }), link: { href: allowLink(view.host), label: t("blocks.source.allow", { host: view.host }) } };
    const { body, contentType } = await fetchSourceBody(path, view.version, params);
    const read = rowsFromBody(body, null, contentType);
    return "error" in read ? { text: read.error } : read;
  } catch (err) {
    if (err instanceof HttpError && err.status === 404 && !err.code) return { text: t("blocks.source.missing", { path }) };
    return { text: errorText(err) };
  }
}

/**
 * A source note's text for a URL: what `curl` needs, the filter it runs with the arguments given (import filters spec
 * §5.4, U1), and a line on where it came from. JSON is YAML, so names, paths and values go in quoted as they are.
 */
export function sourceNote(url: string, filter?: FilterChoice) {
  const lines = ["---", "type: source", `url: ${JSON.stringify(url)}`];
  if (filter) {
    lines.push(`filter: ${JSON.stringify(filter.name)}`);
    if (Object.keys(filter.args).length > 0) lines.push(`filter_args: ${JSON.stringify(filter.args)}`);
  }
  return `${lines.join("\n")}\n---\nA source for tables, made from its URL.\n`;
}

/** A filter as the list shows it beside a source's host: a built-in's name, a vault filter's file name. */
const filterLabel = (name: string) => (name.startsWith("/") ? name.slice(name.lastIndexOf("/") + 1).replace(/\.py$/i, "") : name);

/** A name for a note: no slash, no backslash, not a dot alone. */
const okName = (name: string) => name !== "" && !/[/\\]/.test(name) && name !== "." && name !== "..";

export default function TableSourceDialog({
  vault,
  folder,
  current,
  onFetched,
  onStop,
  onClose,
}: {
  vault: string;
  /** The note's folder, `/Work/plans`: its sources are listed first. */
  folder: string;
  current: SourceRef | null;
  onFetched(ref: SourceRef, rows: string[][]): void;
  onStop(): void;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const titleId = useId();
  const queryClient = useQueryClient();
  const sources = useVaultSources(vault);
  const [filter, setFilter] = useState("");
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Exclude<Fetched, { rows: string[][] }> | null>(null);
  const filtersOn = useFiltersEnabled();
  const filters = useVaultFilters(vault, filtersOn);
  const [chosen, setChosen] = useState("");
  const [args, setArgs] = useState<Record<string, string>>({});

  const inVault = (path: string) => path.slice(vault.length + 1);
  const all = useMemo(() => {
    const listed = sources.data ?? [];
    const near = (p: string) => (p.slice(0, p.lastIndexOf("/")) === folder ? 0 : 1);
    return [...listed].sort((a, b) => near(a.path) - near(b.path) || a.path.localeCompare(b.path));
  }, [sources.data, folder]);
  const found = all.filter((s) => s.path.toLowerCase().includes(filter.trim().toLowerCase()));

  const take = async (note: string) => {
    setBusy(true);
    setOutcome(null);
    const ref = { note, params: current?.note === note ? current.params : [] };
    const fetched = await fetchRows(t, vault, ref);
    setBusy(false);
    if ("rows" in fetched) onFetched(ref, fetched.rows);
    else setOutcome(fetched);
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const given = name.trim().replace(/\.md$/i, "");
    if (!okName(given)) return setOutcome({ text: t("blocks.sourcePicker.badName") });
    let parsed: URL;
    try {
      parsed = new URL(url.trim());
    } catch {
      return setOutcome({ text: t("blocks.sourcePicker.badUrl") });
    }
    if (parsed.protocol !== "https:") return setOutcome({ text: t("blocks.sourcePicker.badUrl") });
    let filter: FilterChoice | undefined;
    const picked = filters.data?.find((f) => f.name === chosen);
    if (picked) {
      const checked = argsOf(picked.params, args);
      if ("missing" in checked) return setOutcome({ text: t("blocks.sourcePicker.argMissing", { name: checked.missing }) });
      if ("notNumber" in checked) return setOutcome({ text: t("blocks.sourcePicker.argNotNumber", { name: checked.notNumber }) });
      filter = { name: picked.name, args: checked.args };
    }
    const note = `${SOURCES_FOLDER}/${given}.md`;
    setBusy(true);
    setOutcome(null);
    try {
      // Without a version the write only creates: a 409 is a note of that name.
      await call(api.PUT("/api/notes/{vault}/{path}", { params: { path: { vault, path: note.slice(1) } }, body: { content: sourceNote(url.trim(), filter) } }));
      void queryClient.invalidateQueries({ queryKey: ["tree", vault] });
      void queryClient.invalidateQueries({ queryKey: ["fetch-sources", vault] });
    } catch (err) {
      setBusy(false);
      return setOutcome({ text: err instanceof HttpError && err.status === 409 ? t("blocks.sourcePicker.exists", { path: note }) : errorText(err) });
    }
    await take(note);
  };

  const field = "h-9 w-full rounded-[8px] border border-line bg-bg px-3 text-[max(1rem,16px)] text-text placeholder:text-dim focus:border-accent focus:outline-none";
  return (
    <div ref={dialog} role="dialog" aria-modal="true" data-inner-dialog="" aria-labelledby={titleId} className="absolute inset-0 z-30 flex flex-col bg-surface">
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-4 py-3">
        <h3 id={titleId} className="font-bold text-text">
          {t("blocks.sourcePicker.title")}
        </h3>
        {current && (
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
            <span>{t("blocks.sourcePicker.current", { path: current.note })}</span>
            <button type="button" onClick={onStop} className="text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent">
              {t("blocks.sourcePicker.stop")}
            </button>
          </p>
        )}
        <section aria-labelledby={`${titleId}-list`} className="flex flex-none flex-col gap-2">
          <h4 id={`${titleId}-list`} className="text-sm font-semibold text-text">
            {t("blocks.sourcePicker.sources", { vault })}
          </h4>
          {sources.isError && <p className="text-sm text-text">{errorText(sources.error)}</p>}
          {sources.isPending && <p className="text-sm text-muted">{t("blocks.vaultCsv.loading")}</p>}
          {sources.data && all.length === 0 && <p className="text-sm text-muted">{t("blocks.sourcePicker.none", { vault })}</p>}
          {all.length > 0 && (
            <>
              <input
                type="search"
                aria-label={t("blocks.vaultCsv.filter")}
                data-autofocus=""
                value={filter}
                placeholder={t("blocks.sourcePicker.filterPlaceholder")}
                onChange={(e) => setFilter(e.target.value)}
                className={field}
              />
              <ul aria-label={t("blocks.sourcePicker.sources", { vault })} className="flex max-h-56 flex-col overflow-auto rounded-[10px] border border-line">
                {found.slice(0, SHOWN).map((s) => (
                  <li key={s.path}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void take(inVault(s.path))}
                      className="flex w-full items-baseline gap-2 px-3 py-1.5 text-left text-sm text-text hover:bg-accent/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
                    >
                      <span className="min-w-0 truncate">{inVault(s.path)}</span>
                      <span className="ml-auto flex-none text-muted">{s.problems.length ? t("blocks.sourcePicker.cantRun") : (s.host ?? "")}</span>
                      {s.filter && !s.problems.length && (
                        <span className="flex-none text-muted">{t("blocks.sourcePicker.filtered", { filter: filterLabel(s.filter) })}</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
              {found.length === 0 && <p className="text-sm text-muted">{t("blocks.sourcePicker.noMatch")}</p>}
              {found.length > SHOWN && <p className="text-sm text-muted">{t("blocks.vaultCsv.more", { n: (found.length - SHOWN).toLocaleString(formatLocale()) })}</p>}
            </>
          )}
        </section>
        <form onSubmit={(e) => void create(e)} aria-labelledby={`${titleId}-new`} className="flex flex-none flex-col gap-2 border-t border-line pt-3">
          <h4 id={`${titleId}-new`} className="text-sm font-semibold text-text">
            {t("blocks.sourcePicker.newTitle")}
          </h4>
          <label className="flex flex-col gap-1 text-sm text-muted">
            {t("blocks.sourcePicker.name")}
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("blocks.sourcePicker.namePlaceholder")} className={field} />
          </label>
          <label className="flex flex-col gap-1 text-sm text-muted">
            {t("blocks.sourcePicker.url")}
            <input
              type="url"
              inputMode="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://" // i18n-ignore: the scheme
              className={`${field} font-mono`}
            />
          </label>
          <p className="text-sm text-muted">{t("blocks.sourcePicker.urlHint", { folder: SOURCES_FOLDER })}</p>
          {filters.data && (
            <SourceFilterFields
              vault={vault}
              filters={filters.data}
              chosen={chosen}
              values={args}
              field={field}
              onChoose={(name) => {
                setChosen(name);
                setArgs({});
              }}
              onValue={(name, value) => setArgs((a) => ({ ...a, [name]: value }))}
            />
          )}
          <div>
            <button type="submit" disabled={busy || name.trim() === "" || url.trim() === ""} className={`${primaryButtonClass} w-auto`}>
              {t("blocks.sourcePicker.create")}
            </button>
          </div>
        </form>
        <p aria-live="polite" className="text-sm text-text">
          {busy && t("blocks.sourcePicker.fetching")}
          {outcome && (
            <>
              {t("blocks.sourcePicker.notFetched", { error: outcome.text })}
              {outcome.link && (
                <>
                  {" "}
                  {/* In a new tab: the table editor stays open with what is in it. */}
                  <a href={outcome.link.href} target="_blank" rel="noreferrer" className="text-accent-text underline">
                    {outcome.link.label}
                  </a>
                </>
              )}
            </>
          )}
        </p>
      </div>
      <div className="flex flex-none justify-end gap-3 border-t border-line px-4 py-3">
        <button type="button" onClick={onClose} className={secondaryButtonClass}>
          {t("common.cancel")}
        </button>
      </div>
    </div>
  );
}
