// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useState } from "react";
import { primaryButtonClass, secondaryButtonClass } from "../../components/form";
import { useDialog } from "../../hooks/useDialog";
import { formatEntry, parseFormat, type Format } from "./columnFormats";

const kinds: { kind: Format["kind"]; label: string }[] = [
  { kind: "text", label: "Text" },
  { kind: "number", label: "Number" },
  { kind: "currency", label: "Currency" },
  { kind: "percent", label: "Percent" },
  { kind: "date", label: "Date" },
];

const field = "h-9 rounded-[8px] border border-line bg-surface-2 px-2 text-[max(1rem,16px)] text-text focus:border-accent focus:outline-none";

/** A column's format (block editors spec §4.7): its kind, the decimals and the currency's code; Set format sets it, Escape keeps it as it was. */
export default function FormatMenu({ column, entry, onDone, onClose }: { column: string; entry: string; onDone(entry: string): void; onClose(): void }) {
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
        Format of column {column}
      </h3>
      <select aria-label="Format" data-autofocus="" value={kind} onChange={(e) => setKind(e.target.value as Format["kind"])} className={field}>
        {kinds.map((k) => (
          <option key={k.kind} value={k.kind}>
            {k.label}
          </option>
        ))}
      </select>
      {kind === "currency" && (
        <input aria-label="Currency code" value={code} maxLength={3} spellCheck={false} onChange={(e) => setCode(e.target.value.toUpperCase())} className={`${field} font-mono`} />
      )}
      {(kind === "number" || kind === "currency" || kind === "percent") && (
        <select aria-label="Decimals" value={decimals} onChange={(e) => setDecimals(e.target.value)} className={field}>
          <option value="">{kind === "currency" ? "The currency's decimals" : "As many as written"}</option>
          {[0, 1, 2, 3, 4, 5, 6].map((n) => (
            <option key={n} value={n}>
              {n === 1 ? "1 decimal" : `${n} decimals`}
            </option>
          ))}
        </select>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className={secondaryButtonClass}>
          Cancel
        </button>
        <button type="button" disabled={!valid} onClick={() => onDone(formatEntry(format))} className={`${primaryButtonClass} w-auto`}>
          Set format
        </button>
      </div>
    </div>
  );
}
