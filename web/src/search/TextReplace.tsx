// SPDX-License-Identifier: AGPL-3.0-or-later
import { CaseSensitive, Regex, Search, WholeWord, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../api/error-text";
import { useVaults } from "../api/notes";
import { folderOf, vaultOf } from "../api/paths";
import { primaryButtonClass } from "../components/form";
import { topDialog } from "../hooks/useDialog";
import { readToggles, Toggle, writeToggles, type Toggles } from "../find/FindBar";
import { checkReplacement, compile } from "../find/match";
import { useEditor } from "../state/editor";
import { ChangedSincePreview, useApplyReplace, useReplacePreview, type ReplacePreview } from "./useReplace";

const SHOWN_MS = 8_000;

const fieldClass =
  "h-12 min-w-0 flex-1 rounded-full border border-line bg-surface px-4 text-[max(1rem,16px)] text-text outline-none placeholder:text-muted focus-visible:outline-2 focus-visible:outline-accent aria-invalid:border-warning [&::-webkit-search-cancel-button]:hidden";

const replaceToggleClass = "min-h-11 flex-none rounded-full border px-3.5 text-[0.8125rem] focus-visible:outline-2 focus-visible:outline-accent";

/**
 * The search sheet's Text mode (find and replace spec, the vault find and replace): every match of the query in a vault
 * or a folder, by note; with the Replace row open, each line before and after and a checkbox per note, all ticked,
 * and "Replace in N notes" to apply the ticked ones in one batch (an empty replacement deletes). The query is the sheet's; `chips` are its mode chips.
 */
export default function TextReplace({ chips, onOpen }: { chips: ReactNode; onOpen(path: string, line: number): void }) {
  const { t } = useTranslation();
  const id = useId();
  const find = useEditor((s) => s.searchQuery);
  const setFind = useEditor((s) => s.setSearchQuery);
  const current = useEditor((s) => s.currentPath);
  const activeVault = useEditor((s) => s.activeVault);
  const vaults = useVaults({ passive: true }).data;
  const field = useRef<HTMLInputElement>(null);
  const [toggles, setToggles] = useState(readToggles);
  // The Replace row, opened by its button: while it is open the replacement is sent, an empty one deleting the matches.
  const [replacing, setReplacing] = useState(false);
  const [replacement, setReplacement] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<{ text: string; n: number } | null>(null);

  // In: the open note's vault, else the active one, else the first; its folder; the other vaults.
  const home = current ? vaultOf(current) : (activeVault ?? vaults?.[0]?.name ?? null);
  const folder = current && folderOf(current) !== `/${home}` ? folderOf(current) : null;
  const scopes = [...(home ? [`/${home}`] : []), ...(folder ? [folder] : []), ...(vaults ?? []).filter((v) => v.name !== home).map((v) => `/${v.name}`)];
  const scope = picked ?? scopes[0] ?? null;

  const compiled = find ? compile(find, { ignoreCase: !toggles.matchCase, word: toggles.word, regex: toggles.regex }) : null;
  const error = compiled && !(compiled instanceof RegExp) ? compiled.error : null;
  const replacementError = toggles.regex ? checkReplacement(replacement) : null;
  // A case-sensitive literal replaced by itself changes nothing (the server refuses it); with ignore case it may.
  const same = replacing && !toggles.regex && toggles.matchCase && replacement === find;
  // A find only while the row is closed, and while the replacement can't be understood or would change nothing.
  const replace = replacing && !replacementError && !same ? replacement : null;
  const request = scope && find && !error ? { path: scope, find, replace, regex: toggles.regex, ignoreCase: !toggles.matchCase, word: toggles.word } : null;
  const preview = useReplacePreview(request);
  const data = preview.data;
  const apply = useApplyReplace();

  // Every note ticked, for each new plan: unticking holds for the preview it was made in.
  const [unticked, setUnticked] = useState<{ plan: string | null; paths: Set<string> }>({ plan: null, paths: new Set() });
  const off = data?.plan && unticked.plan === data.plan ? unticked.paths : new Set<string>();
  const ticked = data?.plan ? data.notes.map((n) => n.path).filter((p) => !off.has(p)) : [];
  const tick = (path: string, on: boolean) => {
    const paths = new Set(off);
    if (on) paths.delete(path);
    else paths.add(path);
    setUnticked({ plan: data!.plan, paths });
  };

  // Switched to in an open sheet (a chip, Ctrl+Shift+F), the focus already in it: Find takes the focus. As the sheet
  // opens, its dialog gives it (`data-autofocus`), having first noted where the focus came from, to give it back on close.
  useEffect(() => {
    const top = topDialog();
    if (!top?.contains(field.current) || !top.contains(document.activeElement)) return;
    field.current?.focus();
    field.current?.select();
  }, []);

  const changed = () => setProblem(null);
  const setToggle = (key: keyof Toggles) => {
    const next = { ...toggles, [key]: !toggles[key] };
    setToggles(next);
    writeToggles(next);
    changed();
  };

  const run = () => {
    if (!request || replace === null || !data?.plan || !ticked.length) return;
    setProblem(null);
    apply.mutate(
      { ...request, replace, plan: data.plan, notes: ticked },
      {
        onSuccess: (r) =>
          setDone((d) => ({
            // Ignore case may find "Über" for "über" and leave it as it is.
            text: Number(r.replaced) ? t("search.replace.replaced", { count: Number(r.notes), replaced: r.replaced }) : t("search.replace.nothingChanged"),
            n: (d?.n ?? 0) + 1,
          })),
        onError: (err) =>
          setProblem(
            err instanceof ChangedSincePreview
              ? t("search.replace.changedSince", { notes: err.changed.join(", ") })
              : // The engine's words for an agent ("unknown or expired plan 1a2b…; preview again"), said for the sheet.
                /^(unknown or expired )?plan /.test(errorText(err))
                ? t("search.replace.expired")
                : t("search.replace.failed", { error: errorText(err) }),
          ),
      },
    );
  };

  return (
    <>
      <section aria-label={t("search.sheet.resultsLabel")} aria-busy={preview.waiting} className="min-h-0 flex-1 overflow-y-auto px-[1.375rem] py-3">
        {problem && (
          <p role="alert" className="mb-3 rounded-[10px] border border-warning px-3 py-2 text-sm text-text">
            {problem}
          </p>
        )}
        {preview.error != null && (
          <p role="alert" className="text-text-body">
            {errorText(preview.error)}
          </p>
        )}
        {!find && <p className="text-text-body">{t("search.replace.empty")}</p>}
        <p role="status" className="mb-3 text-sm text-muted">
          {data && (data.notes.length ? t("search.replace.found", { matches: t("search.replace.matches", { count: Number(data.total) }), count: data.notes.length }) : t("find.bar.noMatches"))}
        </p>
        {data && <Results data={data} replacing={!!data.plan} off={off} onTick={tick} onOpen={onOpen} />}
      </section>

      <div className="flex flex-none flex-col gap-2.5 border-t border-line px-3 pt-2.5 pb-[max(16px,env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-1">
          <label
            className={`flex h-12 min-w-0 flex-1 items-center gap-2.5 rounded-full border bg-surface pr-4 pl-4 focus-within:outline-2 focus-within:outline-accent ${error ? "border-warning" : "border-line"}`}
          >
            <Search size={20} strokeWidth={1.9} aria-hidden className="flex-none text-muted" />
            <input
              ref={field}
              type="search"
              aria-label={t("find.bar.find")}
              data-autofocus
              data-text-find
              value={find}
              onChange={(e) => {
                setFind(e.target.value);
                changed();
              }}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${id}-error` : undefined}
              placeholder={t("search.replace.findPlaceholder")}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className="min-w-0 flex-1 bg-transparent text-[max(1rem,16px)] text-text outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
            />
          </label>
          <Toggle name={t("find.bar.matchCase")} icon={CaseSensitive} on={toggles.matchCase} onClick={() => setToggle("matchCase")} />
          <Toggle name={t("find.bar.wholeWord")} icon={WholeWord} on={toggles.word} onClick={() => setToggle("word")} />
          <Toggle name={t("find.bar.regex")} icon={Regex} on={toggles.regex} onClick={() => setToggle("regex")} />
          <button
            type="button"
            aria-expanded={replacing}
            aria-controls={replacing ? `${id}-replace-row` : undefined}
            onClick={() => {
              setReplacing(!replacing);
              changed();
            }}
            className={`${replaceToggleClass} ${replacing ? "border-accent bg-accent/15 text-accent-text" : "border-line text-text-body"}`}
          >
            {t("find.bar.replace")}
          </button>
        </div>
        {error && (
          <p id={`${id}-error`} className="px-4 text-sm text-warning">
            {error}
          </p>
        )}
        {replacing && (
          <div id={`${id}-replace-row`} className="flex flex-col gap-2.5">
            <label htmlFor={`${id}-replace`} className="sr-only">
              {t("find.bar.replaceWith")}
            </label>
            <input
              autoFocus
              id={`${id}-replace`}
              value={replacement}
              onChange={(e) => {
                setReplacement(e.target.value);
                changed();
              }}
              aria-invalid={replacementError ? true : undefined}
              aria-describedby={replacementError ? `${id}-replace-error` : undefined}
              placeholder={t("find.bar.replaceWith")}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className={fieldClass}
            />
            {replacementError && (
              <p id={`${id}-replace-error`} className="px-4 text-sm text-warning">
                {replacementError}
              </p>
            )}
            {same && <p className="px-4 text-sm text-text-body">{t("search.replace.same")}</p>}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={`${id}-in`} className="text-sm text-text-body">
            {t("search.replace.in")}
          </label>
          <select
            id={`${id}-in`}
            value={scope ?? ""}
            onChange={(e) => {
              setPicked(e.target.value);
              changed();
            }}
            className="h-11 min-w-0 flex-1 rounded-[10px] border border-line bg-surface px-3 text-[max(1rem,16px)] text-text focus-visible:outline-2 focus-visible:outline-accent"
          >
            {scopes.map((s) => (
              <option key={s} value={s}>
                {s.slice(1).split("/").join(" / ")}
              </option>
            ))}
          </select>
          {replace !== null && (
            <button
              type="button"
              disabled={!ticked.length || preview.waiting || apply.isPending}
              onClick={run}
              className={`${primaryButtonClass} w-auto flex-none`}
            >
              {t("search.replace.replaceIn", { count: ticked.length })}
            </button>
          )}
        </div>
        {chips}
      </div>
      {done && <ReplacedToast key={done.n} text={done.text} onDone={() => setDone(null)} />}
    </>
  );
}

function Results({
  data,
  replacing,
  off,
  onTick,
  onOpen,
}: {
  data: ReplacePreview;
  replacing: boolean;
  off: Set<string>;
  onTick(path: string, on: boolean): void;
  onOpen(path: string, line: number): void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {(data.linkWarnings.length > 0 || data.namedAfter.length > 0) && (
        <div className="mb-3 flex flex-col gap-1 rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-sm text-text">
          {data.linkWarnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
          {data.namedAfter.length > 0 && <p>{t("search.replace.namedAfter", { notes: data.namedAfter.join(", ") })}</p>}
        </div>
      )}
      <ul aria-label={t("search.replace.notes")} className="flex flex-col gap-3">
        {data.notes.map((note) => (
          <li key={note.path} className="rounded-[12px] border border-line bg-surface px-3 py-2">
            {replacing ? (
              <label className="flex min-h-11 items-center gap-2.5 font-mono text-[0.8125rem] text-text">
                <input
                  type="checkbox"
                  checked={!off.has(note.path)}
                  onChange={(e) => onTick(note.path, e.target.checked)}
                  className="size-5 flex-none accent-accent"
                />
                <span className="min-w-0 break-all">{note.path}</span>
              </label>
            ) : (
              <p className="py-1 font-mono text-[0.8125rem] break-all text-text">{note.path}</p>
            )}
            <ul className="flex flex-col">
              {note.matches.map((m, i) => {
                const start = Number(m.start);
                const end = Number(m.end);
                return (
                  <li key={i}>
                    <button
                      type="button"
                      // A button's content is flattened into its name, so <del> and <ins> would run together: said in words.
                      aria-label={
                        replacing
                          ? t("search.replace.lineBecomes", { line: m.line, text: m.lineText, after: `${m.lineText.slice(0, start)}${m.replacement}${m.lineText.slice(end)}` })
                          : t("search.replace.line", { line: m.line, text: m.lineText })
                      }
                      data-opens-note
                      onClick={() => onOpen(note.path, Number(m.line))}
                      className="flex min-h-11 w-full items-baseline gap-2.5 rounded-[8px] px-1 text-left text-[0.875rem] text-text-body focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      <span className="w-8 flex-none text-right font-mono text-[0.75rem] text-dim">{m.line}</span>
                      <span className="min-w-0 break-words">
                        {m.lineText.slice(0, start)}
                        {replacing ? (
                          <>
                            <del className="bg-warning/15 text-text">{m.lineText.slice(start, end)}</del>
                            <ins className="bg-accent/15 text-text">{m.replacement}</ins>
                          </>
                        ) : (
                          <mark className="rounded-[3px] bg-accent/20 font-semibold text-text underline">{m.lineText.slice(start, end)}</mark>
                        )}
                        {m.lineText.slice(end)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
    </>
  );
}

/** "Replaced 12 in 4 notes", for 8 seconds or until dismissed. */
function ReplacedToast({ text, onDone }: { text: string; onDone(): void }) {
  const { t } = useTranslation();
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const timer = setTimeout(() => done.current(), SHOWN_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div
      role="status"
      aria-label={t("search.replace.replacedLabel")}
      className="fixed inset-x-3 bottom-[max(12px,env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-md items-center rounded-[12px] border border-line bg-surface-2 py-1 pr-1.5 pl-3.5 text-sm text-text shadow-lg"
    >
      <span>{text}</span>
      <button
        type="button"
        aria-label={t("components.toast.dismiss")}
        onClick={onDone}
        className="ml-auto flex size-12 items-center justify-center rounded-[10px] text-muted focus-visible:outline-2 focus-visible:outline-accent"
      >
        <X size={18} aria-hidden />
      </button>
    </div>
  );
}
