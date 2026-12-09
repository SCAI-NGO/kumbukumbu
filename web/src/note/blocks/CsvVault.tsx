// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueryClient } from "@tanstack/react-query";
import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../../api/error-text";
import { fetchFile, useTree, type TreeFolder } from "../../api/notes";
import { primaryButtonClass, secondaryButtonClass } from "../../components/form";
import { useDialog } from "../../hooks/useDialog";
import { formatLocale } from "../../i18n/i18n";
import { putFile } from "../../upload/putFile";
import { MAX_TEXT } from "./csv";

/** Files the picker shows at once; the filter finds the others. */
const SHOWN = 50;

const isCsvName = (path: string) => /\.(csv|tsv)$/i.test(path);

/**
 * A file's text: UTF-8 where it is, else Windows-1252, which Excel writes a CSV in where it doesn't write UTF-8 (an
 * umlaut would otherwise break).
 */
export function decodeCsv(bytes: ArrayBuffer) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

const csvPaths = (folder: TreeFolder): string[] => [...folder.notes.map((n) => n.path).filter(isCsvName), ...folder.folders.flatMap(csvPaths)];

/**
 * From CSV…'s From vault… (block editors spec §4.6): the vault's CSV and TSV files, those in the note's `folder`
 * (`/Work/plans`) first, with a filter; a picked one's text goes to `onText`, a failure's sentence to `onError`.
 */
export function VaultCsvPicker({ vault, folder, onText, onError }: { vault: string; folder: string; onText(text: string): void; onError(text: string): void }) {
  const { t } = useTranslation();
  const tree = useTree(vault);
  const [filter, setFilter] = useState("");
  const [reading, setReading] = useState(false);
  const all = useMemo(() => {
    const paths = tree.data ? csvPaths(tree.data.root) : [];
    const near = (p: string) => (p.slice(0, p.lastIndexOf("/")) === folder ? 0 : 1);
    return paths.sort((a, b) => near(a) - near(b) || a.localeCompare(b)).map((p) => p.slice(vault.length + 2));
  }, [tree.data, folder, vault]);
  const found = all.filter((p) => p.toLowerCase().includes(filter.trim().toLowerCase()));

  const pick = async (path: string) => {
    setReading(true);
    try {
      const { data, response } = await fetchFile(vault, path, {}, "arrayBuffer", new AbortController().signal);
      if (!response.ok || !data) return onError(t("blocks.vaultCsv.unreadable", { path }));
      const bytes = data as ArrayBuffer;
      if (bytes.byteLength > MAX_TEXT) return onError(t("blocks.vaultCsv.tooLarge", { path }));
      onText(decodeCsv(bytes));
    } catch (e) {
      onError(errorText(e));
    } finally {
      setReading(false);
    }
  };

  if (tree.isError) return <p className="text-sm text-text">{t("blocks.vaultCsv.notListed", { error: errorText(tree.error) })}</p>;
  if (!tree.data) return <p className="text-sm text-muted">{t("blocks.vaultCsv.loading")}</p>;
  if (all.length === 0) return <p className="text-sm text-muted">{t("blocks.vaultCsv.none", { vault })}</p>;
  return (
    <div className="flex min-h-0 flex-col gap-2">
      <input
        type="search"
        aria-label={t("blocks.vaultCsv.filter")}
        data-autofocus=""
        value={filter}
        placeholder={t("blocks.vaultCsv.filterPlaceholder")}
        onChange={(e) => setFilter(e.target.value)}
        className="h-9 w-full rounded-[8px] border border-line bg-bg px-3 text-[max(1rem,16px)] text-text placeholder:text-dim focus:border-accent focus:outline-none"
      />
      <ul aria-label={t("blocks.vaultCsv.files", { vault })} className="flex max-h-56 flex-col overflow-auto rounded-[10px] border border-line">
        {found.slice(0, SHOWN).map((p) => (
          <li key={p}>
            <button type="button" disabled={reading} onClick={() => void pick(p)} className="w-full truncate px-3 py-1.5 text-left text-sm text-text hover:bg-accent/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:opacity-60">
              {p}
            </button>
          </li>
        ))}
      </ul>
      {found.length === 0 && <p className="text-sm text-muted">{t("blocks.vaultCsv.noMatch")}</p>}
      {found.length > SHOWN && <p className="text-sm text-muted">{t("blocks.vaultCsv.more", { n: (found.length - SHOWN).toLocaleString(formatLocale()) })}</p>}
    </div>
  );
}

type Saving = { kind: "idle" } | { kind: "saving" } | { kind: "exists"; file: string; version: string } | { kind: "error"; text: string };

/**
 * Save to vault… (block editors spec §4.6): the table as a CSV attachment at a path in the note's vault, next to the
 * note by default. `csv(tsv)` is the file's text: a `.tsv` is always tab-separated. A path that is taken asks before
 * it is replaced; the file's history keeps the old one.
 */
export function SaveCsvToVault({ vault, file, csv, onSaved, onClose }: { vault: string; file: string; csv(tsv: boolean): string; onSaved(file: string): void; onClose(): void }) {
  const { t } = useTranslation();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const titleId = useId();
  const queryClient = useQueryClient();
  const [name, setName] = useState(file);
  const [saving, setSaving] = useState<Saving>({ kind: "idle" });
  const target = name.trim().replace(/^\/+/, "");

  const save = async (version?: string) => {
    if (!isCsvName(target)) return setSaving({ kind: "error", text: t("blocks.saveCsv.badName") });
    setSaving({ kind: "saving" });
    const bytes = new TextEncoder().encode(csv(/\.tsv$/i.test(target)));
    try {
      const result = version === undefined ? await putFile(vault, target, bytes) : await putFile(vault, target, bytes, version);
      if (result.kind === "conflict") return setSaving({ kind: "exists", file: target, version: result.current.version });
      for (const queryKey of [["tree", vault], ["search"], ["changes"]]) void queryClient.invalidateQueries({ queryKey });
      onSaved(target);
    } catch (e) {
      setSaving({ kind: "error", text: errorText(e) });
    }
  };
  const onKeyDown = (e: KeyboardEvent) => {
    // Enter in the field and Ctrl/⌘+Enter are this dialog's Save here, not the editor's Done.
    if (e.key !== "Enter" || e.altKey || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    if (saving.kind !== "saving") void save();
  };

  return (
    <div ref={dialog} role="dialog" aria-modal="true" data-inner-dialog="" aria-labelledby={titleId} onKeyDown={onKeyDown} className="absolute inset-0 z-30 flex flex-col bg-surface">
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-4 py-3">
        <h3 id={titleId} className="font-bold text-text">
          {t("blocks.saveCsv.title")}
        </h3>
        <label className="flex flex-col gap-1 text-sm text-muted">
          {t("blocks.saveCsv.file", { vault })}
          <input
            type="text"
            data-autofocus=""
            value={name}
            spellCheck={false}
            onChange={(e) => {
              setName(e.target.value);
              setSaving({ kind: "idle" });
            }}
            className="h-9 w-full rounded-[8px] border border-line bg-bg px-3 font-mono text-[max(1rem,16px)] text-text focus:border-accent focus:outline-none"
          />
        </label>
        <p className="text-sm text-muted">{t("blocks.saveCsv.hint")}</p>
        {saving.kind === "error" && (
          <p role="alert" className="text-sm text-text">
            {saving.text}
          </p>
        )}
        {saving.kind === "exists" && (
          <p role="alert" className="text-sm text-text">
            {t("blocks.saveCsv.exists", { file: saving.file })}
          </p>
        )}
      </div>
      <div className="flex flex-none justify-end gap-3 border-t border-line px-4 py-3">
        <button type="button" onClick={onClose} className={secondaryButtonClass}>
          {t("common.cancel")}
        </button>
        {saving.kind === "exists" ? (
          <button type="button" onClick={() => void save(saving.version)} className={`${primaryButtonClass} w-auto`}>
            {t("blocks.saveCsv.replace")}
          </button>
        ) : (
          <button type="button" disabled={saving.kind === "saving"} onClick={() => void save()} className={`${primaryButtonClass} w-auto`}>
            {t("common.save")}
          </button>
        )}
      </div>
    </div>
  );
}
