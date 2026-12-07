// SPDX-License-Identifier: AGPL-3.0-or-later
import { TriangleAlert } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { isAttachment, titleOf, viewUrl } from "../api/paths";
import { useNoteHref } from "../shell/openInPane";
import { useInWindow } from "../windows/context";
import type { Cell } from "./contract";
import { cellText, durationWords, formatDate, formatNumber, linkName } from "./format";

/** Chips a list shows before "+n" (F2). */
const LIST_CHIPS = 3;

const linkClass = "text-accent-text underline decoration-accent/45 underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent";
const missingClass = "text-muted underline decoration-dim decoration-dashed underline-offset-[3px]";

/** Where a path of the vault opens: a note in its pane, an attachment in the viewer. */
export function usePathHref(): (path: string) => string {
  const noteHref = useNoteHref();
  return (path: string) => (isAttachment(path) ? viewUrl(path) : noteHref(path));
}

/** A link or file cell: a wikilink, as in a note; a link to nothing stays its name, dashed, as a missing link does. */
function PathLink({ path, name, resolved }: { path: string; name: string; resolved: boolean }) {
  const href = usePathHref();
  const inWindow = useInWindow();
  if (!resolved) return <span className={missingClass}>{name}</span>;
  return (
    <Link to={href(path)} replace={inWindow} data-note-path={isAttachment(path) ? undefined : path} className={linkClass}>
      {name}
    </Link>
  );
}

/** Whether a cell lines up at the end: numbers, so their digits stand under each other (F2). */
export const alignsEnd = (cell: Cell) => cell.t === "number" || cell.t === "duration";

/**
 * One cell by its type (F2): plain text always, never Markdown or HTML (React escapes it). An error cell is a button
 * that opens its message in a row under it (F3), named by the message, so a screen reader hears it without opening.
 */
export function CellView(props: { cell: Cell; errorOpen?: boolean; onToggleError?: () => void }) {
  const { t } = useTranslation();
  const { cell } = props;
  switch (cell.t) {
    case "null":
      return null;
    case "text":
      return <>{cell.v}</>;
    case "regex":
      return <code className="font-mono text-[0.9em]">{cell.v}</code>;
    case "checkbox":
      return (
        <span role="img" aria-label={cell.v ? t("common.yes") : t("common.no")} className={cell.v ? "text-success" : "text-dim"}>
          {cell.v ? "✓" : "–"}
        </span>
      );
    case "number":
      return <>{formatNumber(cell.v)}</>;
    case "date":
      return <DateCell v={cell.v} time={cell.time} />;
    case "duration":
      return <>{durationWords(cell)}</>;
    case "list":
      return <ListCell items={cell.v} />;
    case "object":
      return <ObjectCell cell={cell} />;
    case "link":
      return <PathLink path={cell.path} name={linkName(cell)} resolved={cell.resolved} />;
    case "file":
      return <PathLink path={cell.path} name={titleOf(cell.path)} resolved />;
    case "error":
      return (
        <button
          type="button"
          aria-expanded={props.errorOpen ?? false}
          aria-label={t("queries.format.error", { message: cell.message })}
          data-print="keep"
          onClick={props.onToggleError}
          className="inline-flex min-h-8 items-center gap-1 rounded-[6px] text-warning focus-visible:outline-2 focus-visible:outline-accent"
        >
          <TriangleAlert size={14} aria-hidden />
          {t("queries.cells.error")}
        </button>
      );
  }
}

/** A date in the reader's format; the raw value in its tooltip and on a tap (F2). */
function DateCell({ v, time }: { v: string; time: boolean }) {
  const [raw, setRaw] = useState(false);
  return (
    <time dateTime={v} title={v} onClick={() => setRaw((r) => !r)} className="cursor-default">
      {raw ? v : formatDate(v, time)}
    </time>
  );
}

function ListCell({ items }: { items: readonly Cell[] }) {
  const { t } = useTranslation();
  if (items.length === 0) return null;
  const shown = items.slice(0, LIST_CHIPS);
  const more = items.length - shown.length;
  return (
    <span className="inline-flex flex-wrap gap-1" title={more > 0 ? items.map((c) => cellText(c)).join(", ") : undefined}>
      {shown.map((c, i) => (
        <span key={i} className="rounded-[4px] bg-surface-2 px-1.5 py-0.5 text-[0.75rem] text-text-body">
          {c.t === "link" || c.t === "file" ? <CellView cell={c} /> : cellText(c)}
        </span>
      ))}
      {more > 0 && (
        <span className="px-1 py-0.5 text-[0.75rem] text-muted">
          +{more}
          <span className="sr-only">{t("queries.cells.more", { items: items.slice(LIST_CHIPS).map((c) => cellText(c)).join(", ") })}</span>
        </span>
      )}
    </span>
  );
}

/** An object as `{…}`, its keys and values on a tap (F2). */
function ObjectCell({ cell }: { cell: Extract<Cell, { t: "object" }> }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={open ? undefined : t("queries.cells.object", { count: cell.v.length, n: cell.v.length })}
      data-print="keep"
      onClick={() => setOpen((o) => !o)}
      className="rounded-[4px] text-left font-mono text-[0.9em] text-text-body focus-visible:outline-2 focus-visible:outline-accent"
    >
      {open ? cellText(cell) : "{…}"}
    </button>
  );
}
