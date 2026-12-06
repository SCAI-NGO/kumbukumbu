// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { primaryButtonClass, secondaryButtonClass } from "../../components/form";
import { useDialog } from "../../hooks/useDialog";
import { formatLocale } from "../../i18n/i18n";
import { formatEntry, parseFormat, type Format } from "./columnFormats";

const kinds: Format["kind"][] = ["text", "number", "currency", "percent", "date"];

const field = "h-9 rounded-[8px] border border-line bg-surface-2 px-2 text-[max(1rem,16px)] text-text focus:border-accent focus:outline-none";

/** A column's format (block editors spec §4.7): its kind, the decimals and the currency's code; Set format sets it, Escape keeps it as it was. */
export default function FormatMenu({ column, entry, onDone, onClose }: { column: string; entry: string; onDone(entry: string): void; onClose(): void }) {
  const { t } = useTranslation();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const titleId = useId();
  const start = parseFormat(entry);
  const [kind, setKind] = useState(start.kind);
  const [decimals, setDecimals] = useState("decimals" in start && start.decimals !== undefined ? String(start.decimals) : "");
  const [code, setCode] = useState(start.kind === "currency" ? start.code : "EUR");
  const valid = kind !== "currency" || /^[A-Z]{3}$/.test(code);
  const d = decimals === "" ? undefined : Number(decimals);
  const format: Format = kind === "currency" ? { kind, code, decimals: d } : kind === "number" || kind === "percent" ? { kind, decimals: d } : { kind };

  return (
    <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} className="absolute top-12 left-4 z-30 flex w-64 flex-col gap-3 rounded-[12px] border border-line bg-surface p-3 shadow-lg">
      <h3 id={titleId} className="font-bold text-text">
        {t("blocks.format.title", { column })}
      </h3>
      <select aria-label={t("blocks.format.label")} data-autofocus="" value={kind} onChange={(e) => setKind(e.target.value as Format["kind"])} className={field}>
        {kinds.map((k) => (
          <option key={k} value={k}>
            {t(`blocks.format.kinds.${k}`)}
          </option>
        ))}
      </select>
      {kind === "currency" && (
        <input aria-label={t("blocks.format.currencyCode")} value={code} maxLength={3} spellCheck={false} onChange={(e) => setCode(e.target.value.toUpperCase())} className={`${field} font-mono`} />
      )}
      {(kind === "number" || kind === "currency" || kind === "percent") && (
        <select aria-label={t("blocks.format.decimals")} value={decimals} onChange={(e) => setDecimals(e.target.value)} className={field}>
          <option value="">{kind === "currency" ? t("blocks.format.currencyDecimals") : t("blocks.format.asWritten")}</option>
          {[0, 1, 2, 3, 4, 5, 6].map((n) => (
            <option key={n} value={n}>
              {t("blocks.format.decimalCount", { count: n, n: n.toLocaleString(formatLocale()) })}
            </option>
          ))}
        </select>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className={secondaryButtonClass}>
          {t("common.cancel")}
        </button>
        <button type="button" disabled={!valid} onClick={() => onDone(formatEntry(format))} className={`${primaryButtonClass} w-auto`}>
          {t("blocks.format.set")}
        </button>
      </div>
    </div>
  );
}
