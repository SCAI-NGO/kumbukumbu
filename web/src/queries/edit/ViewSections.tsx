// SPDX-License-Identifier: AGPL-3.0-or-later
// The dialog's Columns, Order and Limit sections for one view (spec 5.5, C2, C3): the columns in their order, the sort
// and the group with directions in words, and how many rows the view shows.
import type { PropertyType } from "eidolon-core/query/propertyTypes";
import type { TFunction } from "i18next";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { secondaryButtonClass } from "../../components/form";
import type { Direction, SortKey, ViewDraft } from "./views";

const fieldClass = "min-h-9 rounded-[8px] border border-line bg-surface px-2 text-text focus-visible:outline-2 focus-visible:outline-accent";
const iconButton = "flex size-9 flex-none items-center justify-center rounded-[8px] text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40";
const heading = "text-base font-semibold text-text";

/** The directions in words, by the column's type (C3). */
export function directionWords(type: PropertyType | null, t: TFunction): Record<Direction, string> {
  if (type === "date" || type === "datetime") return { ASC: t("queries.views.earliestFirst"), DESC: t("queries.views.latestFirst") };
  if (type === "number") return { ASC: t("queries.views.smallestFirst"), DESC: t("queries.views.largestFirst") };
  if (type === "checkbox") return { ASC: t("queries.views.untickedFirst"), DESC: t("queries.views.tickedFirst") };
  return { ASC: t("queries.views.aToZ"), DESC: t("queries.views.zToA") };
}

// `note.status` and `status` name the same property; a type is looked up by the bare name.
const bare = (column: string) => (column.startsWith("note.") ? column.slice(5) : column);

export default function ViewSections({
  view,
  candidates,
  typeOf,
  onChange,
}: {
  view: ViewDraft;
  /** Columns that can be added: the vault's properties, `file.*` and the base's formulas. */
  candidates: readonly string[];
  typeOf(property: string): PropertyType | null;
  onChange(view: ViewDraft): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [adding, setAdding] = useState("");
  const moved = useRef<{ column: string; up: boolean } | null>(null);
  const columns = view.order;
  const set = (over: Partial<ViewDraft>) => onChange({ ...view, ...over });
  const move = (i: number, by: number) => {
    const order = [...columns];
    const [c] = order.splice(i, 1);
    order.splice(i + by, 0, c!);
    moved.current = { column: c!, up: by < 0 };
    set({ order });
  };
  // Focus stays on the arrow that moved the column; at the end of the list that arrow turns off and would drop the
  // focus to the page, so the other one takes it.
  const keepsFocus = (i: number, up: boolean) => {
    const atEnd = moved.current!.up ? i === 0 : i === columns.length - 1;
    return up === (moved.current!.up !== atEnd);
  };
  const add = () => {
    const c = adding.trim();
    if (c === "" || columns.includes(c)) return;
    set({ order: [...columns, c] });
    setAdding("");
  };
  // The columns first, then anything else the base could sort or group by.
  const sortable = [...new Set([...columns, ...candidates])];
  const sortKey = view.sort[0] ?? null;
  const words = (k: SortKey | null) => directionWords(k ? typeOf(bare(k.property)) : null, t);

  return (
    <>
      <section aria-labelledby={`${id}-columns`} className="flex flex-col gap-2">
        <h3 id={`${id}-columns`} className={heading}>
          {t("queries.views.columns")}
        </h3>
        {columns.length === 0 && <p className="text-muted">{t("queries.views.defaultColumns")}</p>}
        <ol aria-label={t("queries.views.columns")} className="flex flex-col gap-1">
          {columns.map((c, i) => (
            <li key={c} className="flex items-center gap-1">
              <span className="min-w-0 flex-1 truncate font-mono text-[0.8125rem] text-text">{c}</span>
              <button
                type="button"
                aria-label={t("queries.views.moveUp", { column: c })}
                disabled={i === 0}
                ref={(el) => {
                  if (el && moved.current?.column === c && keepsFocus(i, true)) el.focus();
                }}
                onClick={() => move(i, -1)}
                className={iconButton}
              >
                <ArrowUp size={16} aria-hidden />
              </button>
              <button
                type="button"
                aria-label={t("queries.views.moveDown", { column: c })}
                disabled={i === columns.length - 1}
                ref={(el) => {
                  if (el && moved.current?.column === c && keepsFocus(i, false)) el.focus();
                }}
                onClick={() => move(i, 1)}
                className={iconButton}
              >
                <ArrowDown size={16} aria-hidden />
              </button>
              <button type="button" aria-label={t("queries.views.remove", { column: c })} onClick={() => set({ order: columns.filter((x) => x !== c) })} className={iconButton}>
                <X size={16} aria-hidden />
              </button>
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap items-center gap-2">
          <input
            aria-label={t("queries.views.columnToAdd")}
            list={`${id}-candidates`}
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              add();
            }}
            className={`${fieldClass} w-48`}
          />
          <datalist id={`${id}-candidates`}>
            {candidates.filter((c) => !columns.includes(c)).map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <button type="button" onClick={add} className={`${secondaryButtonClass} inline-flex w-auto items-center gap-1.5`}>
            <Plus size={16} aria-hidden /> {t("queries.views.addColumn")}
          </button>
        </div>
      </section>

      <section aria-labelledby={`${id}-order`} className="flex flex-col gap-2">
        <h3 id={`${id}-order`} className={heading}>
          {t("queries.views.order")}
        </h3>
        <p className="flex flex-wrap items-center gap-2 text-text">
          <span>{t("queries.views.sortBy")}</span>
          <select
            aria-label={t("queries.views.sortBy")}
            value={sortKey?.property ?? ""}
            onChange={(e) => set({ sort: e.target.value === "" ? [] : [{ property: e.target.value, direction: sortKey?.direction ?? "ASC" }, ...view.sort.slice(1)] })}
            className={fieldClass}
          >
            <option value="">{t("queries.views.asFound")}</option>
            {[...new Set([...(sortKey ? [sortKey.property] : []), ...sortable])].map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          {sortKey && (
            <select aria-label={t("queries.views.sortDirection")} value={sortKey.direction} onChange={(e) => set({ sort: [{ ...sortKey, direction: e.target.value as Direction }, ...view.sort.slice(1)] })} className={fieldClass}>
              <option value="ASC">{words(sortKey).ASC}</option>
              <option value="DESC">{words(sortKey).DESC}</option>
            </select>
          )}
        </p>
        {view.sort.length > 1 && <p className="text-sm text-muted">{t("queries.views.thenBy", { columns: view.sort.slice(1).map((k) => k.property).join(", ") })}</p>}
        <p className="flex flex-wrap items-center gap-2 text-text">
          <span>{t("queries.views.groupBy")}</span>
          <select
            aria-label={t("queries.views.groupBy")}
            value={view.groupBy?.property ?? ""}
            onChange={(e) => set({ groupBy: e.target.value === "" ? null : { property: e.target.value, direction: view.groupBy?.direction ?? "ASC" } })}
            className={fieldClass}
          >
            <option value="">{t("queries.views.nothing")}</option>
            {[...new Set([...(view.groupBy ? [view.groupBy.property] : []), ...sortable])].map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          {view.groupBy && (
            <select aria-label={t("queries.views.groupDirection")} value={view.groupBy.direction} onChange={(e) => set({ groupBy: { ...view.groupBy!, direction: e.target.value as Direction } })} className={fieldClass}>
              <option value="ASC">{words(view.groupBy).ASC}</option>
              <option value="DESC">{words(view.groupBy).DESC}</option>
            </select>
          )}
        </p>
      </section>

      <section aria-labelledby={`${id}-limit`} className="flex flex-col gap-2">
        <h3 id={`${id}-limit`} className={heading}>
          {t("queries.views.limit")}
        </h3>
        <p className="flex flex-wrap items-center gap-2 text-text">
          <label htmlFor={`${id}-limit-field`}>{t("queries.views.showAtMost")}</label>
          <input
            id={`${id}-limit-field`}
            inputMode="numeric"
            value={view.limit === null ? "" : String(view.limit)}
            placeholder={t("queries.views.all")}
            aria-describedby={`${id}-limit-unit`}
            onChange={(e) => {
              const t = e.target.value.trim();
              if (t === "") set({ limit: null });
              else if (/^\d+$/.test(t) && Number(t) > 0) set({ limit: Number(t) });
            }}
            className={`${fieldClass} w-20`}
          />
          <span id={`${id}-limit-unit`}>{t("queries.views.rows")}</span>
        </p>
      </section>
    </>
  );
}
