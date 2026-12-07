// SPDX-License-Identifier: AGPL-3.0-or-later
// The filter of a new source in From a source… (import filters spec §5.4): an optional select of the built-ins and the
// vault's filters, what the chosen one does, and a field for each of its parameters.
import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { FilterListed, FilterParam } from "../../api/fetchSites";

export default function SourceFilterFields({
  vault,
  filters,
  chosen,
  values,
  field,
  onChoose,
  onValue,
}: {
  vault: string;
  filters: readonly FilterListed[];
  /** The chosen filter's name, "" for none. */
  chosen: string;
  values: Readonly<Record<string, string>>;
  /** The dialog's class for a text field. */
  field: string;
  onChoose(name: string): void;
  onValue(name: string, value: string): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const filter = filters.find((f) => f.name === chosen);
  const inVault = (name: string) => name.slice(vault.length + 1);
  const option = (f: FilterListed) => (
    <option key={f.name} value={f.name} disabled={f.problems.length > 0}>
      {f.builtin ? f.name : inVault(f.name)}
      {f.problems.length > 0 && ` (${t("blocks.sourcePicker.cantRun")})`}
    </option>
  );
  const builtin = filters.filter((f) => f.builtin);
  const own = filters.filter((f) => !f.builtin);

  const input = (p: FilterParam) => {
    const hint = p.description ? `${id}-${p.name}-hint` : undefined;
    const value = values[p.name] ?? "";
    if (p.type === "checkbox") {
      return (
        <input
          type="checkbox"
          aria-describedby={hint}
          checked={value === "" ? p.default === "true" : value === "true"}
          onChange={(e) => onValue(p.name, String(e.target.checked))}
          className="size-4 accent-accent"
        />
      );
    }
    if (p.options.length > 0) {
      return (
        <select aria-describedby={hint} value={value} onChange={(e) => onValue(p.name, e.target.value)} className={field}>
          <option value="">{p.default ?? ""}</option>
          {p.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      );
    }
    const type = p.type === "date" ? "date" : p.type === "datetime" ? "datetime-local" : "text";
    return (
      <input
        type={type}
        inputMode={p.type === "number" ? "decimal" : undefined}
        aria-describedby={hint}
        aria-required={p.required && p.default === null}
        value={value}
        placeholder={p.default ?? ""}
        onChange={(e) => onValue(p.name, e.target.value)}
        className={field}
      />
    );
  };

  return (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1 text-sm text-muted">
        {t("blocks.sourcePicker.filter")}
        <select value={chosen} aria-describedby={`${id}-about`} onChange={(e) => onChoose(e.target.value)} className={field}>
          <option value="">{t("blocks.sourcePicker.filterNone")}</option>
          {builtin.length > 0 && <optgroup label={t("blocks.sourcePicker.filterBuiltin")}>{builtin.map(option)}</optgroup>}
          {own.length > 0 && <optgroup label={t("blocks.sourcePicker.filterInVault", { vault })}>{own.map(option)}</optgroup>}
        </select>
      </label>
      <p id={`${id}-about`} className="text-sm text-muted">
        {filter?.description ?? t("blocks.sourcePicker.filterHint")}
      </p>
      {filter?.params.map((p) => (
        <div key={p.name} className="flex flex-col gap-1 text-sm text-muted">
          <label className={`flex gap-2 ${p.type === "checkbox" ? "flex-row-reverse items-center justify-end" : "flex-col"}`}>
            <span className="font-mono">
              {p.name}
              {p.required && p.default === null && ` (${t("blocks.sourcePicker.required")})`}
            </span>
            {input(p)}
          </label>
          {p.description && (
            <p id={`${id}-${p.name}-hint`} className="text-dim">
              {p.description}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
