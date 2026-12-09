// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useMemo, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { useDialog } from "../../hooks/useDialog";
import { formatLocale } from "../../i18n/i18n";
import { primaryButtonClass, secondaryButtonClass } from "../../components/form";
import { delimiterName, delimiters, MAX_TEXT, readCsv, type Delimiter } from "./csv";
import { decodeCsv, VaultCsvPicker } from "./CsvVault";

/** Rows the preview shows. */
const PREVIEW = 5;

/**
 * From CSV… (block editors spec §4.6): a dialog over the grid to paste into or choose a file, a preview of how it is
 * read, and Replace table. With the note's `vault` and `folder` (`/Work/plans`), From vault… picks one of its CSV files.
 */
export default function CsvImport({ vault, folder, onImport, onClose }: { vault?: string; folder?: string; onImport(rows: string[][]): void; onClose(): void }) {
  const { t } = useTranslation();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const titleId = useId();
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState<Delimiter | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const read = useMemo(() => (text.trim() === "" ? null : readCsv(text, chosen ?? undefined)), [text, chosen]);
  const rows = read && "rows" in read ? read.rows : null;
  const error = fileError ?? (read && "error" in read ? read.error : null);

  const replace = () => {
    if (rows) onImport(rows);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    // Ctrl/⌘+Enter is this dialog's Replace table here, not the editor's Done.
    if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
    e.preventDefault();
    e.stopPropagation();
    replace();
  };
  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > MAX_TEXT) return setFileError(t("blocks.csvImport.fileTooLarge"));
    setFileError(null);
    setChosen(null);
    setText(decodeCsv(await file.arrayBuffer()));
  };

  return (
    <div ref={dialog} role="dialog" aria-modal="true" data-inner-dialog="" aria-labelledby={titleId} onKeyDown={onKeyDown} className="absolute inset-0 z-30 flex flex-col bg-surface">
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-4 py-3">
        <div className="flex items-center gap-3">
          <h3 id={titleId} className="flex-1 font-bold text-text">
            {t("blocks.csvImport.title")}
          </h3>
          {vault !== undefined && folder !== undefined && (
            <button type="button" aria-pressed={picking} onClick={() => setPicking(!picking)} className={secondaryButtonClass}>
              {t("blocks.csvImport.fromVault")}
            </button>
          )}
          <label className={`${secondaryButtonClass} flex cursor-pointer items-center focus-within:outline-2 focus-within:outline-accent`}>
            {t("blocks.csvImport.chooseFile")}
            <input type="file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain" onChange={(e) => void onFile(e)} className="sr-only" />
          </label>
        </div>
        {picking && vault !== undefined && folder !== undefined && (
          <VaultCsvPicker
            vault={vault}
            folder={folder}
            onText={(read) => {
              setPicking(false);
              setFileError(null);
              setChosen(null);
              setText(read);
            }}
            onError={setFileError}
          />
        )}
        <textarea
          aria-label={t("blocks.csvImport.text")}
          data-autofocus=""
          value={text}
          spellCheck={false}
          placeholder={t("blocks.csvImport.placeholder")}
          onChange={(e) => {
            setFileError(null);
            setText(e.target.value);
          }}
          className="h-32 w-full flex-none resize-y rounded-[10px] border border-line bg-bg px-3 py-2 font-mono text-[max(1rem,16px)] text-text placeholder:text-dim focus:border-accent focus:outline-none"
        />
        {error && (
          <p role="alert" className="text-sm text-text">
            {t("blocks.csvImport.notImported", { error })}
          </p>
        )}
        {rows && read && "rows" in read && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
              <span>{t("blocks.csvImport.readAs", { count: rows.length, n: rows.length.toLocaleString(formatLocale()) })}</span>
              <select aria-label={t("blocks.csvImport.delimiter")} value={read.delimiter} onChange={(e) => setChosen(e.target.value as Delimiter)} className="h-8 rounded-[8px] border border-line bg-surface-2 px-2 text-text">
                {delimiters.map((d) => (
                  <option key={d} value={d}>
                    {t(d === read.detected ? "blocks.csvImport.separatedDetected" : "blocks.csvImport.separated", { name: t(`blocks.csv.delimiters.${delimiterName[d]}`) })}
                  </option>
                ))}
              </select>
              <span>{t("blocks.csvImport.header")}</span>
            </div>
            <div className="overflow-auto">
              <table aria-label={t("blocks.csvImport.preview")} className="border-collapse text-sm">
                <tbody>
                  {rows.slice(0, PREVIEW).map((row, r) => (
                    <tr key={r} className={r === 0 ? "bg-accent/10 font-semibold text-text" : "text-text-body"}>
                      {row.map((value, c) => (
                        <td key={c} className="max-w-48 truncate border border-line px-2 py-1">
                          {value}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length > PREVIEW && <p className="mt-1 text-sm text-muted">{t("blocks.csvImport.more", { n: (rows.length - PREVIEW).toLocaleString(formatLocale()) })}</p>}
            </div>
          </>
        )}
      </div>
      <div className="flex flex-none justify-end gap-3 border-t border-line px-4 py-3">
        <button type="button" onClick={onClose} className={secondaryButtonClass}>
          {t("common.cancel")}
        </button>
        <button type="button" disabled={!rows} onClick={replace} className={`${primaryButtonClass} w-auto`}>
          {t("blocks.csvImport.replace")}
        </button>
      </div>
    </div>
  );
}
