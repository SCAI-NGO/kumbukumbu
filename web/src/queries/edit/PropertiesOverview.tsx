// SPDX-License-Identifier: AGPL-3.0-or-later
// A vault page's Properties tab (spec 5.8, T6; UX package spec §11.4): every property of the vault, the kinds of value
// found, how many notes have it, the type it is read as, a select whose change applies only after the confirmation
// that says what fits (T2), and the values that don't fit, which expand to their notes (T1). A plain table rather than
// a query's block: its rows are properties, not notes, so the block's row link, row menu and Show all have nothing to
// do here.
import { ChevronRight } from "lucide-react";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { titleOf } from "../../api/paths";
import { inputClass } from "../../components/form";
import { formatLocale, i18n } from "../../i18n/i18n";
import { usePathHref } from "../cells";
import { changedLine, confirmAnswer, confirmQuestion, isBuiltIn, typeName, UI_TYPES, uiTypeOf, useVaultPropertiesPort, type UiType, type VaultProperty } from "./vaultProperties";

const th = "border-b border-line px-3 py-1.5 text-left font-medium whitespace-nowrap text-muted";
const td = "border-b border-line px-3 py-1.5 align-top";
const buttonClass = "-mx-1 inline-flex min-h-8 items-center gap-1 rounded-[6px] px-1 text-left focus-visible:outline-2 focus-visible:outline-accent";
const smallButton = "flex min-h-10 items-center rounded-[6px] px-3.5 text-[0.84375rem] focus-visible:outline-2 focus-visible:outline-accent sm:min-h-8";

/** "date ×30, text ×1": the kinds of value as written, most first. */
export const kindsText = (p: VaultProperty) =>
  Object.entries(p.kinds)
    .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
    .map(([k, n]) => `${k} ×${n}`)
    .join(", ");

/** The values that don't fit the type the vault reads the property as (semantic text as text). */
const misfitsOf = (p: VaultProperty) => {
  const type = uiTypeOf(p);
  return type === null ? null : p.misfits[type === "semantic" ? "text" : type] ?? null;
};

/** "Auto · number": a property with no type is read as what its values look like, the detection named. */
const autoLabel = (p: VaultProperty) => (p.guess ? i18n.t("queries.overview.autoGuess", { type: typeName(p.guess) }) : i18n.t("queries.overview.auto"));

export default function PropertiesOverview({ vault }: { vault: string }) {
  const { t } = useTranslation();
  const port = useVaultPropertiesPort();
  const { properties, refusal } = port.use(vault);
  const [query, setQuery] = useState("");
  const [proposed, setProposed] = useState<{ name: string; type: UiType } | null>(null);
  const [said, setSaid] = useState<{ done: string } | { failed: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const href = usePathHref();

  if (properties === null) return <p className="text-muted">{t("queries.overview.reading", { vault })}</p>;
  const all = [...properties.values()];
  if (all.length === 0) return <p className="text-muted">{t("queries.overview.none", { vault })}</p>;
  const q = query.trim().toLowerCase();
  const rows = q ? all.filter((p) => p.name.toLowerCase().includes(q)) : all;
  // Only where something doesn't fit (UX package spec §0.12).
  const misfitColumn = all.some((p) => (misfitsOf(p)?.count ?? 0) > 0);
  const columns = misfitColumn ? 5 : 4;

  const toggle = (name: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (!next.delete(name)) next.add(name);
      return next;
    });
  const propose = (p: VaultProperty, value: string) => {
    setSaid(null);
    setProposed(value === "" || value === uiTypeOf(p) ? null : { name: p.name, type: value as UiType });
  };
  const apply = async () => {
    if (proposed === null) return;
    setBusy(true);
    try {
      await port.setType(vault, proposed.name, proposed.type);
      setSaid({ done: changedLine(proposed.name, proposed.type) });
      setProposed(null);
    } catch (e) {
      setSaid({ failed: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <input
        type="search"
        aria-label={t("queries.overview.search")}
        placeholder={t("queries.overview.search")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className={inputClass}
      />
      {rows.length === 0 ? (
        <p className="py-6 text-[0.875rem] text-muted">{t("queries.overview.noMatch", { query: query.trim() })}</p>
      ) : (
        <div className="overflow-x-auto rounded-[12px] border border-line">
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">{t("queries.overview.caption", { vault, n: all.length.toLocaleString(formatLocale()) })}</caption>
            <thead>
              <tr className="bg-surface-2">
                <th scope="col" className={th}>{t("queries.overview.property")}</th>
                <th scope="col" className={th}>{t("queries.overview.found")}</th>
                <th scope="col" className={`${th} text-right`}>{t("queries.overview.notes")}</th>
                <th scope="col" className={th}>{t("queries.overview.readAs")}</th>
                {misfitColumn && <th scope="col" className={th}>{t("queries.overview.dontFit")}</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                const type = uiTypeOf(p);
                const misfits = misfitsOf(p);
                const expanded = open.has(p.name);
                const asking = proposed?.name === p.name ? proposed.type : null;
                return (
                  <Fragment key={p.name}>
                    <tr>
                      <th scope="row" className={`${td} text-left font-mono font-normal text-text`}>
                        {p.name}
                      </th>
                      <td className={`${td} text-text-body`}>{kindsText(p)}</td>
                      <td className={`${td} text-right tabular-nums text-text-body`}>{p.notes.toLocaleString(formatLocale())}</td>
                      <td className={td}>
                        {isBuiltIn(p.name) ? (
                          <span className="text-muted">{t("queries.overview.listAlways")}</span>
                        ) : (
                          <select
                            aria-label={t("queries.overview.readAsLabel", { name: p.name })}
                            value={asking ?? type ?? ""}
                            disabled={refusal !== null || busy}
                            title={refusal ?? undefined}
                            onChange={(e) => propose(p, e.target.value)}
                            className="min-h-9 rounded-[8px] border border-line bg-surface-2 px-2 text-[0.875rem] text-text disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-accent"
                          >
                            {/* Once a type is set, the vault's types.json names it: there is no going back to Auto here. */}
                            {type === null && <option value="">{autoLabel(p)}</option>}
                            {UI_TYPES.map(({ type }) => (
                              <option key={type} value={type}>
                                {t(`queries.types.label.${type}`)}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                      {misfitColumn && (
                        <td className={td}>
                          {misfits && misfits.count > 0 && (
                            <>
                              <button type="button" aria-expanded={expanded} onClick={() => toggle(p.name)} className={`${buttonClass} text-warning`}>
                                <ChevronRight size={14} aria-hidden className={expanded ? "rotate-90" : ""} />
                                {t("queries.overview.misfits", { count: misfits.count, n: misfits.count.toLocaleString(formatLocale()) })}
                              </button>
                              {expanded && (
                                <ul aria-label={t("queries.overview.misfitValues", { name: p.name })} className="mt-1 flex flex-col gap-1">
                                  {misfits.notes.map((n) => (
                                    <li key={n.path}>
                                      <Link to={href(`/${vault}${n.path}`)} className="text-accent-text underline underline-offset-[3px]">
                                        {titleOf(n.path)}
                                      </Link>
                                      <span className="text-muted">{` ('${n.value}')`}</span>
                                    </li>
                                  ))}
                                  {misfits.count > misfits.notes.length && <li className="text-muted">{t("queries.overview.more", { n: (misfits.count - misfits.notes.length).toLocaleString(formatLocale()) })}</li>}
                                </ul>
                              )}
                            </>
                          )}
                        </td>
                      )}
                    </tr>
                    {asking !== null && (
                      <tr>
                        <td colSpan={columns} className={td}>
                          <div role="group" aria-label={confirmQuestion(p, asking)} className="flex flex-col gap-2 rounded-[8px] border border-accent/40 bg-surface px-3 py-2.5">
                            <p className="text-[0.875rem] text-text">{confirmQuestion(p, asking)}</p>
                            <p className="text-[0.8125rem] text-text-body">{confirmAnswer(p, asking)}</p>
                            <div className="flex flex-wrap gap-2">
                              <button type="button" disabled={busy} onClick={() => void apply()} className={`${smallButton} bg-accent font-bold text-on-accent`}>
                                {t("queries.overview.changeType")}
                              </button>
                              <button type="button" onClick={() => setProposed(null)} className={`${smallButton} border border-line text-text`}>
                                {t("common.cancel")}
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {refusal !== null && <p className="text-[0.78125rem] text-muted">{refusal}</p>}
      {said && "done" in said && (
        <p role="status" className="text-[0.8125rem] text-text-body">
          {said.done}
        </p>
      )}
      {said && "failed" in said && (
        <p role="alert" className="text-[0.8125rem] text-warning">
          {said.failed}
        </p>
      )}
    </div>
  );
}
