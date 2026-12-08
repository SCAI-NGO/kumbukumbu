// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueryClient } from "@tanstack/react-query";
import { ChartColumn } from "lucide-react";
import { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useVersionPoll } from "../../api/history";
import { useNote } from "../../api/notes";
import { titleOf, viewUrl } from "../../api/paths";
import { useErrorTextFor } from "../../discreet/errorText";
import { useNoteHref } from "../../shell/openInPane";
import { useInWindow } from "../../windows/context";
import { guessCsvChart, plotOf, type Plot } from "./chartData";
import { csvTable, embeddedChart, eventRowsOf, ownChart } from "./chartBlock";
import { inVault, vaultOf } from "../../api/paths";
import { useFileText } from "../../attachments/TextFile";
import { withChart } from "./tableModel";
import { describePlot, renderChart } from "./chartSvg";
import { ChartData } from "./ChartView";

/**
 * An embedded chart (ADR 0091): the table `![[Sales#^q3]]` names, drawn as the `kumbu:chart` comment above the embed
 * says (`settings`, its lines as JSON) or as the table's own chart, in the app's embed card with "↳ Sales › ^q3" as its
 * way to the table. The note is read with the reader's own rights, so a table they may not read shows only why; it is
 * read again when it changes elsewhere, and the chart with it. `own`: the table is the shown note's own.
 */
export default function ChartEmbed({ path, block, settings, own }: { path: string; block: string | null; settings: string; own: boolean }) {
  const { t } = useTranslation();
  const note = useNote(path);
  const errorFor = useErrorTextFor(path);
  const noteHref = useNoteHref();
  const inWindow = useInWindow();
  const queryClient = useQueryClient();
  // Every change of the table's note, from anywhere, draws the chart anew: a picture, not text under the reader's eye.
  // The note shown is read again as its view decides, and the chart with it.
  const poll = useVersionPoll(path, note.data !== undefined && !own);
  const shown = note.data;
  const newer = !own && poll.data && shown && poll.data.path === path && poll.data.version !== shown.version && Date.parse(poll.data.lastWriteAt) > Date.parse(shown.lastWriteAt);
  useEffect(() => {
    if (newer) void queryClient.invalidateQueries({ queryKey: ["note", path], exact: true });
  }, [newer, path, queryClient]);

  const found = useMemo(() => {
    if (!shown || block === null) return null;
    return embeddedChart(shown.content, block, ownChart(linesOf(settings)));
  }, [shown, block, settings]);
  const plot = found?.kind === "chart" ? plotOf(found.table, { eventRows: found.eventRows }) : null;

  const title = block !== null ? `${titleOf(path)} › ^${block}` : titleOf(path);
  return (
    <section aria-label={t("note.view.chart.label", { title })} className="k-embed my-3 rounded-[10px] border border-line border-l-[3px] border-l-accent/60 bg-surface px-3.5 pt-1 pb-3">
      <Link
        to={noteHref(path)}
        replace={inWindow}
        data-note-path={path}
        state={block !== null ? { block } : undefined}
        className="-mx-1 flex min-h-11 items-center gap-1.5 rounded-[6px] px-1 font-mono text-[0.75em] text-accent-text focus-visible:outline-2 focus-visible:outline-accent"
      >
        <ChartColumn size={14} aria-hidden className="flex-none" />
        <span className="truncate">{title}</span>
        <span className="sr-only">{t("note.view.chart.open")}</span>
      </Link>
      {note.isPending && <p data-print-pending="" className="text-sm text-muted">{t("note.view.loading")}</p>}
      {note.isError && <p className="text-sm text-muted">{errorFor(note.error)}</p>}
      {shown && block === null && <p className="text-sm text-muted">{t("note.view.chart.noId", { note: titleOf(path) })}</p>}
      {found?.kind === "noTable" && <p className="text-sm text-muted">{t("note.view.chart.noTable", { note: titleOf(path), block: block ?? "" })}</p>}
      {plot && <ChartPicture plot={plot} />}
    </section>
  );
}

/** A chart comment's lines, as our own remark plugin hands them on (JSON). */
function linesOf(settings: string): string[] {
  try {
    const parsed: unknown = JSON.parse(settings);
    if (Array.isArray(parsed)) return parsed.filter((l): l is string => typeof l === "string");
  } catch {
    // Written by our own remark plugin: never in practice.
  }
  return [];
}

/** A plot drawn, its data folded above it; or why it draws nothing. */
export function ChartPicture({ plot }: { plot: Plot }) {
  const { t } = useTranslation();
  const locale = navigator.language || "en";
  const svg = useMemo(() => (plot.empty ? null : renderChart(plot, { locale })), [plot, locale]);
  if (plot.empty || !svg) return <p className="text-sm text-muted">{plot.empty?.reason}</p>;
  return (
    <>
      <ChartData plot={plot} locale={locale} />
      {/* The SVG is our own text, every text in it escaped (chartSvg); the wrapper is the picture for a screen reader. */}
      <div
        role="img"
        aria-label={plot.title || t(`blocks.chart.typeNames.${plot.type}`)}
        aria-description={describePlot(plot)}
        className="w-full max-w-[45rem] overflow-hidden rounded-[8px] border border-line [&>svg]:h-auto [&>svg]:w-full"
        dangerouslySetInnerHTML={{ __html: svg.replace(' role="img"', ' aria-hidden="true"') }}
      />
    </>
  );
}

/** The largest CSV file a chart reads: past it, a file is for a filter to reduce, not for the browser to draw. */
export const MAX_CSV_CHART = 20 * 1024 * 1024;

/**
 * A chart of a CSV or TSV file (ADR 0112): `<!-- kumbu:chart -->` above `![[runs/xc001.csv]]` draws the file as above a
 * table's embed, every record of it, read with the reader's rights. Events from a table (`events from`) are the note's
 * that holds the comment, `note`. The card's way in opens the file.
 */
export function CsvChartEmbed({ path, settings, note }: { path: string; settings: string; note: string }) {
  const { t } = useTranslation();
  const file = useFileText(vaultOf(path), inVault(path));
  const holder = useNote(note);
  const content = holder.data?.content;
  const plot = useMemo(() => {
    if (typeof file !== "object" || file === null || file.text.length > MAX_CSV_CHART) return null;
    const table = csvTable(file.text, path);
    if (!table) return null;
    const own = ownChart(linesOf(settings));
    const drawn = own ? withChart(table, own) : guessCsvChart(table);
    return plotOf(drawn, { eventRows: eventRowsOf(content ?? "", drawn.chart?.eventsFrom) });
  }, [file, path, settings, content]);
  const title = titleOf(path);
  return (
    <section aria-label={t("note.view.chart.label", { title })} className="k-embed my-3 rounded-[10px] border border-line border-l-[3px] border-l-accent/60 bg-surface px-3.5 pt-1 pb-3">
      <Link to={viewUrl(path)} className="-mx-1 flex min-h-11 items-center gap-1.5 rounded-[6px] px-1 font-mono text-[0.75em] text-accent-text focus-visible:outline-2 focus-visible:outline-accent">
        <ChartColumn size={14} aria-hidden className="flex-none" />
        <span className="truncate">{title}</span>
        <span className="sr-only">{t("blocks.chart.marks.openFile")}</span>
      </Link>
      {file === null && <p data-print-pending="" className="text-sm text-muted">{t("note.view.loading")}</p>}
      {(file === "failed" || file === "binary") && <p className="text-sm text-muted">{t("attachments.couldntRead")}</p>}
      {typeof file === "object" && file !== null && file.text.length > MAX_CSV_CHART && <p className="text-sm text-muted">{t("blocks.chart.marks.tooLarge", { max: "20 MB" })}</p>}
      {typeof file === "object" && file !== null && file.text.length <= MAX_CSV_CHART && !plot && <p className="text-sm text-muted">{t("attachments.csv.empty")}</p>}
      {plot && <ChartPicture plot={plot} />}
    </section>
  );
}
