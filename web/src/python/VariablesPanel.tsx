// SPDX-License-Identifier: AGPL-3.0-or-later
// The variables of a note's Python (Python session tools spec §4): name, type, shape and size, a frame's first rows on
// click. Asked of the session when it is idle, again after each run; gone with Restart, as the session's variables are.
import { X } from "lucide-react";
import { Fragment, useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { storageText } from "../api/storage";
import { formatLocale } from "../i18n/i18n";
import { useNoteSession, useSessionChanges } from "./PythonBar";
import { Table } from "./PythonOutput";
import type { Head, PythonSession, Variable } from "./session";

// The notes whose panel is open, by path: the note's bar, its menu and the palette open and close the same one.
const opened = new Set<string>();
const listeners = new Set<() => void>();

/** Opens the note's variables panel, or closes it. */
export function toggleVariables(path: string) {
  if (!opened.delete(path)) opened.add(path);
  for (const l of [...listeners]) l();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Whether the note's variables panel is open. */
export function useVariablesOpen(path: string | null): boolean {
  return useSyncExternalStore(subscribe, () => path !== null && opened.has(path));
}

/** The note's variables under its bar, for as long as it is open. */
export default function VariablesPanel({ path, onClose }: { path: string; onClose(): void }) {
  return <Variables session={useNoteSession(path)} onClose={onClose} />;
}

const shapeText = (shape: number[]) => shape.map((n) => n.toLocaleString(formatLocale())).join(" × ");

export function Variables({ session, onClose }: { session: PythonSession | null; onClose(): void }) {
  const { t } = useTranslation();
  const { alive, version } = useSessionChanges(session);
  const [variables, setVariables] = useState<Variable[] | null>(null);
  const [open, setOpen] = useState<{ name: string; head: Head | null } | null>(null);

  useEffect(() => {
    if (!session || !alive) {
      setVariables(null);
      setOpen(null);
      return;
    }
    // While a run goes the session answers nothing: the list stays as it was, and the run's end asks again.
    let current = true;
    void session.inspect({ what: "variables" }).then((v) => {
      if (current && v) setVariables(v);
    });
    return () => {
      current = false;
    };
  }, [session, alive, version]);

  // A frame opened shows its rows as they are after the run.
  useEffect(() => {
    if (!session || !open) return;
    let current = true;
    void session.inspect({ what: "head", name: open.name }).then((head) => {
      if (current) setOpen((o) => (o?.name === open.name ? { name: o.name, head } : o));
    });
    return () => {
      current = false;
    };
    // Asked again for another frame, or after a run; not when its own answer comes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, open?.name, version]);

  return (
    <section aria-label={t("python.variables.label")} className="max-h-[40vh] flex-none overflow-auto border-b border-line bg-surface text-sm print:hidden">
      <div className="flex items-center gap-2 py-1 pr-1.5 pl-3.5">
        <h2 className="flex-1 text-[0.8125rem] font-semibold text-text">{t("python.variables.label")}</h2>
        <button
          type="button"
          aria-label={t("python.variables.close")}
          title={t("python.variables.close")}
          onClick={onClose}
          className="flex size-9 items-center justify-center rounded-[6px] text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
        >
          <X size={16} aria-hidden />
        </button>
      </div>
      <div className="px-3.5 pb-2 text-text-body">
        {!alive ? (
          <p className="text-[0.8125rem] text-muted">{t("python.variables.notStarted")}</p>
        ) : variables === null ? null : variables.length === 0 ? (
          <p className="text-[0.8125rem] text-muted">{t("python.variables.none")}</p>
        ) : (
          <table className="w-full border-collapse text-[0.8125rem] [&_td]:py-1 [&_td]:pr-3 [&_td]:align-top [&_th]:pr-3 [&_th]:pb-1 [&_th]:text-left [&_th]:font-medium [&_th]:text-muted">
            <caption className="sr-only">{t("python.variables.caption")}</caption>
            <thead>
              <tr>
                <th scope="col">{t("python.variables.name")}</th>
                <th scope="col">{t("python.variables.type")}</th>
                <th scope="col">{t("python.variables.shape")}</th>
                <th scope="col">{t("python.variables.size")}</th>
              </tr>
            </thead>
            <tbody>
              {variables.map((v) => {
                const expanded = open?.name === v.name;
                return (
                  <Fragment key={v.name}>
                    <tr className="border-t border-line">
                      <td className="font-mono">
                        {v.frame ? (
                          <button
                            type="button"
                            aria-expanded={expanded}
                            onClick={() => setOpen(expanded ? null : { name: v.name, head: null })}
                            className="rounded-[4px] text-accent-text underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent"
                          >
                            {v.name}
                          </button>
                        ) : (
                          v.name
                        )}
                        {v.value && <span className="block break-all text-muted">= {v.value}</span>}
                      </td>
                      <td className="font-mono">{v.type}</td>
                      <td className="whitespace-nowrap tabular-nums">{v.shape ? shapeText(v.shape) : ""}</td>
                      <td className="whitespace-nowrap tabular-nums">{v.size === null ? "" : storageText(v.size)}</td>
                    </tr>
                    {expanded && open.head && (
                      <tr>
                        <td colSpan={4}>
                          <Table item={{ kind: "table", ...open.head }} caption={t("python.variables.head", { name: v.name })} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
