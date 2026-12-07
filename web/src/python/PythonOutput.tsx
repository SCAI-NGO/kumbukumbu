// SPDX-License-Identifier: AGPL-3.0-or-later
// A python block's output (preview spec §5.2): text as text, tables the app builds from column data, figures from PNG
// bytes. Nothing from Python is rendered as HTML or Markdown.
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { labelClass } from "../components/form";
import { formatLocale } from "../i18n/i18n";
import type { Column, Frame } from "./columns";
import type { FromWorker } from "./protocol";

export type OutputItem =
  | { kind: "text"; stream: "stdout" | "stderr" | "value"; text: string }
  | { kind: "table"; frame: Frame; total: number; totalColumns: number }
  | { kind: "figure"; url: string; png: ArrayBuffer; alt: string }
  | { kind: "error"; traceback: string };

/** What a message of a run adds to the output, if anything: text of a stream runs on in its last item. */
function added(items: OutputItem[], m: FromWorker): OutputItem[] | null {
  if (!("kind" in m)) return null;
  switch (m.kind) {
    case "out":
    case "value": {
      const stream = m.kind === "value" ? "value" : m.stream;
      const last = items.at(-1);
      if (m.kind === "out" && last?.kind === "text" && last.stream === stream) return [...items.slice(0, -1), { ...last, text: last.text + m.text }];
      return [...items, { kind: "text", stream, text: m.text }];
    }
    case "table":
      return [...items, { kind: "table", frame: m.frame, total: m.total, totalColumns: m.totalColumns }];
    case "figure":
      return [...items, { kind: "figure", url: URL.createObjectURL(new Blob([m.png], { type: "image/png" })), png: m.png, alt: m.alt }];
    case "error":
      return [...items, { kind: "error", traceback: m.traceback }];
    default:
      return null;
  }
}

const revoke = (items: OutputItem[]) => {
  for (const item of items) if (item.kind === "figure") URL.revokeObjectURL(item.url);
};

/** A block's output: `take` adds a run's message, `clear` empties it; figures' URLs are revoked on clear and unmount. */
export function useOutput() {
  const [items, setItems] = useState<OutputItem[]>([]);
  const current = useRef<OutputItem[]>([]);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      revoke(current.current);
      current.current = [];
    };
  }, []);
  const take = useCallback((m: FromWorker) => {
    if (!live.current) return;
    const next = added(current.current, m);
    if (!next) return;
    current.current = next;
    setItems(next);
  }, []);
  const clear = useCallback(() => {
    revoke(current.current);
    current.current = [];
    setItems([]);
  }, []);
  return { items, take, clear };
}

/** A cell as text, booleans as Python writes them. */
const cellText = (v: Column["values"][number]) => (v === null ? "" : typeof v === "boolean" ? (v ? "True" : "False") : String(v));

/** A table of a run (`n` its number in the block), or with a `caption` of its own (the variables panel's first rows). */
export function Table({ item, n = 0, caption }: { item: Extract<OutputItem, { kind: "table" }>; n?: number; caption?: string }) {
  const { t } = useTranslation();
  const count = new Intl.NumberFormat(formatLocale());
  const { columns, index } = item.frame;
  const rows = columns[0]?.values.length ?? 0;
  const shown = { rows: count.format(rows), totalRows: count.format(item.total), columns: count.format(columns.length), totalColumns: count.format(item.totalColumns) };
  const cutRows = rows < item.total;
  const cutColumns = columns.length < item.totalColumns;
  const cut = cutRows && cutColumns ? t("python.output.showingBoth", shown) : cutRows ? t("python.output.showingRows", shown) : cutColumns ? t("python.output.showingColumns", shown) : null;
  return (
    <div className="my-2">
      <div className="overflow-x-auto">
        <table className="border-collapse font-mono text-[0.78125rem] [&_td]:border [&_td]:border-line [&_td]:px-2 [&_td]:py-0.5 [&_th]:border [&_th]:border-line [&_th]:px-2 [&_th]:py-0.5 [&_th]:text-left">
          <caption className="pb-1 text-left font-sans text-[0.8125rem] text-muted">{caption ?? t("python.output.caption", { number: n, count: item.total, n: count.format(item.total) })}</caption>
          <thead>
            <tr>
              {columns.map((c, i) => (
                <th key={i} scope="col" className="font-semibold text-text">
                  {c.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rows }, (_, r) => (
              <tr key={r}>
                {columns.map((c, i) =>
                  i === 0 && index !== undefined ? (
                    <th key={i} scope="row" className="font-normal text-text">
                      {cellText(c.values[r])}
                    </th>
                  ) : (
                    <td key={i} className={c.kind === "number" ? "text-right tabular-nums" : undefined}>
                      {cellText(c.values[r])}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {cut && <p className="mt-1 text-[0.8125rem] text-muted">{cut}</p>}
    </div>
  );
}

/**
 * A figure with its text shown under it, as Keep output writes it: nothing kept is hidden from the reader (spec §7.2).
 * The caption names the figure (also by aria-labelledby, which every reader follows), so the image's own alt is empty
 * and the text is read once.
 */
function Figure({ item }: { item: Extract<OutputItem, { kind: "figure" }> }) {
  const caption = useId();
  return (
    <figure aria-labelledby={caption} className="my-2">
      <img src={item.url} alt="" className="h-auto max-w-full rounded-[6px] bg-white" />
      <figcaption id={caption} className="mt-1 text-[0.8125rem] text-muted">
        {item.alt}
      </figcaption>
    </figure>
  );
}

const preClass = "my-1 overflow-x-auto font-mono text-[0.78125rem] leading-[1.6] whitespace-pre-wrap break-words";

/** The output of a run, in the order it came. */
export function PythonOutput({ items }: { items: OutputItem[] }) {
  const { t } = useTranslation();
  let tables = 0;
  return (
    <div role="group" aria-label={t("python.output.label")} className="px-3.5 py-2 text-text-body">
      {items.map((item, i) => {
        switch (item.kind) {
          case "text":
            return item.stream === "stderr" ? (
              <div key={i} className="my-1">
                <span className={labelClass}>stderr</span>
                <pre className={`${preClass} mt-0 text-warning`}>{item.text.replace(/\n$/, "")}</pre>
              </div>
            ) : (
              <pre key={i} className={preClass}>
                {item.text.replace(/\n$/, "")}
              </pre>
            );
          case "error":
            return (
              <pre key={i} className={`${preClass} text-warning`}>
                {item.traceback.replace(/\n$/, "")}
              </pre>
            );
          case "table":
            return <Table key={i} item={item} n={++tables} />;
          case "figure":
            return <Figure key={i} item={item} />;
        }
      })}
    </div>
  );
}
