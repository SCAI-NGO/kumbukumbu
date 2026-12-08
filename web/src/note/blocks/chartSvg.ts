// SPDX-License-Identifier: AGPL-3.0-or-later
import { formatCell, parseFormat } from "./columnFormats";
import type { Plot, PlotEvent } from "./chartData";
import { lttb } from "./lttb";
import type { YRange } from "./chartSettings";
import { formatLocale, i18n } from "../../i18n/i18n";

/**
 * A chart as an SVG document (chart preview spec §5): the same text is shown in the editor and exported, so it draws on
 * its own light surface with fixed inks, and every text in it is escaped. Thin marks, a recessive grid, a legend for two
 * series or more, a marker shape per series besides its colour, a native tooltip (`<title>`) on every mark.
 */

const INK = { text: "#191919", muted: "#666666", grid: "#e5e5e5", axis: "#bdbdbd", surface: "#ffffff" };
const SHAPES = ["circle", "square", "triangle", "diamond"] as const;
const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const n = (v: number) => String(Math.round(v * 100) / 100);

/** Round ticks spanning `min` to `max`, about six of them. */
export function niceTicks(min: number, max: number): number[] {
  if (min === max) return [min - 1, min, min + 1];
  const rough = (max - min) / 6;
  const power = 10 ** Math.floor(Math.log10(rough));
  const f = rough / power;
  const step = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * power;
  const first = Math.floor(min / step + 1e-9);
  const count = Math.ceil(max / step - 1e-9) - first;
  // A step below the values' precision can't be counted in (nor a span past a float's range): the two values are the ticks.
  if (step < Math.max(Math.abs(min), Math.abs(max)) * Number.EPSILON || !(count <= 12)) return [min, max];
  // `toFixed` takes up to 100 digits; a smaller step keeps its float noise.
  const digits = Math.max(0, -Math.floor(Math.log10(step)) + 1);
  const ticks: number[] = [];
  for (let k = 0; k <= count; k++) ticks.push(digits > 100 ? (first + k) * step : Number(((first + k) * step).toFixed(digits)));
  return ticks;
}

/** A value as its column shows it: a date's time as the date. */
export function show(v: number, entry: string, locale: string) {
  if (parseFormat(entry).kind === "date") return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(v));
  const raw = String(v);
  return formatCell(raw, entry, locale) ?? new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }).format(v);
}

/** A tick's label: its column's kind, with no more digits than the ticks need. */
function tickLabel(v: number, entry: string, locale: string, digits: number) {
  const f = parseFormat(entry);
  if (f.kind === "date") return show(v, entry, locale);
  if (f.kind === "percent") return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: Math.max(0, digits - 2) }).format(v);
  if (f.kind === "currency") {
    try {
      return new Intl.NumberFormat(locale, { style: "currency", currency: f.code, minimumFractionDigits: 0, maximumFractionDigits: digits }).format(v);
    } catch {
      // A code Intl doesn't know: the number.
    }
  }
  return new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(v);
}

/** A value with its unit (ADR 0110), as SI writes it: a space between. */
const withUnit = (text: string, unit: string | undefined) => (unit ? `${text} ${unit}` : text);

/** The most points a series draws: about two a pixel of the plot's width (ADR 0112). */
const pointsFor = (width: number) => Math.max(3, Math.round(width * 2));

/** A series of up to this many points draws a marker on each; past it, its line alone. */
const MARKED = 200;

const MARK_INK = "#666666";

/** The least and the greatest of `values`, by a loop: a spread of 100,000 of them overflows the call stack. */
function extent(values: Iterable<number>): [number, number] {
  let [lo, hi] = [Infinity, -Infinity];
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return [lo, hi];
}

const digitsOf = (ticks: number[]) => Math.max(0, ...ticks.map((t) => String(t).split(".")[1]?.length ?? 0));

const typeName = (type: Plot["type"]) => i18n.t(`blocks.chart.typeNames.${type}`);

const list = (names: string[]) => new Intl.ListFormat(formatLocale(), { type: "conjunction" }).format(names);

type Lines = Exclude<Plot, { type: "pie" }>;

const valuesOf = (s: Lines["series"][number]) => ("points" in s ? s.points.map((pt) => pt[1]) : s.values.filter((v): v is number => v !== null));

/**
 * Whether the chart draws two value axes: only where series on the right and on the left both have numbers. Otherwise
 * every series is drawn against one axis, on the left, which takes the right axis's ends where only the right has any.
 */
function twoAxes(p: Lines) {
  const has = (right: boolean) => p.series.some((s) => !!s.right === right && valuesOf(s).length > 0);
  return { dual: has(true) && has(false), rightOnly: has(true) && !has(false) };
}

/** The chart in one sentence, for its `<desc>` and for a screen reader. */
export function describePlot(p: Plot): string {
  const count = (n: number) => ({ count: n, n: n.toLocaleString(formatLocale()) });
  if (p.empty) return i18n.t("blocks.chart.describeEmpty", { type: typeName(p.type), reason: p.empty.reason, fix: p.empty.fix });
  if (p.type === "pie")
    return p.series
      ? i18n.t("blocks.chart.describePie", { type: typeName("pie"), series: p.series.name, x: p.x.name, ...count(p.slices.length) })
      : i18n.t("blocks.chart.describePieEmpty", { type: typeName("pie") });
  const names = list(p.series.map((s) => s.name));
  const right = twoAxes(p).dual ? ` ${i18n.t("blocks.chart.onRightAxis", { names: list(p.series.filter((s) => s.right).map((s) => s.name)) })}` : "";
  if (p.type === "xy") return i18n.t("blocks.chart.describeXy", { type: typeName("xy"), names, x: p.x.name, ...count(Math.max(0, ...p.series.map((s) => s.points.length))) }) + right;
  return i18n.t("blocks.chart.describe", { type: typeName(p.type), names, x: p.x.name, ...count(p.categories.length) }) + right;
}

function marker(shape: (typeof SHAPES)[number], x: number, y: number, colour: string, tip: string) {
  const r = 4;
  const attrs = `data-mark="point" data-shape="${shape}" data-x="${n(x)}" fill="${colour}" stroke="${INK.surface}" stroke-width="2"`;
  const title = `<title>${esc(tip)}</title>`;
  if (shape === "circle") return `<circle ${attrs} cx="${n(x)}" cy="${n(y)}" r="${r}">${title}</circle>`;
  if (shape === "square") return `<rect ${attrs} x="${n(x - r)}" y="${n(y - r)}" width="${2 * r}" height="${2 * r}">${title}</rect>`;
  const pts = shape === "triangle" ? [[x, y - r - 1], [x + r + 1, y + r], [x - r - 1, y + r]] : [[x, y - r - 1], [x + r + 1, y], [x, y + r + 1], [x - r - 1, y]];
  return `<polygon ${attrs} points="${pts.map(([a, b]) => `${n(a)},${n(b)}`).join(" ")}">${title}</polygon>`;
}

export type RenderOptions = { width?: number; height?: number; locale: string };

/** The plot as a standalone SVG document. */
export function renderChart(p: Plot, { width = 720, height = 420, locale }: RenderOptions): string {
  const parts: string[] = [];
  const text = (x: number, y: number, s: string, extra = "") => `<text x="${n(x)}" y="${n(y)}"${extra}>${esc(s)}</text>`;
  let top = 16;
  if (p.title) {
    parts.push(text(16, 28, p.title, ` font-size="16" font-weight="600" fill="${INK.text}"`));
    top = 44;
  }
  const empty = p.type === "pie" ? p.slices.length === 0 : p.series.every((s) => ("values" in s ? s.values.every((v) => v === null) : s.points.length === 0));
  if (p.empty || empty) {
    const { reason, fix } = p.empty ?? { reason: i18n.t("blocks.chart.noNumbers"), fix: "" };
    parts.push(text(width / 2, height / 2 - (fix ? 10 : 0), reason, ` data-empty="" text-anchor="middle" font-size="14" font-weight="600" fill="${INK.text}"`));
    if (fix) parts.push(text(width / 2, height / 2 + 14, fix, ` text-anchor="middle" font-size="13" fill="${INK.muted}"`));
  }
  else if (p.type === "pie") pie(p, parts, top, width, height, locale);
  else {
    const series = p.series;
    if (series.length > 1) {
      let x = 16;
      for (const s of series) {
        parts.push(`<rect x="${x}" y="${top}" width="10" height="10" rx="2" fill="${s.colour}"/>`);
        const label = s.right && twoAxes(p).dual ? i18n.t("blocks.chart.rightAxisLegend", { name: s.name }) : s.name;
        parts.push(text(x + 14, top + 9, label, ` data-legend="" font-size="12" fill="${INK.text}"`));
        x += 14 + label.length * 7 + 18;
      }
      top += 24;
    }
    axes(p, parts, { left: 0, right: width - 24, top: top + 8, bottom: height - 44 }, locale);
  }
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" font-family="${esc(FONT)}">`,
    `<title>${esc(p.title || typeName(p.type))}</title>`,
    `<desc>${esc(describePlot(p))}</desc>`,
    `<rect width="${width}" height="${height}" fill="${INK.surface}"/>`,
    ...parts,
    "</svg>",
  ].join("\n");
}

type Box = { left: number; right: number; top: number; bottom: number };

function axes(p: Lines, parts: string[], box: Box, locale: string) {
  // The marks are drawn in the plot's box and clipped to it (a nested viewport clips without an id that two charts on
  // one page could share), a marker's width spare on every side; what lies past an end the person set is cut off.
  const marks: string[] = [];
  // The x values at the box's left and right, marked for a drag across the picture to zoom by (ADR 0140).
  let ends: [number, number] = [0, 1];
  const clip = () => {
    const r = 6;
    const [x, y, w, h] = [box.left - r, box.top - r, box.right - box.left + 2 * r, box.bottom - box.top + 2 * r].map(n);
    const plot = `data-plot="" data-left="${n(box.left)}" data-right="${n(box.right)}" data-from="${ends[0]}" data-to="${ends[1]}"`;
    parts.push(`<svg ${plot} x="${x}" y="${y}" width="${w}" height="${h}" viewBox="${x} ${y} ${w} ${h}" overflow="hidden">${marks.join("")}</svg>`);
  };

  const { dual, rightOnly } = twoAxes(p);
  const side = (right: boolean) => p.series.filter((s) => !dual || !!s.right === right);
  // A limit line counts toward its axis, so a limit the data doesn't reach is still in sight (ADR 0111).
  const limits = (onRight: boolean) => (p.lines ?? []).filter((l) => !dual || !!l.right === onRight).map((l) => l.value);
  const left = valueScale([...side(false).flatMap(valuesOf), ...limits(false)], rightOnly ? p.y2 : p.y, p.type === "bar", side(false)[0]?.format ?? "", locale);
  const right = dual ? valueScale([...side(true).flatMap(valuesOf), ...limits(true)], p.y2, false, side(true)[0].format, locale) : null;
  // Room for the longest label (about 6.5 px a character at 11 px), on each side that has an axis.
  const room = (labels: string[]) => Math.max(...labels.map((l) => l.length)) * 6.5;
  box = { ...box, left: 24 + room(left.labels), right: right ? box.right - 8 - room(right.labels) : box.right };
  const at = (s: Lines["series"][number]) => (dual && s.right ? right!.at : left.at);
  const yAt = (v: number) => left.at(v, box);
  const yAxis = left.ticks.map(
    (t, i) =>
      `<line x1="${box.left}" x2="${box.right}" y1="${n(yAt(t))}" y2="${n(yAt(t))}" stroke="${t === 0 ? INK.axis : INK.grid}" stroke-width="1"/>` +
      `<text x="${box.left - 8}" y="${n(yAt(t) + 4)}" text-anchor="end" font-size="11" fill="${INK.muted}">${esc(left.labels[i])}</text>`,
  );
  parts.push(`<g data-axis="y">${yAxis.join("")}</g>`);
  // An axis's unit over its labels, where every series drawn against it has the same one.
  const unitOf = (onRight: boolean) => {
    const units = new Set(side(onRight).filter((s) => valuesOf(s).length > 0).map((s) => s.unit));
    const [only] = units;
    return units.size === 1 ? only : undefined;
  };
  const leftUnit = unitOf(false);
  if (leftUnit) parts.push(`<text data-unit="y" x="${n(box.left - 8)}" y="${n(box.top - 10)}" text-anchor="end" font-size="11" fill="${INK.muted}">${esc(leftUnit)}</text>`);
  const rightUnit = dual ? unitOf(true) : undefined;
  if (rightUnit) parts.push(`<text data-unit="y2" x="${n(box.right + 8)}" y="${n(box.top - 10)}" font-size="11" fill="${INK.muted}">${esc(rightUnit)}</text>`);
  const limitMarks = () =>
    (p.lines ?? []).forEach((l) => {
      const y = (dual && l.right ? right!.at : left.at)(l.value, box);
      const tip = `<title>${esc(`${l.label}: ${show(l.value, "", locale)}`)}</title>`;
      marks.push(`<line data-mark="limit" x1="${n(box.left)}" x2="${n(box.right)}" y1="${n(y)}" y2="${n(y)}" stroke="${MARK_INK}" stroke-width="1.5" stroke-dasharray="6 4">${tip}</line>`);
      // Above its line, or below it where the plot's top (and the events' labels) would cut it.
      const ly = y - 5 < box.top + 26 ? y + 14 : y - 5;
      marks.push(`<text x="${n(box.right - 4)}" y="${n(ly)}" text-anchor="end" font-size="11" fill="${MARK_INK}">${esc(l.label)}</text>`);
    });
  // Events: a span behind the series, a mark's line over them; their labels along the plot's top.
  const eventMarks = (events: PlotEvent[], at: (e: PlotEvent) => { x0: number; x1?: number }, spans: boolean) =>
    events.forEach((e) => {
      const { x0, x1 } = at(e);
      const tip = `<title>${esc(e.label)}</title>`;
      if (spans !== (x1 !== undefined)) return;
      if (x1 !== undefined) marks.push(`<rect data-mark="span" x="${n(Math.min(x0, x1))}" y="${n(box.top)}" width="${n(Math.max(1, Math.abs(x1 - x0)))}" height="${n(box.bottom - box.top)}" fill="#000000" fill-opacity="0.07">${tip}</rect>`);
      else marks.push(`<line data-mark="event" x1="${n(x0)}" x2="${n(x0)}" y1="${n(box.top)}" y2="${n(box.bottom)}" stroke="${MARK_INK}" stroke-width="1.5" stroke-dasharray="4 3">${tip}</line>`);
      marks.push(`<text x="${n(Math.min(x0, x1 ?? x0) + 4)}" y="${n(box.top + 12)}" font-size="11" fill="${MARK_INK}">${esc(e.label)}</text>`);
    });
  // The right axis labels its own ticks beside the plot; the grid stays the left's, one set of lines to read across.
  if (right) {
    const ticks = right.ticks.map(
      (t, i) =>
        `<line x1="${n(box.right)}" x2="${n(box.right + 4)}" y1="${n(right.at(t, box))}" y2="${n(right.at(t, box))}" stroke="${INK.axis}" stroke-width="1"/>` +
        `<text x="${n(box.right + 8)}" y="${n(right.at(t, box) + 4)}" font-size="11" fill="${INK.muted}">${esc(right.labels[i])}</text>`,
    );
    parts.push(`<g data-axis="y2"><line x1="${n(box.right)}" x2="${n(box.right)}" y1="${n(box.top)}" y2="${n(box.bottom)}" stroke="${INK.axis}" stroke-width="1"/>${ticks.join("")}</g>`);
  }

  const xLabel = (x: number, s: string) => `<text x="${n(x)}" y="${box.bottom + 18}" text-anchor="middle" font-size="11" fill="${INK.muted}">${esc(s)}</text>`;
  const axisName = `<text x="${n((box.left + box.right) / 2)}" y="${box.bottom + 36}" text-anchor="middle" font-size="12" fill="${INK.text}">${esc(p.x.unit ? `${p.x.name} (${p.x.unit})` : p.x.name)}</text>`;

  if (p.type === "xy") {
    const date = parseFormat(p.x.format).kind === "date";
    let [x0, x1] = p.window ?? extent(p.series.flatMap((s) => s.points.map((pt) => pt[0])));
    let xTicks: number[];
    if (p.window) {
      // A zoomed window is drawn from end to end; its ticks are those within it.
      const within = (ticks: number[]) => ticks.filter((t) => t >= x0 - 1e-9 && t <= x1 + 1e-9);
      if (!date) xTicks = within(niceTicks(x0, x1));
      else {
        const day = 86400000;
        const step = x1 - x0 >= day ? Math.ceil((x1 - x0) / day / 4) * day : 0;
        xTicks = step ? within(Array.from({ length: 6 }, (_, i) => Math.ceil(x0 / day) * day + i * step)) : [0, 1, 2, 3, 4].map((i) => x0 + ((x1 - x0) * i) / 4);
      }
    } else if (date) {
      const day = 86400000;
      if (x0 === x1) [x0, x1] = [x0 - day, x1 + day];
      // Whole days where the span is days, so no day is labelled twice; within a day, five even ticks.
      if (x1 - x0 >= day) {
        const step = Math.ceil((x1 - x0) / day / 4) * day;
        const first = Math.ceil(x0 / day) * day;
        xTicks = [];
        for (let t = first; t <= x1; t += step) xTicks.push(t);
      } else xTicks = [0, 1, 2, 3, 4].map((i) => x0 + ((x1 - x0) * i) / 4);
      // A little room either side, so the first and last points and their labels aren't on the edge.
      const pad = (x1 - x0) * 0.04;
      [x0, x1] = [x0 - pad, x1 + pad];
    } else {
      xTicks = niceTicks(x0, x1);
      [x0, x1] = [xTicks[0], xTicks[xTicks.length - 1]];
    }
    const xAt = (v: number) => box.left + ((v - x0) / (x1 - x0)) * (box.right - box.left);
    ends = [x0, x1];
    parts.push(`<g data-axis="x">${xTicks.map((t) => xLabel(xAt(t), tickLabel(t, p.x.format, locale, digitsOf(xTicks)))).join("")}${axisName}</g>`);
    const eventAt = (e: PlotEvent) => ({ x0: xAt(e.from), ...(e.to !== undefined ? { x1: xAt(e.to) } : {}) });
    eventMarks(p.events ?? [], eventAt, true);
    p.series.forEach((s, i) => {
      const yAt = (v: number) => at(s)(v, box);
      const points = s.points.length > pointsFor(box.right - box.left) ? lttb(s.points, pointsFor(box.right - box.left)).map((j) => s.points[j]) : s.points;
      const path = points.map(([x, y], j) => `${j ? "L" : "M"}${n(xAt(x))} ${n(yAt(y))}`).join(" ");
      marks.push(`<path data-mark="line" d="${path}" fill="none" stroke="${s.colour}" stroke-width="2" stroke-linejoin="round"><title>${esc(s.name)}</title></path>`);
      if (s.points.length > MARKED) return;
      for (const [x, y] of points) marks.push(marker(SHAPES[i % SHAPES.length], xAt(x), yAt(y), s.colour, `${s.name}, ${withUnit(show(x, p.x.format, locale), p.x.unit)}: ${withUnit(show(y, s.format, locale), s.unit)}`));
    });
    limitMarks();
    eventMarks(p.events ?? [], eventAt, false);
    return clip();
  }

  const count = p.categories.length;
  const band = (box.right - box.left) / Math.max(1, count);
  // A category's position is its index in the whole chart: a zoomed window's first is not 0.
  const first = p.window?.[0] ?? 0;
  ends = [first - 0.5, first + count - 0.5];
  const every = Math.max(1, Math.ceil((count * 64) / (box.right - box.left)));
  parts.push(`<g data-axis="x">${p.categories.map((c, i) => (i % every ? "" : xLabel(box.left + band * (i + 0.5), c))).join("")}${axisName}</g>`);
  // A category's event is at its middle; a span runs from its first category's band to its last's.
  const eventAt = (e: PlotEvent) =>
    e.to !== undefined ? { x0: box.left + band * Math.min(e.from, e.to), x1: box.left + band * (Math.max(e.from, e.to) + 1) } : { x0: box.left + band * (e.from + 0.5) };
  eventMarks(p.events ?? [], eventAt, true);
  if (p.type === "bar") {
    const inner = band * 0.8;
    const width = inner / p.series.length;
    p.series.forEach((s, j) =>
      s.values.forEach((v, i) => {
        if (v === null) return;
        const x = box.left + band * i + (band - inner) / 2 + width * j;
        const [a, b] = [yAt(Math.max(0, v)), yAt(Math.min(0, v))];
        marks.push(
          `<rect data-mark="bar" x="${n(x + 1)}" y="${n(a)}" width="${n(Math.max(1, width - 2))}" height="${n(Math.max(1, b - a))}" rx="2" fill="${s.colour}"><title>${esc(`${s.name}, ${p.categories[i]}: ${withUnit(show(v, s.format, locale), s.unit)}`)}</title></rect>`,
        );
      }),
    );
    limitMarks();
    eventMarks(p.events ?? [], eventAt, false);
    return clip();
  }
  p.series.forEach((s, j) => {
    const yAt = (v: number) => at(s)(v, box);
    // Each unbroken run of values thinned on its own, so a gap stays a gap; its share of the points as its share of the values.
    const runs: [number, number][][] = [];
    s.values.forEach((v, i) => {
      if (v === null) return;
      if (i === 0 || s.values[i - 1] === null) runs.push([]);
      runs.at(-1)!.push([i, v]);
    });
    const total = runs.reduce((t, r) => t + r.length, 0);
    const budget = pointsFor(box.right - box.left);
    const drawn = runs.map((r) => (total > budget ? lttb(r, Math.max(3, Math.round((budget * r.length) / total))).map((k) => r[k]) : r));
    const path = drawn.map((r) => r.map(([i, v], k) => `${k ? "L" : "M"}${n(box.left + band * (i + 0.5))} ${n(yAt(v))}`).join(" ")).join(" ");
    marks.push(`<path data-mark="line" d="${path}" fill="none" stroke="${s.colour}" stroke-width="2" stroke-linejoin="round"><title>${esc(s.name)}</title></path>`);
    if (total > MARKED) return;
    for (const [i, v] of drawn.flat()) marks.push(marker(SHAPES[j % SHAPES.length], box.left + band * (i + 0.5), yAt(v), s.colour, `${s.name}, ${p.categories[i]}: ${withUnit(show(v, s.format, locale), s.unit)}`));
  });
  limitMarks();
  eventMarks(p.events ?? [], eventAt, false);
  clip();
}

/**
 * A value axis over `values`: its ticks, their labels and where a value lies in the box. Bars stand on zero; lines and
 * points span their values. The ends the person set stand as set; one that would turn the axis around is left to the data.
 */
function valueScale(values: number[], range: YRange | undefined, fromZero: boolean, format: string, locale: string) {
  let [lo, hi] = extent(fromZero ? [0, ...values] : values);
  const own = { min: range?.min, max: range?.max };
  if (own.min !== undefined && own.max !== undefined && own.min >= own.max) own.min = own.max = undefined;
  if (own.min !== undefined && own.min >= hi) hi = own.min + Math.max(1, Math.abs(own.min) * 0.1);
  if (own.max !== undefined && own.max <= lo) lo = own.max - Math.max(1, Math.abs(own.max) * 0.1);
  [lo, hi] = [own.min ?? lo, own.max ?? hi];
  let ticks = niceTicks(lo, hi);
  const [y0, y1] = [own.min ?? ticks[0], own.max ?? ticks[ticks.length - 1]];
  ticks = ticks.filter((t) => t >= y0 - 1e-9 && t <= y1 + 1e-9);
  // A set end is labelled; a round tick too close to it to read beside it gives way.
  const gap = (y1 - y0) / 12;
  const ends = [own.min, own.max].filter((e): e is number => e !== undefined);
  ticks = [...ticks.filter((t) => ends.every((e) => t === e || Math.abs(t - e) >= gap)), ...ends.filter((e) => !ticks.includes(e))].sort((a, b) => a - b);
  return {
    ticks,
    labels: ticks.map((t) => tickLabel(t, format, locale, digitsOf(ticks))),
    at: (v: number, box: Box) => box.bottom - ((v - y0) / (y1 - y0)) * (box.bottom - box.top),
  };
}

function pie(p: Extract<Plot, { type: "pie" }>, parts: string[], top: number, width: number, height: number, locale: string) {
  const total = p.slices.reduce((t, s) => t + s.value, 0);
  const r = Math.min((height - top - 16) / 2, width / 3);
  const [cx, cy] = [16 + r, top + (height - top) / 2];
  // The first slice starts at twelve o'clock, turned clockwise by the pie's rotation.
  let angle = -Math.PI / 2 + ((p.rotation ?? 0) * Math.PI) / 180;
  const share = (v: number) => new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(v / total);
  p.slices.forEach((s, i) => {
    const sweep = (s.value / total) * 2 * Math.PI;
    const tip = `<title>${esc(`${s.label}: ${withUnit(show(s.value, p.series?.format ?? "", locale), p.series?.unit)} (${share(s.value)})`)}</title>`;
    if (p.slices.length === 1) parts.push(`<circle data-mark="slice" cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="${s.colour}">${tip}</circle>`);
    else {
      const [x1, y1] = [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
      const [x2, y2] = [cx + r * Math.cos(angle + sweep), cy + r * Math.sin(angle + sweep)];
      parts.push(
        `<path data-mark="slice" d="M${n(cx)} ${n(cy)} L${n(x1)} ${n(y1)} A${n(r)} ${n(r)} 0 ${sweep > Math.PI ? 1 : 0} 1 ${n(x2)} ${n(y2)} Z" fill="${s.colour}" stroke="${INK.surface}" stroke-width="2">${tip}</path>`,
      );
    }
    angle += sweep;
    const ly = top + 8 + i * 22;
    parts.push(`<rect x="${n(cx + r + 32)}" y="${ly}" width="10" height="10" rx="2" fill="${s.colour}"/>`);
    parts.push(`<text data-legend="" x="${n(cx + r + 48)}" y="${ly + 9}" font-size="12" fill="${INK.text}">${esc(`${s.label} ${share(s.value)}`)}</text>`);
  });
}
