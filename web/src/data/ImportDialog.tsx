// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { FileArchive } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../api/error-text";
import { useVaults } from "../api/notes";
import { FormError, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { useDialog } from "../hooks/useDialog";
import { formatLocale } from "../i18n/i18n";
import { useHoldUpdates } from "../update/apply";
import { SkippedList } from "../upload/UploadSheet";
import { ImportTooLarge, readImport, vaultKey, type ImportVault } from "./readImport";
import { planImport, runImport, serverImportApi, SIGNED_OUT, summaryText, type Choice, type ImportApi, type ImportSummary, type VaultPlan } from "./runImport";

const number = (n: number) => n.toLocaleString(formatLocale());
const notesText = (t: TFunction, n: number) => t("data.import.notes", { count: n, n: number(n) });
const filesText = (t: TFunction, n: number) => t("data.import.files", { count: n, n: number(n) });

/** "2 notes", "1 file", "2 notes and 1 file": of paths below a vault. */
function itemsText(t: TFunction, paths: string[]) {
  const files = paths.filter((p) => !p.endsWith(".md")).length;
  const notes = paths.length - files;
  return files === 0 ? notesText(t, notes) : notes === 0 ? filesText(t, files) : t("data.import.notesAndFiles", { notes: notesText(t, notes), files: filesText(t, files) });
}

type View =
  | { kind: "pick"; error?: string }
  | { kind: "reading" }
  | { kind: "preview"; vaults: ImportVault[]; error?: string }
  | { kind: "checking" }
  | { kind: "ask"; plans: VaultPlan[]; asking: VaultPlan[]; choices: Map<string, Choice> }
  | { kind: "running"; done: number; total: number; files: boolean }
  | { kind: "done"; summary: ImportSummary; files: boolean };

// Vaults and notes appear and change: the vault list, every tree, search and any open note are asked again.
const touched = [["vaults"], ["tree"], ["search"], ["note"], ["links"], ["backlinks"], ["history"], ["changes"]];

/**
 * Settings → Your data → Import vaults… (demo-round spec §2, "Import"). The ZIP is unpacked here; the server only
 * makes vaults and takes uploads. Each existing vault is compared with its version list before anything is written, so
 * the one question about its differing notes comes first, then the batches run.
 */
export default function ImportDialog({ onClose, example, importApi = serverImportApi }: { onClose(): void; example?: string; importApi?: ImportApi }) {
  const { t } = useTranslation();
  const id = useId();
  const queryClient = useQueryClient();
  const vaults = useVaults();
  const [view, setView] = useState<View>({ kind: example ? "reading" : "pick" });
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  // Once versions are read, nothing must cut the import off: neither closing nor a reload into a new release.
  const busy = view.kind === "reading" || view.kind === "checking" || view.kind === "running";
  useHoldUpdates(busy);
  const close = () => {
    if (!busy) onClose();
  };
  const dialog = useDialog<HTMLDivElement>(close);

  // Each step replaces the controls the focus was on: it moves to the step's default.
  useEffect(() => {
    (dialog.current?.querySelector<HTMLElement>("[data-autofocus]") ?? dialog.current)?.focus();
  }, [view.kind, dialog]);

  // Matched as the server tells vault names apart: `work` is the vault `Work`.
  const existing = new Map((vaults.data ?? []).map((v) => [vaultKey(v.name), v]));
  const mine = (name: string) => existing.get(vaultKey(name));
  /** Why a vault of the ZIP can't be imported into its namesake, or null. */
  const blocker = (name: string) => {
    const vault = mine(name);
    return vault?.pending ? t("data.import.reencrypting") : vault && !vault.canWrite ? t("data.import.readOnly") : null;
  };
  const blocked = (name: string) => blocker(name) !== null;
  /** "3 notes, 1 file · exists: merge or skip": what a vault of the ZIP holds, and whether it meets one of the user's. */
  const countsOf = (v: ImportVault) => {
    const counts = v.files.length ? t("data.import.vaultNotesFiles", { notes: notesText(t, v.notes.length), files: filesText(t, v.files.length) }) : notesText(t, v.notes.length);
    return mine(v.name) ? t("data.import.exists", { counts }) : counts;
  };

  // "Add example vault…": the ZIP the app ships (vite.config.ts), through the same preview and import as a chosen one.
  useEffect(() => {
    if (!example) return;
    let live = true;
    void (async () => {
      let read: ImportVault[];
      try {
        const response = await fetch(new Request(new URL(example, window.location.origin)));
        if (!response.ok) throw new Error(String(response.status));
        read = await readImport(await response.blob(), "example.zip");
      } catch {
        if (live) setView({ kind: "pick", error: t("data.import.exampleFailed") });
        return;
      }
      if (live) setView({ kind: "preview", vaults: read });
    })();
    return () => {
      live = false;
    };
  }, [example]);

  async function pick(file: File | undefined) {
    if (!file) return;
    setView({ kind: "reading" });
    let read: ImportVault[];
    try {
      read = await readImport(file, file.name);
    } catch (err) {
      setView({ kind: "pick", error: t(err instanceof ImportTooLarge ? "data.import.tooLarge" : "data.import.notAZip") });
      return;
    }
    if (read.length === 0) {
      setView({ kind: "pick", error: t("data.import.empty") });
      return;
    }
    setUnticked(new Set());
    setView({ kind: "preview", vaults: read });
  }

  /** Reads the version list of each ticked vault that exists, then asks about the differing notes, if any. */
  async function check(read: ImportVault[]) {
    const chosen = read.filter((v) => !unticked.has(v.name) && !blocked(v.name));
    setView({ kind: "checking" });
    let known: { name: string; versions: Map<string, string> }[];
    try {
      known = await Promise.all(
        chosen.flatMap((v) => mine(v.name) ?? []).map(async ({ name }) => ({ name, versions: await importApi.versions(name) })),
      );
    } catch (err) {
      setView({ kind: "preview", vaults: read, error: errorText(err) });
      return;
    }
    const plans = planImport(chosen, known);
    const asking = plans.filter((p) => p.exists && p.differing.length > 0);
    if (asking.length > 0) setView({ kind: "ask", plans, asking, choices: new Map() });
    else void start(plans, new Map());
  }

  function answer(view: Extract<View, { kind: "ask" }>, choice: Choice) {
    const [current, ...rest] = view.asking;
    const choices = new Map(view.choices).set(current.vault.name, choice);
    if (rest.length > 0) setView({ ...view, asking: rest, choices });
    else void start(view.plans, choices);
  }

  async function start(plans: VaultPlan[], choices: Map<string, Choice>) {
    // With images or PDFs, the counts are of notes and files.
    const files = plans.some((p) => p.vault.files.length > 0);
    setView({ kind: "running", done: 0, total: 0, files });
    const summary = await runImport(plans, choices, importApi, (done, total) => setView({ kind: "running", done, total, files }));
    for (const queryKey of touched) void queryClient.invalidateQueries({ queryKey });
    setView({ kind: "done", summary, files });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        tabIndex={-1}
        className="flex max-h-full w-full max-w-md flex-col gap-4 overflow-y-auto rounded-[14px] border border-line bg-surface-2 p-5"
      >
        <h2 id={`${id}-title`} className="text-lg font-bold text-text">
          {example ? t("data.import.titleExample") : t("data.import.title")}
        </h2>

        {view.kind === "pick" && example && (
          <>
            {view.error && <FormError>{view.error}</FormError>}
            <button type="button" data-autofocus onClick={close} className={secondaryButtonClass}>
              {t("common.close")}
            </button>
          </>
        )}

        {view.kind === "pick" && !example && (
          <>
            <p className="text-text-body">{t("data.import.intro")}</p>
            {view.error && <FormError>{view.error}</FormError>}
            <label
              className={`${secondaryButtonClass} flex cursor-pointer items-center justify-center gap-2 focus-within:outline-2 focus-within:outline-accent`}
            >
              <input type="file" accept=".zip,application/zip" aria-label={t("data.import.choose")} className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} />
              <FileArchive size={18} aria-hidden className="text-muted" />
              {t("data.import.choose")}
            </label>
            <button type="button" onClick={close} className={secondaryButtonClass}>
              {t("common.cancel")}
            </button>
          </>
        )}

        {view.kind === "reading" && (
          <p role="status" className="text-text-body">
            {example ? t("data.import.loadingExample") : t("data.import.reading")}
          </p>
        )}

        {view.kind === "preview" && (
          <>
            <p className="text-text-body">
              {example ? t("data.import.example") : t("data.import.tick")}
            </p>
            {view.error && <FormError>{view.error}</FormError>}
            {vaults.isError && <FormError>{errorText(vaults.error)}</FormError>}
            <ul className="flex flex-col gap-2">
              {view.vaults.map((v) => (
                <li key={v.name}>
                  <label className="flex items-center gap-3">
                    <input
                      type="checkbox"
                      checked={!unticked.has(v.name) && !blocked(v.name)}
                      disabled={blocked(v.name)}
                      onChange={() =>
                        setUnticked((current) => {
                          const next = new Set(current);
                          if (!next.delete(v.name)) next.add(v.name);
                          return next;
                        })
                      }
                      className="size-4 shrink-0 accent-accent"
                    />
                    <span className="min-w-0 flex-1 break-words text-text">{v.name}</span>
                    <span className="shrink-0 text-sm text-muted">
                      {blocker(v.name) ?? countsOf(v)}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <SkippedList skipped={view.vaults.flatMap((v) => v.skipped.map((s) => ({ path: `${v.name}/${s.path}`, reason: s.reason })))} />
            <div className="flex gap-3">
              <button type="button" onClick={close} className={`${secondaryButtonClass} flex-1`}>
                {t("common.cancel")}
              </button>
              <button
                type="button"
                data-autofocus
                disabled={!vaults.data || view.vaults.every((v) => unticked.has(v.name) || blocked(v.name))}
                onClick={() => void check(view.vaults)}
                className={`${primaryButtonClass} flex-1`}
              >
                {t("data.import.submit")}
              </button>
            </div>
          </>
        )}

        {view.kind === "checking" && (
          <p role="status" className="text-text-body">
            {t("data.import.comparing")}
          </p>
        )}

        {view.kind === "ask" && (
          <>
            <p className="text-text">
              {t("data.import.differ", { count: view.asking[0].differing.length, items: itemsText(t, view.asking[0].differing), vault: view.asking[0].target })}
            </p>
            <p className="text-text-body">{t("data.import.askHint")}</p>
            <div className="flex flex-wrap gap-3">
              <button type="button" onClick={close} className={`${secondaryButtonClass} flex-1`}>
                {t("common.cancel")}
              </button>
              {/* The focus is on the choice that can't overwrite anything. */}
              <button type="button" data-autofocus onClick={() => answer(view, "skip")} className={`${secondaryButtonClass} flex-1`}>
                {t("data.import.skipAll")}
              </button>
              <button type="button" onClick={() => answer(view, "replace")} className={`${primaryButtonClass} flex-1`}>
                {t("data.import.replaceAll")}
              </button>
            </div>
          </>
        )}

        {view.kind === "running" && (
          <div role="status" className="flex flex-col gap-2">
            <p className="text-text">{view.files ? t("data.import.progressFiles", { done: number(view.done), total: number(view.total) }) : t("data.import.progressNotes", { done: number(view.done), notes: notesText(t, view.total) })}</p>
            <div
              role="progressbar"
              aria-label={t("data.import.progress")}
              aria-valuemin={0}
              aria-valuemax={view.total}
              aria-valuenow={view.done}
              className="h-2 overflow-hidden rounded-full bg-surface"
            >
              <div className="h-full bg-accent motion-safe:transition-[width]" style={{ width: `${view.total ? (view.done / view.total) * 100 : 0}%` }} />
            </div>
          </div>
        )}

        {view.kind === "done" && (
          <>
            <p role="status" className="text-text">
              {summaryText(view.summary)}
            </p>
            {view.summary.unchanged > 0 && (
              <p className="text-text-body">{t(view.files ? "data.import.unchangedFiles" : "data.import.unchanged", { count: view.summary.unchanged, n: number(view.summary.unchanged) })}</p>
            )}
            {view.summary.failed.length > 0 && (
              <ul aria-label={t("data.import.failed")} className="flex flex-col gap-1.5">
                {view.summary.failed.map((f) => (
                  <li key={f.vault} className="flex flex-col">
                    <span className="text-text">
                      {f.written > 0 ? t(view.files ? "data.import.writtenBeforeFiles" : "data.import.writtenBefore", { vault: f.vault, count: f.written, n: number(f.written) }) : f.vault}
                    </span>
                    <span className="text-sm text-muted">{f.reason === SIGNED_OUT ? t("data.import.signedOut") : f.reason}</span>
                  </li>
                ))}
              </ul>
            )}
            <SkippedList skipped={view.summary.skipped} />
            <button type="button" data-autofocus onClick={close} className={primaryButtonClass}>
              {t("common.done")}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
