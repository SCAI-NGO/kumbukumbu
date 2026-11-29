// SPDX-License-Identifier: AGPL-3.0-or-later
// Settings › Vaults › Properties (spec 5.8, T6): every property of a vault, the type it is read as (the type menu,
// with its confirmation, T2), the kinds of value found, how many notes have it, and the values that don't fit, which
// expand to their notes (T1). A plain table rather than a query's block: its rows are properties, not notes, so the
// block's row link, row menu and Show all have nothing to do here.
import { ChevronRight } from "lucide-react";
import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { titleOf } from "../../api/paths";
import { usePathHref } from "../cells";
import PropertyTypeMenu from "./PropertyTypeMenu";
import { isBuiltIn, typeName, uiTypeOf, useVaultPropertiesPort, type UiType, type VaultProperty } from "./vaultProperties";

const th = "border-b border-line px-3 py-1.5 text-left font-medium whitespace-nowrap text-muted";
const td = "border-b border-line px-3 py-1.5 align-top";
const buttonClass = "-mx-1 inline-flex min-h-8 items-center gap-1 rounded-[6px] px-1 text-left focus-visible:outline-2 focus-visible:outline-accent";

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

export default function PropertiesOverview({ vault }: { vault: string }) {
  const port = useVaultPropertiesPort();
  const { properties, refusal } = port.use(vault);
  const [menu, setMenu] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const href = usePathHref();
  const id = useId();

  if (properties === null) return <p className="text-muted">Reading the properties of {vault}…</p>;
  const rows = [...properties.values()];
  if (rows.length === 0) return <p className="text-muted">No note in {vault} has properties yet.</p>;

  const toggle = (name: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (!next.delete(name)) next.add(name);
      return next;
    });

  return (
    <div className="overflow-x-auto rounded-[12px] border border-line">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">{`Properties of ${vault} · ${rows.length}`}</caption>
        <thead>
          <tr className="bg-surface-2">
            <th scope="col" className={th}>Property</th>
            <th scope="col" className={th}>Read as</th>
            <th scope="col" className={th}>Values found</th>
            <th scope="col" className={`${th} text-right`}>Notes</th>
            <th scope="col" className={th}>{"Don't fit"}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => {
            const type = uiTypeOf(p);
            const misfits = misfitsOf(p);
            const expanded = open.has(p.name);
            const menuId = `${id}-${p.name}-menu`;
            return (
              <tr key={p.name}>
                <th scope="row" className={`${td} text-left font-normal text-text`}>
                  {p.name}
                </th>
                <td className={td}>
                  {isBuiltIn(p.name) ? (
                    <span className="text-muted">List, always</span>
                  ) : (
                    <>
                      <button
                        type="button"
                        aria-expanded={menu === p.name}
                        aria-controls={menu === p.name ? menuId : undefined}
                        aria-label={`Type of ${p.name}: ${type === null ? (p.guess ? `not set, looks like ${typeName(p.guess)}` : "not set") : typeName(type)}`}
                        onClick={() => setMenu(menu === p.name ? null : p.name)}
                        className={`${buttonClass} ${type === null ? "text-muted" : "text-text"}`}
                      >
                        {type === null ? (p.guess ? `Not set · looks like ${typeName(p.guess)}` : "Not set") : typeName(type)}
                      </button>
                      {menu === p.name && (
                        <div className="mt-2 min-w-72">
                          <PropertyTypeMenu id={menuId} property={p} refusal={refusal} onChange={(to: UiType) => port.setType(vault, p.name, to)} onClose={() => setMenu(null)} />
                        </div>
                      )}
                    </>
                  )}
                </td>
                <td className={`${td} text-text-body`}>{kindsText(p)}</td>
                <td className={`${td} text-right tabular-nums text-text-body`}>{p.notes.toLocaleString("en-GB")}</td>
                <td className={td}>
                  {!misfits || misfits.count === 0 ? (
                    <span className="text-muted">{type === null ? "" : "All fit"}</span>
                  ) : (
                    <>
                      <button type="button" aria-expanded={expanded} onClick={() => toggle(p.name)} className={`${buttonClass} text-warning`}>
                        <ChevronRight size={14} aria-hidden className={expanded ? "rotate-90" : ""} />
                        {`⚠ ${misfits.count} ${misfits.count === 1 ? "doesn't" : "don't"} fit`}
                      </button>
                      {expanded && (
                        <ul aria-label={`Values of ${p.name} that don't fit`} className="mt-1 flex flex-col gap-1">
                          {misfits.notes.map((n) => (
                            <li key={n.path}>
                              <Link to={href(`/${vault}${n.path}`)} className="text-accent-text underline underline-offset-[3px]">
                                {titleOf(n.path)}
                              </Link>
                              <span className="text-muted">{` ('${n.value}')`}</span>
                            </li>
                          ))}
                          {misfits.count > misfits.notes.length && <li className="text-muted">{`and ${misfits.count - misfits.notes.length} more`}</li>}
                        </ul>
                      )}
                    </>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
