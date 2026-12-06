// SPDX-License-Identifier: AGPL-3.0-or-later
import type { QueryParam } from "eidolon-core/query/query";
import { Table } from "lucide-react";
import { useId, useState } from "react";
import { defaultTexts } from "./params";

const actionClass = "min-h-9 rounded-[8px] border border-line px-3 font-medium text-text focus-visible:outline-2 focus-visible:outline-accent";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * The query note's indicator (G1): "Query · 5 parameters" in the window bar ("Query" on a phone), opening the parameter
 * schema in words, with Edit in Write; with Q5, how many notes embed it. The properties box hides `type` and `params`
 * in Read mode, so this is where they are read. Edit in Write (`onEdit`) and Edit query… (`onEditQuery`, the dialog of
 * spec 5.5 on its first block) only where the note may be written.
 */
export default function QueryInfo(props: { params: readonly QueryParam[]; compact?: boolean; usedIn?: number | null; onEdit?(): void; onEditQuery?(): void }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const { params } = props;
  const label = props.compact ? "Query" : params.length > 0 ? `Query · ${plural(params.length, "parameter")}` : "Query";
  return (
    <div className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
        className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-line px-2.5 text-[0.8125rem] text-text-body focus-visible:outline-2 focus-visible:outline-accent"
      >
        <Table size={14} aria-hidden className="text-accent" />
        {label}
      </button>
      {open && (
        <div id={id} role="region" aria-label="Query parameters" onKeyDown={(e) => e.key === "Escape" && setOpen(false)} className="absolute right-0 z-[40] mt-1.5 w-80 max-w-[calc(100vw-2rem)] rounded-[12px] border border-line bg-surface-2 p-3 text-sm shadow-lg">
          {params.length === 0 ? (
            <p className="text-muted">This query takes no parameters.</p>
          ) : (
            <dl className="flex flex-col gap-2.5">
              {params.map((p) => {
                const fallback = defaultTexts(p);
                const facts = [p.type, p.required ? "required" : fallback !== null ? `default ${fallback.join(", ") || "empty"}` : "optional", p.options.length > 0 && `one of ${p.options.join(", ")}`].filter(Boolean);
                return (
                  <div key={p.name}>
                    <dt className="font-mono text-[0.8125rem] text-text">{p.name}</dt>
                    <dd className="text-[0.8125rem] text-muted">{facts.join(" · ")}</dd>
                    {p.description !== null && <dd className="text-[0.8125rem] text-text-body">{p.description}</dd>}
                  </div>
                );
              })}
            </dl>
          )}
          {props.usedIn != null && <p className="mt-2.5 text-[0.8125rem] text-muted">Used in {plural(props.usedIn, "note")}</p>}
          {(props.onEdit || props.onEditQuery) && (
            <div className="mt-3 flex flex-wrap gap-2">
              {props.onEditQuery && (
                <button type="button" onClick={props.onEditQuery} className={actionClass}>
                  Edit query…
                </button>
              )}
              {props.onEdit && (
                <button type="button" onClick={props.onEdit} className={actionClass}>
                  Edit in Write
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
