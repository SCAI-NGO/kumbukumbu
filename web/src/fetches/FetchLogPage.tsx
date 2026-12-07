// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useParams, useSearchParams } from "react-router-dom";
import { errorText } from "../api/error-text";
import { sizeText, timeText } from "../components/Sheet";
import { vaultOf } from "../api/paths";
import { goneVault, useDiscreet, useGoneWithVaults } from "../discreet/state";
import { secondaryButtonClass } from "../components/form";
import type { Tone } from "../components/list/items";
import { StatusPill } from "../components/list/ListRow";
import { Chip } from "../flags/FlagChips";
import { formatLocale } from "../i18n/i18n";
import NeedsConnection from "../offline/NeedsConnection";
import { useCloseWindow, useInWindow } from "../windows/context";
import WindowFrame from "../windows/WindowFrame";
import { defaultPeriod, periodOf, periods, useFetchLog, type FetchEntry, type FetchSummary, type Period } from "./api";

// In the browser's time zone, as Who wrote what has its times: a log of up to 90 days names the day.
const shortTime = (iso: string) =>
  `${new Date(iso).toLocaleDateString(formatLocale(), { day: "numeric", month: "short" })} ${new Date(iso).toLocaleTimeString(formatLocale(), { hour: "2-digit", minute: "2-digit" })}`;

const th = "border-b border-line px-2 py-1.5 text-left font-mono text-[0.6875rem] font-normal tracking-[0.08em] whitespace-nowrap text-muted uppercase";
const td = "border-b border-line px-2 py-1.5 align-top";
const caption = "pb-1 text-left text-[0.9375rem] font-bold text-text";

const summaryColumns = ["fetches", "person", "app", "source", "last"] as const;
const entryColumns = ["time", "person", "app", "source", "status", "size", "target"] as const;

/**
 * `/fetches/:vault`, a light window over the notes: the vault's fetch log as `curl log` gives it (named sources and curl
 * design §6.3), a summary and the entries over 1, 7 or 90 days (`?days=`), 200 at a time with "Show older fetches". The server
 * decides what the person sees of it: the owner and maintainers every entry, a member her own; shown as it comes.
 * `/fetches` alone is "Fetch log, all vaults": her own fetches of every vault and none, the one view of those without a
 * vault (audit 0.8.0, D3).
 */
export default function FetchLogPage() {
  const { t } = useTranslation();
  const { vault } = useParams();
  // Its address names a vault: it goes with the vault, which the location behind has already left.
  const gone = useGoneWithVaults(vault === undefined ? null : `/${vault}`);
  const close = useCloseWindow();
  useEffect(() => {
    if (gone) close();
  }, [gone, close]);

  if (gone) return <></>;
  return (
    <WindowFrame kind="navigated" robust={false} title={vault === undefined ? t("fetches.titleAll") : t("fetches.title")} heading={vault}>
      <div className="px-3 py-3 lg:px-4">
        <FetchLog vault={vault ?? null} />
      </div>
    </WindowFrame>
  );
}

/** The log itself, of a vault or (null) of every vault and none: the History hub's Fetch log tab is this too. */
export function FetchLog({ vault }: { vault: string | null }) {
  const { t } = useTranslation();
  // The period in the address (`?days=90`), so a reload, Back or a shared link keeps it; the default left out.
  const [params, setParams] = useSearchParams();
  const days = periodOf(params.get("days"));
  // Inside a window every move replaces its one history entry.
  const inWindow = useInWindow();
  const setDays = (next: Period) =>
    setParams(
      (current) => {
        const changed = new URLSearchParams(current);
        if (next === defaultPeriod) changed.delete("days");
        else changed.set("days", String(next));
        return changed;
      },
      { replace: inWindow },
    );
  const log = useFetchLog(vault, days);
  const labelId = useId();
  // Her own view spans vaults: one this tab hides again takes its rows with it.
  const goneSet = useDiscreet((s) => s.gone);
  const names = useDiscreet((s) => s.names);
  const hidden = (path: string | null | undefined) => !!path && goneVault({ gone: goneSet, names }, vaultOf(path));
  return (
    <NeedsConnection sentence={t("fetches.needsConnection")}>
      <div className="flex flex-col gap-5">
        {/* As chips, one chosen at a time (UX package spec §4). */}
        <div role="group" aria-labelledby={labelId} className="flex flex-wrap items-center gap-x-1">
          <span id={labelId} className="mr-2 font-mono text-xs tracking-[0.08em] text-muted uppercase">
            {t("fetches.period")}
          </span>
          {periods.map((p) => (
            <Chip key={p} pressed={days === p} onClick={() => setDays(p)}>
              {t("fetches.days", { count: p, n: p.toLocaleString(formatLocale()) })}
            </Chip>
          ))}
        </div>
        {log.isPending && <p className="text-sm text-muted">{t("fetches.loading")}</p>}
        {log.isError && <p className="text-text">{errorText(log.error)}</p>}
        {log.data && !log.isError && (
          <Log
            days={Number(log.data.pages[0].days)}
            summary={log.data.pages[0].summary.filter((r) => !hidden(r.source))}
            entries={log.data.pages.flatMap((p) => p.entries).filter((e) => !hidden(e.source) && !hidden(e.target))}
            older={log.hasNextPage ? () => void log.fetchNextPage() : undefined}
            loading={log.isFetchingNextPage}
          />
        )}
      </div>
    </NeedsConnection>
  );
}

function Log({
  days,
  summary,
  entries,
  older,
  loading,
}: {
  days: number;
  summary: FetchSummary[];
  entries: FetchEntry[];
  older?: () => void;
  loading: boolean;
}) {
  const { t } = useTranslation();
  if (entries.length === 0 && summary.length === 0) return <p className="text-text-body">{t("fetches.none", { count: days, n: days.toLocaleString(formatLocale()) })}</p>;
  return (
    <>
      <Scroll>
        <table className="w-full border-separate border-spacing-0 text-sm text-text-body">
          <caption className={caption}>{t("fetches.summaryCaption")}</caption>
          <thead>
            <tr>
              {summaryColumns.map((h) => (
                <th key={h} scope="col" className={th}>
                  {t(`fetches.columns.${h}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {summary.map((row, i) => (
              <SummaryRow key={i} row={row} />
            ))}
          </tbody>
        </table>
      </Scroll>
      <Scroll>
        <table className="w-full border-separate border-spacing-0 text-sm text-text-body">
          <caption className={caption}>{t("fetches.entriesCaption")}</caption>
          <thead>
            <tr>
              {entryColumns.map((h) => (
                <th key={h} scope="col" className={th}>
                  {t(`fetches.columns.${h}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {entries.map((entry, i) => (
              <EntryRow key={i} entry={entry} />
            ))}
          </tbody>
        </table>
      </Scroll>
      {older && (
        <button type="button" onClick={older} disabled={loading} className={`${secondaryButtonClass} self-start`}>
          {t("fetches.older")}
        </button>
      )}
    </>
  );
}

/** A table wider than the phone scrolls on its own, not the window. */
const Scroll = ({ children }: { children: ReactNode }) => <div className="overflow-x-auto">{children}</div>;

function SummaryRow({ row }: { row: FetchSummary }) {
  const { t } = useTranslation();
  return (
    <tr>
      <td className={`${td} text-right tabular-nums`}>{Number(row.count).toLocaleString(formatLocale())}</td>
      <td className={td}>{row.person}</td>
      <td className={td}>{row.app}</td>
      <td className={`${td} font-mono break-all`}>{row.source ?? <span className="font-sans">{t("fetches.urlAsIs")}</span>}</td>
      <td className={td}>
        <When iso={row.last} />
      </td>
    </tr>
  );
}

/** A fetch's status as a pill: an answer in the 200s green, a refusal of the rules red, any other answer amber. */
const statusTone = (status: string): Tone => (/^2\d\d$/.test(status) ? "ok" : status === "not_allowed" || status === "not_permitted" ? "danger" : "warn");

function EntryRow({ entry }: { entry: FetchEntry }) {
  return (
    <tr>
      <th scope="row" className={`${td} text-left font-normal`}>
        <When iso={entry.at} />
      </th>
      <td className={td}>{entry.person}</td>
      <td className={td}>{entry.app}</td>
      {/* Without a source, the URL's host and path: the server never keeps its query string. */}
      <td className={`${td} font-mono break-all`}>{entry.source ?? `${entry.host}${entry.path}`}</td>
      <td className={td}>
        <StatusPill label={entry.status} tone={statusTone(entry.status)} />
        {/* Refusals past a few an hour are counted in one entry. */}
        {Number(entry.tries) > 1 && <span className="font-sans"> ×{Number(entry.tries)}</span>}
      </td>
      <td className={`${td} text-right whitespace-nowrap tabular-nums`}>{sizeText(Number(entry.bytes))}</td>
      <td className={`${td} font-mono break-all`}>{entry.target ?? <None />}</td>
    </tr>
  );
}

/** A time shown short, the full one on hover and for screen readers. */
function When({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} title={timeText(iso)} className="whitespace-nowrap">
      <span aria-hidden="true">{shortTime(iso)}</span>
      <span className="sr-only">{timeText(iso)}</span>
    </time>
  );
}

/** An empty cell, read as "none" rather than "dash". */
function None() {
  const { t } = useTranslation();
  return (
    <>
      <span aria-hidden="true">—</span>
      <span className="sr-only">{t("fetches.noneCell")}</span>
    </>
  );
}
