// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Copy, Download, FolderDown, Plus, Trash2, X } from "lucide-react";
import { useId, useState, type PointerEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../../api/error-text";
import { folderOf, inVault, vaultOf } from "../../api/paths";
import { putFile } from "../../upload/putFile";
import { guessChart, PALETTE, plotOf, type Plot } from "./chartData";
import { blockIdOf, CHART_TYPES, limitOf, limitText, markOf, markText, rangeOf, type Limit, type Mark, type Marks, type YRange } from "./chartSettings";
import { describePlot, renderChart, show as showValue } from "./chartSvg";
import { setChart, setColumnAxis, setColumnChart, type Chart, type Table } from "./tableModel";

/** The chart's size in the editor and in an export; a PNG is drawn at twice it. */
const WIDTH = 720;
const HEIGHT = 420;

const barButton = "flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-sm text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-accent";

/** A file the browser saves. */
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  // In the document: Firefox ignores a click on a link outside it.
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
  }
  // Not in the same tick: Safari can lose the download when the URL goes before it started.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The SVG drawn on a canvas at twice its size, as PNG. */
async function pngOf(svg: string): Promise<Blob> {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [WIDTH * 2, HEIGHT * 2];
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The PNG couldn't be drawn"))), "image/png"));
}

/** The rows the chart's data table lists at most: a picture of 100,000 rows is read, not listed (ADR 0112). */
const DATA_ROWS = 1000;

/** A column's name with its unit, as the data table heads it (ADR 0110). */
const headed = (name: string, unit?: string) => (unit ? `${name} (${unit})` : name);

/** The chart's data as a table, the text alternative to its picture (spec §6). */
function DataTable({ plot, locale }: { plot: Plot; locale: string }) {
  const { t } = useTranslation();
  const show = (v: number | null, format: string) => (v === null ? "" : showValue(v, format, locale));
  const head = (cells: string[]) => (
    <tr>
      {cells.map((c, i) => (
        <th key={i} scope="col" className="border-b border-line px-2 py-1 text-left font-semibold">
          {c}
        </th>
      ))}
    </tr>
  );
  const body = (rows: string[][]) =>
    rows.map((r, i) => (
      <tr key={i}>
        {r.map((c, j) => (j === 0 ? <th key={j} scope="row" className="px-2 py-0.5 text-left font-normal">{c}</th> : <td key={j} className="px-2 py-0.5 tabular-nums">{c}</td>))}
      </tr>
    ));
  let rows: string[][];
  let header: string[];
  const x = headed(plot.x.name, plot.x.unit);
  let total: number;
  if (plot.type === "pie") {
    header = [x, plot.series ? headed(plot.series.name, plot.series.unit) : ""];
    rows = plot.slices.map((s) => [s.label, show(s.value, plot.series?.format ?? "")]);
    total = rows.length;
  } else if (plot.type === "xy") {
    header = [t("blocks.chart.series"), x, t("blocks.chart.value")];
    total = plot.series.reduce((n, s) => n + s.points.length, 0);
    rows = [];
    for (const s of plot.series) {
      for (const [px, py] of s.points.slice(0, DATA_ROWS - rows.length)) rows.push([s.name, show(px, plot.x.format), show(py, s.format) + (s.unit ? ` ${s.unit}` : "")]);
    }
  } else {
    header = [x, ...plot.series.map((s) => headed(s.name, s.unit))];
    total = plot.categories.length;
    rows = plot.categories.slice(0, DATA_ROWS).map((c, i) => [c, ...plot.series.map((s) => show(s.values[i], s.format))]);
  }
  const count = (n: number) => n.toLocaleString(locale);
  return (
    <>
      <table className="text-sm text-text-body">
        <caption className="sr-only">{t("blocks.chart.data")}</caption>
        <thead>{head(header)}</thead>
        <tbody>{body(rows)}</tbody>
      </table>
      {rows.length < total && <p className="px-2 pt-1 text-xs text-muted">{t("blocks.chart.marks.firstRows", { shown: count(rows.length), total: count(total) })}</p>}
    </>
  );
}

/**
 * The data table folded above the chart, so the chart keeps its place: it unfolds over the chart while a mouse is on
 * it; a click (a tap) keeps it open, the next closes it.
 */
export function ChartData({ plot, locale }: { plot: Plot; locale: string }) {
  const { t } = useTranslation();
  const [clicked, setClicked] = useState(false);
  const [hovered, setHovered] = useState(false);
  const open = clicked || hovered;
  const id = useId();
  // A touch fires pointer events too; only a mouse unfolds it by being there.
  const hover = (on: boolean) => (e: PointerEvent) => e.pointerType === "mouse" && setHovered(on);
  const close = () => {
    setClicked(false);
    setHovered(false);
  };
  return (
    <div className="relative mb-2 w-full max-w-[45rem]" onPointerEnter={hover(true)} onPointerLeave={hover(false)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => (clicked ? close() : setClicked(true))}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || !open) return;
          e.stopPropagation();
          close();
        }}
        className="flex h-7 items-center gap-1 rounded-[8px] px-1.5 text-xs font-semibold uppercase tracking-wide text-dim hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
      >
        <ChevronDown size={14} aria-hidden className={`transition-transform ${open ? "" : "-rotate-90"}`} />
        {t("blocks.chart.data")}
      </button>
      {open && (
        <div id={id} className="absolute top-full left-0 z-10 max-h-80 max-w-full overflow-auto rounded-[8px] border border-line bg-surface p-2 shadow-lg">
          <DataTable plot={plot} locale={locale} />
        </div>
      )}
    </div>
  );
}

const bound = /^-?\d+([.,]\d+)?$/;

/**
 * The value axis's ends: empty is the data's own (auto). An end is kept as typed until it is a number, with a decimal
 * point or comma; an end that would turn the axis around says so, and the chart leaves both to the data.
 */
function YAxis({ legend, range, onChange }: { legend: string; range: YRange | undefined; onChange(next: YRange | undefined): void }) {
  const { t } = useTranslation();
  const [typed, setTyped] = useState<{ min: string; max: string } | null>(null);
  const text = typed ?? { min: range?.min?.toString() ?? "", max: range?.max?.toString() ?? "" };
  const change = (end: "min" | "max", value: string) => {
    const next = { ...text, [end]: value };
    setTyped(next);
    const read = (v: string) => (bound.test(v.trim()) ? v.trim().replace(",", ".") : undefined);
    if ([next.min, next.max].every((v) => v.trim() === "" || read(v) !== undefined)) onChange(rangeOf(read(next.min), read(next.max)));
  };
  const wrong = (end: "min" | "max") => text[end].trim() !== "" && !bound.test(text[end].trim());
  const turned = range?.min !== undefined && range.max !== undefined && range.min >= range.max;
  const field = (end: "min" | "max", label: string) => (
    <label className="flex flex-1 flex-col gap-1 text-xs text-muted">
      {label}
      <input
        value={text[end]}
        inputMode="decimal"
        placeholder={t("blocks.chart.auto")}
        aria-invalid={wrong(end) || turned}
        onChange={(e) => change(end, e.target.value)}
        onBlur={() => setTyped(null)}
        className="h-8 w-full rounded-[8px] border border-line bg-surface-2 px-2 text-sm text-text placeholder:text-dim focus-visible:outline-2 focus-visible:outline-accent aria-invalid:border-warning"
      />
    </label>
  );
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1 text-sm text-muted">{legend}</legend>
      <div className="flex gap-2">
        {field("min", t("blocks.chart.min"))}
        {field("max", t("blocks.chart.max"))}
      </div>
      <p aria-live="polite" className="text-xs text-muted">
        {wrong("min") || wrong("max") ? t("blocks.chart.wrongBound") : turned ? t("blocks.chart.turned") : ""}
      </p>
    </fieldset>
  );
}

const fieldClass = "h-8 min-w-0 rounded-[8px] border border-line bg-surface-2 px-2 text-sm text-text focus-visible:outline-2 focus-visible:outline-accent";
const smallButton = "flex size-8 flex-none items-center justify-center rounded-[8px] text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-accent";

/**
 * A list of labelled values (ADR 0111): each row a label and its value as the settings write it, kept as typed and taken
 * where it reads; a row that doesn't is left out of the chart, never refused.
 */
function MarkList<T>({ legend, items, read, text, onChange, valueLabel, placeholder }: { legend: string; items: T[]; read(label: string, value: string): T | null; text(item: T): [string, string]; onChange(next: T[]): void; valueLabel: string; placeholder: string }) {
  const { t } = useTranslation();
  // The rows as typed, while the chart still has what they read to; an Undo (or any change from outside) shows the chart's.
  const [typed, setTyped] = useState<{ rows: [string, string][]; basis: string } | null>(null);
  const basis = JSON.stringify(items);
  const shown = typed?.basis === basis ? typed.rows : items.map(text);
  const change = (rows: [string, string][]) => {
    const next = rows.map(([l, v]) => read(l.trim(), v)).filter((i): i is T => i !== null);
    setTyped({ rows, basis: JSON.stringify(next) });
    if (JSON.stringify(next) !== basis) onChange(next);
  };
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1 text-sm text-muted">{legend}</legend>
      {shown.map(([label, value], i) => (
        <div key={i} className="flex items-center gap-1">
          <input aria-label={t("blocks.chart.marks.label")} value={label} onChange={(e) => change(shown.map((r, j) => (j === i ? [e.target.value, r[1]] : r)))} className={`${fieldClass} flex-[3]`} />
          <input aria-label={valueLabel} placeholder={placeholder} value={value} onChange={(e) => change(shown.map((r, j) => (j === i ? [r[0], e.target.value] : r)))} className={`${fieldClass} flex-[2]`} />
          <button type="button" aria-label={t("blocks.chart.marks.remove", { label })} onClick={() => change(shown.filter((_, j) => j !== i))} className={smallButton}>
            <X size={14} aria-hidden />
          </button>
        </div>
      ))}
      <button type="button" onClick={() => setTyped({ rows: [...shown, ["", ""]], basis })} className={`${barButton} self-start`}>
        <Plus size={14} aria-hidden />
        {t("blocks.chart.marks.add")}
      </button>
    </fieldset>
  );
}

/** The chart's limit lines, events and the table events come from (ADR 0111); every change a step of the editor's Undo. */
function MarksFields({ marks, onChange }: { marks: Marks; onChange(next: Marks): void }) {
  const { t } = useTranslation();
  const [from, setFrom] = useState<string | null>(null);
  const set = (next: Marks) => {
    const merged = { ...marks, ...next };
    onChange({ ...(merged.lines?.length ? { lines: merged.lines } : {}), ...(merged.events?.length ? { events: merged.events } : {}), ...(merged.eventsFrom ? { eventsFrom: merged.eventsFrom } : {}) });
  };
  return (
    <>
      <MarkList<Limit>
        legend={t("blocks.chart.marks.lines")}
        items={marks.lines ?? []}
        read={(label, value) => limitOf(label, value.replace(",", "."))}
        text={(l) => [l.label, limitText(l)]}
        onChange={(lines) => set({ lines })}
        valueLabel={t("blocks.chart.value")}
        placeholder="690"
      />
      <MarkList<Mark>
        legend={t("blocks.chart.marks.events")}
        items={marks.events ?? []}
        read={markOf}
        text={(m) => [m.label, markText(m)]}
        onChange={(events) => set({ events })}
        valueLabel={t("blocks.chart.marks.at")}
        placeholder="120..180"
      />
      <label className="flex flex-col gap-1 text-sm text-muted">
        {t("blocks.chart.marks.from")}
        <input
          value={from ?? (marks.eventsFrom ? `^${marks.eventsFrom}` : "")}
          placeholder="^runlog"
          onChange={(e) => {
            setFrom(e.target.value);
            const v = e.target.value.trim();
            if (v === "" || blockIdOf(v.startsWith("^") ? v : `^${v}`)) set({ eventsFrom: v === "" ? undefined : blockIdOf(v.startsWith("^") ? v : `^${v}`) });
          }}
          onBlur={() => setFrom(null)}
          className={fieldClass}
        />
        <span className="text-xs text-dim">{t("blocks.chart.marks.fromHint")}</span>
      </label>
    </>
  );
}

type Saved = { kind: "idle" } | { kind: "saving" } | { kind: "exists"; ext: "svg" | "png"; version: string } | { kind: "saved"; file: string } | { kind: "error"; text: string };

/**
 * The table editor's chart view (chart preview spec §2): the type, a title, the x column and the series with their
 * colours beside the chart, its data below it as a table, and its export. A table without a chart shows a first guess,
 * written only once something is chosen; every choice is a step of the editor's Undo.
 */
export default function ChartView({
  table,
  name,
  path,
  onChange,
  copyBlock,
  eventRows,
  extra,
}: {
  table: Table;
  name?: string;
  path?: string;
  onChange(next: Table): void;
  /** The rows of the table `events from` names, where the caller found it (ADR 0111). */
  eventRows?: string[][];
  /** More actions beside the export's. */
  extra?: ReactNode;
  /** The chart as a `kumbu:chart` block to embed (ADR 0091), and the block id the table gets for it, if it had none. */
  copyBlock?(): { text: string; added: string | null };
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const [saved, setSaved] = useState<Saved>({ kind: "idle" });
  const locale = navigator.language || "en";
  const shown = table.chart ? table : guessChart(table);
  const chart = shown.chart!;
  const plot = plotOf(shown, { eventRows });
  const svg = renderChart(plot, { width: WIDTH, height: HEIGHT, locale });
  const fileName = (ext: string) => `${name ?? "Note"} chart.${ext}`;

  const names = shown.rows[0].cells.map((c) => c.trim());
  const usable = names.flatMap((n, c) => (n !== "" && names.indexOf(n) === c ? [c] : []));
  const xAt = shown.columns.findIndex((c) => c.chart === "x");
  let seriesIndex = 0;
  // Lines and points can have a second value axis on the right; bars and slices can't (chart preview spec §3a).
  const twoAxes = chart.type === "line" || chart.type === "xy";
  const anyRight = twoAxes && shown.columns.some((c) => c.chart !== undefined && c.chart !== "x" && c.axis === "right");
  const withRange = (end: "y" | "y2", range: YRange | undefined) => {
    const { [end]: _, ...rest } = chart;
    return onChange(setChart(shown, { ...rest, ...(range ? { [end]: range } : {}) } as Chart));
  };

  const bytes = async (ext: "svg" | "png") => (ext === "svg" ? new TextEncoder().encode(svg) : new Uint8Array(await (await pngOf(svg)).arrayBuffer()));
  const save = async (ext: "svg" | "png", version?: string) => {
    if (!path) return;
    setCopied(null);
    setSaved({ kind: "saving" });
    const vault = vaultOf(path);
    const file = inVault(`${folderOf(path)}/${fileName(ext)}`);
    try {
      const result = version === undefined ? await putFile(vault, file, await bytes(ext)) : await putFile(vault, file, await bytes(ext), version);
      if (result.kind === "conflict") return setSaved({ kind: "exists", ext, version: result.current.version });
      for (const queryKey of [["tree", vault], ["search"], ["changes"]]) void queryClient.invalidateQueries({ queryKey });
      setSaved({ kind: "saved", file: fileName(ext) });
    } catch (e) {
      setSaved({ kind: "error", text: errorText(e) });
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto md:flex-row">
      <div className="flex flex-none flex-col gap-3 border-b border-line px-4 py-3 md:w-64 md:border-r md:border-b-0">
        <div role="radiogroup" aria-label={t("blocks.chart.type")} className="flex gap-1">
          {CHART_TYPES.map((type) => (
            <button
              key={type}
              type="button"
              role="radio"
              aria-checked={chart.type === type}
              onClick={() => onChange(setChart(shown, { ...chart, type }))}
              className={`flex h-8 flex-1 items-center justify-center rounded-[8px] text-sm focus-visible:outline-2 focus-visible:outline-accent ${chart.type === type ? "bg-accent/15 text-text" : "text-muted hover:text-text"}`}
            >
              {t(`blocks.chart.types.${type}`)}
            </button>
          ))}
        </div>
        <label className="flex flex-col gap-1 text-sm text-muted">
          {t("blocks.chart.title")}
          <input
            value={chart.title}
            onChange={(e) => onChange(setChart(shown, { ...chart, title: e.target.value }))}
            className="h-8 rounded-[8px] border border-line bg-surface-2 px-2 text-text focus-visible:outline-2 focus-visible:outline-accent"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm text-muted">
          {t("blocks.chart.xAxis")}
          <select
            value={xAt < 0 ? "" : String(xAt)}
            onChange={(e) => (e.target.value === "" ? onChange(setColumnChart(shown, xAt, undefined)) : onChange(setColumnChart(shown, Number(e.target.value), "x")))}
            className="h-8 rounded-[8px] border border-line bg-surface-2 px-1.5 text-text focus-visible:outline-2 focus-visible:outline-accent"
          >
            <option value="">{t("blocks.chart.rowNumber")}</option>
            {usable.map((c) => (
              <option key={c} value={String(c)}>
                {names[c]}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-sm text-muted">{chart.type === "pie" ? t("blocks.chart.seriesPie") : t("blocks.chart.series")}</legend>
          {usable
            .filter((c) => c !== xAt)
            .map((c) => {
              const part = shown.columns[c].chart;
              const on = part !== undefined;
              const colour = part || PALETTE[seriesIndex % PALETTE.length];
              if (on) seriesIndex++;
              return (
                <div key={c} className="flex items-center gap-2 text-sm text-text">
                  <input id={`series-${c}`} type="checkbox" checked={on} onChange={() => onChange(setColumnChart(shown, c, on ? undefined : PALETTE[seriesIndex % PALETTE.length]))} className="accent-accent" />
                  <label htmlFor={`series-${c}`} className="flex-1 truncate">
                    {names[c]}
                  </label>
                  {on && twoAxes && (
                    <select
                      aria-label={t("blocks.chart.axisOf", { name: names[c] })}
                      value={shown.columns[c].axis ?? "left"}
                      onChange={(e) => onChange(setColumnAxis(shown, c, e.target.value === "right"))}
                      className="h-6 rounded border border-line bg-surface-2 px-1 text-xs text-text focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      <option value="left">{t("blocks.chart.left")}</option>
                      <option value="right">{t("blocks.chart.right")}</option>
                    </select>
                  )}
                  {on && chart.type !== "pie" && (
                    <input type="color" aria-label={t("blocks.chart.colourOf", { name: names[c] })} value={colour} onChange={(e) => onChange(setColumnChart(shown, c, e.target.value))} className="h-6 w-8 cursor-pointer rounded border border-line bg-transparent" />
                  )}
                </div>
              );
            })}
        </fieldset>
        {chart.type === "pie" && (
          <label className="flex flex-col gap-1 text-sm text-muted">
            <span className="flex justify-between">
              {t("blocks.chart.rotation")}
              <span aria-hidden className="tabular-nums text-text">
                {chart.rotation ?? 0}°
              </span>
            </span>
            <input
              type="range"
              aria-label={t("blocks.chart.rotation")}
              aria-valuetext={t("blocks.chart.degrees", { n: chart.rotation ?? 0 })}
              min={0}
              max={355}
              step={5}
              value={chart.rotation ?? 0}
              onChange={(e) => {
                const { rotation: _, ...rest } = chart;
                const rotation = Number(e.target.value);
                onChange(setChart(shown, { ...rest, ...(rotation ? { rotation } : {}) }));
              }}
              className="accent-accent"
            />
          </label>
        )}
        {chart.type !== "pie" && <YAxis legend={t(anyRight ? "blocks.chart.leftYAxis" : "blocks.chart.yAxis")} range={chart.y} onChange={(y) => withRange("y", y)} />}
        {anyRight && <YAxis legend={t("blocks.chart.rightYAxis")} range={chart.y2} onChange={(y2) => withRange("y2", y2)} />}
        {chart.type !== "pie" && (
          <MarksFields
            marks={chart}
            onChange={(marks) => {
              const { lines: _, events: __, eventsFrom: ___, ...rest } = chart;
              onChange(setChart(shown, { ...rest, ...marks }));
            }}
          />
        )}
        {table.chart && (
          <button type="button" onClick={() => onChange(setChart(table, null))} className={`${barButton} self-start`}>
            <Trash2 size={14} aria-hidden />
            {t("blocks.chart.remove")}
          </button>
        )}
      </div>
      <div className="min-w-0 flex-1 px-4 py-3">
        <ChartData plot={plot} locale={locale} />
        {/* The SVG is our own text, every text in it escaped (chartSvg); the wrapper is the picture for a screen reader. */}
        <div role="img" aria-label={chart.title || t(`blocks.chart.typeNames.${chart.type}`)} aria-description={describePlot(plot)} className="w-full max-w-[45rem] overflow-hidden rounded-[8px] border border-line [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg.replace(' role="img"', ' aria-hidden="true"') }} />
        <div className="mt-2 flex flex-wrap items-center gap-1">
          <button type="button" onClick={() => download(new Blob([svg], { type: "image/svg+xml" }), fileName("svg"))} className={barButton}>
            <Download size={14} aria-hidden />
            {t("blocks.chart.downloadSvg")}
          </button>
          <button type="button" onClick={() => void pngOf(svg).then((b) => download(b, fileName("png")))} className={barButton}>
            <Download size={14} aria-hidden />
            {t("blocks.chart.downloadPng")}
          </button>
          {path && (
            <>
              <button type="button" disabled={saved.kind === "saving"} onClick={() => void save("svg")} className={barButton}>
                <FolderDown size={14} aria-hidden />
                {t("blocks.chart.saveSvg")}
              </button>
              <button type="button" disabled={saved.kind === "saving"} onClick={() => void save("png")} className={barButton}>
                <FolderDown size={14} aria-hidden />
                {t("blocks.chart.savePng")}
              </button>
            </>
          )}
          {copyBlock && (
            <button
              type="button"
              onClick={() => {
                const { text, added } = copyBlock();
                setSaved({ kind: "idle" });
                navigator.clipboard.writeText(text).then(
                  () => setCopied(added ? t("blocks.chart.copiedWithId", { id: added }) : t("blocks.chart.copied")),
                  () => setCopied(t("blocks.chart.copyFailed")),
                );
              }}
              className={barButton}
            >
              <Copy size={14} aria-hidden />
              {t("blocks.chart.copyBlock")}
            </button>
          )}
          {extra}
        </div>
        <p aria-live="polite" className="min-h-5 text-sm text-muted">
          {copied}
          {saved.kind === "saved" && t("blocks.chart.savedAs", { file: saved.file })}
          {saved.kind === "error" && saved.text}
          {saved.kind === "exists" && (
            <>
              {t("blocks.chart.exists", { file: fileName(saved.ext) })}{" "}
              <button type="button" onClick={() => void save(saved.ext, saved.version)} className="text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent">
                {t("blocks.chart.replace")}
              </button>
            </>
          )}
        </p>
      </div>
    </div>
  );
}
