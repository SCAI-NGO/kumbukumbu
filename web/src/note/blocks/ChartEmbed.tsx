// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueryClient } from "@tanstack/react-query";
import { ChartColumn } from "lucide-react";
import { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useVersionPoll } from "../../api/history";
import { useNote } from "../../api/notes";
import { titleOf } from "../../api/paths";
import { useErrorTextFor } from "../../discreet/errorText";
import { useNoteHref } from "../../shell/openInPane";
import { useInWindow } from "../../windows/context";
import { plotOf } from "./chartData";
import { embeddedChart, ownChart } from "./chartBlock";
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

  const locale = navigator.language || "en";
  const found = useMemo(() => {
    if (!shown || block === null) return null;
    let lines: string[] = [];
    try {
      const parsed: unknown = JSON.parse(settings);
      if (Array.isArray(parsed)) lines = parsed.filter((l): l is string => typeof l === "string");
    } catch {
      // Written by our own remark plugin: never in practice.
    }
    return embeddedChart(shown.content, block, ownChart(lines));
  }, [shown, block, settings]);
  const plot = found?.kind === "chart" ? plotOf(found.table) : null;
  const svg = plot && !plot.empty ? renderChart(plot, { locale }) : null;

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
      {plot?.empty && <p className="text-sm text-muted">{plot.empty.reason}</p>}
      {plot && svg && (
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
      )}
    </section>
  );
}
