// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { api, call, HttpError } from "../api/client";
import { errorText } from "../api/error-text";
import { useNote, useSaveNote } from "../api/notes";
import { inVault, titleOf, vaultOf } from "../api/paths";
import { FormError, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { useDesktop } from "../hooks/useDesktop";
import { formatLocale } from "../i18n/i18n";
import MarkdownView from "../note/MarkdownView";
import { useCopied } from "../shell/useCopied";
import { useOpenNote } from "../shell/openInPane";
import { useEditor } from "../state/editor";
import { levels, usePrompts } from "./api";
import { Bee } from "./Bee";
import { accepted, acceptedOn, bodyOf, newNoteName, newNoteText } from "./compose";
import { effortText, useResolvedFor } from "./Levels";
import { closeRun, openPicker, stopRun, useAiRun, useRun, type AiRun } from "./run";
import { wordDiff } from "./wordDiff";

const noop = () => {};
const tabClass = (on: boolean) =>
  `flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-[8px] px-3 text-sm focus-visible:outline-2 focus-visible:outline-accent ${on ? "bg-raised font-medium text-text" : "text-text-body hover:bg-surface-2"}`;
const chipClass = (on: boolean) =>
  `min-h-9 rounded-full border px-3 text-sm focus-visible:outline-2 focus-visible:outline-accent ${on ? "border-accent bg-accent/15 font-medium text-text" : "border-line bg-surface-2 text-text-body hover:bg-raised"}`;
const accentButtonClass = `${primaryButtonClass.replace("w-full ", "").replace("min-h-12", "min-h-11")} flex-none`;

/**
 * Where a run of this note shows (AI actions spec §8.1): on a computer a panel beside the note, on a phone a Note |
 * Result bar under the note bar, Result chosen as a run starts, a dot on it while new text comes in unseen. The note
 * stays mounted either way (`children`), so the editor in it keeps its caret; zen mode shows the note alone.
 */
export function ResultFrame({ path, zen, children }: { path: string; zen: boolean; children: ReactNode }) {
  const { t } = useTranslation();
  const run = useAiRun((s) => (s.run?.path === path ? s.run : null));
  const desktop = useDesktop();
  const [onNote, setOnNote] = useState<number | null>(null);
  const id = run?.id;
  useEffect(() => setOnNote(null), [id]);
  const shown = !!run && !zen;
  const tabs = shown && !desktop;
  const showNote = (on: boolean) => setOnNote(on ? run!.text.length : null);
  return (
    <div className={shown ? `flex min-h-0 flex-1 ${desktop ? "" : "flex-col"}` : "contents"}>
      {tabs && (
        <div role="group" aria-label={t("ai.result.tabs")} className="flex flex-none gap-1 border-b border-line bg-bg p-1">
          <button type="button" aria-pressed={onNote !== null} onClick={() => showNote(true)} className={tabClass(onNote !== null)}>
            {t("ai.result.note")}
          </button>
          <button type="button" aria-pressed={onNote === null} onClick={() => showNote(false)} className={tabClass(onNote === null)}>
            {t("ai.result.result")}
            {onNote !== null && run.text.length > onNote && <span role="img" aria-label={t("ai.result.newText")} className="size-2 rounded-full bg-accent" />}
          </button>
        </div>
      )}
      <div hidden={tabs && onNote === null} className={shown ? "flex min-h-0 min-w-0 flex-1 flex-col" : "contents"}>
        {children}
      </div>
      {shown && (desktop || onNote === null) && <ResultView run={run} desktop={desktop} />}
    </div>
  );
}

type View = "rendered" | "source" | "changes";

/**
 * A run's result (§8.2): which level, model, upstream and effort, how long it took; Run again at any level that resolves
 * to a model in this vault (more AI providers spec §4); the text rendered,
 * as source, or (replacing the note) as its changes to the body it was run on; Accept as an ordinary edit on top of
 * the version the run started from, Discard, Stop and Copy. A refusal or an error keeps the text so far to copy.
 */
function ResultView({ run, desktop }: { run: AiRun; desktop: boolean }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const start = useRun();
  const here = useResolvedFor(run.path).resolved;
  // A prompt brings its vault's rules (deepened AI actions spec §4).
  const from = run.prompt?.path;
  const prompts = usePrompts(vaultOf(run.path), from !== undefined).data;
  const resolved = prompts?.find((p) => p.path === from)?.resolved ?? here;
  // Run again is the same run, whatever is selected now: on the whole note, or on its range, whose offsets mean the same
  // text only while the note is at the version it read.
  const on = run.selection && { ...run.selection, version: run.base.version };
  const moved = useNote(run.path, { cached: true }).data?.version !== run.base.version;
  const stale = on && moved ? t("ai.run.changed") : null;
  const again = (level: (typeof levels)[number]) =>
    void start(run.path, { action: run.action, level, target: run.target, prompt: run.prompt && { ref: run.prompt, name: run.name ?? "", mode: run.mode }, links: run.links }, on);
  // A new note's suffix: the translation's target, or the prompt's name.
  const suffix = run.target ?? run.name;
  const save = useSaveNote(run.path);
  const openNote = useOpenNote();
  const { copy, status: copied } = useCopied();
  const [view, setView] = useState<View>("rendered");
  const [accepting, setAccepting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const running = run.phase === "thinking" || run.phase === "writing";
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [running]);
  useEffect(() => setProblem(null), [run.id]);
  const shownView = view === "changes" && run.mode !== "replace" ? "rendered" : view;
  const read = run.selection ? run.base.content.slice(run.selection.from, run.selection.to) : bodyOf(run.base.content);
  const diff = useMemo(() => (shownView === "changes" ? wordDiff(read, run.text) : null), [shownView, read, run.text]);

  const seconds = ((run.endedAt ?? now) - run.startedAt) / 1000;
  const tenths = seconds.toLocaleString(formatLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const effort = run.effort && effortText(t, run.effort);
  const statusText = [
    running
      ? t(run.phase === "thinking" ? "ai.result.thinking" : "ai.result.writing", { seconds: Math.floor(seconds) })
      : t(run.phase === "done" ? "ai.result.done" : "ai.result.stopped", { seconds: tenths }),
    run.phase === "thinking" && run.thought > 0 && t("ai.result.thought", { chars: run.thought.toLocaleString(formatLocale()) }),
    run.selection && t("ai.result.onSelection"),
    run.links.length > 0 && t("ai.result.linked", { count: run.links.length }),
    t(`ai.levels.${run.level}`),
    run.model && run.upstream ? t("ai.via", { model: run.model, upstream: run.upstream }) : run.model,
    effort,
    run.stop === "max_tokens" && t("ai.result.cutShort"),
  ]
    .filter(Boolean)
    .join(" · ");

  const acceptable = run.phase === "done" && run.text.trim() !== "" && !accepting;
  const accept = async () => {
    setProblem(null);
    setAccepting(true);
    try {
      if (run.mode === "show") return;
      if (run.mode === "new") {
        for (let n = 1; ; n++) {
          const path = newNoteName(run.path, suffix ?? "", n);
          try {
            // Without a version the write only creates: a 409 is a note of that name.
            await call(api.PUT("/api/notes/{vault}/{path}", { params: { path: { vault: vaultOf(path), path: inVault(path) } }, body: { content: newNoteText(run.target, run.text) } }));
          } catch (e) {
            if (e instanceof HttpError && e.status === 409 && n < 99) continue;
            throw e;
          }
          void queryClient.invalidateQueries({ queryKey: ["tree", vaultOf(path)] });
          void queryClient.invalidateQueries({ queryKey: ["vaults"] });
          closeRun();
          openNote(path);
          return;
        }
      }
      const content = run.selection ? acceptedOn(run.selection, run.base.content, run.text) : accepted(run.mode, run.base.content, run.text);
      // Open in Edit mode, the text goes through the editor, which would otherwise keep the old one and run into this
      // write: one step of its undo, saved on its version, a newer one meanwhile being its conflict to ask about.
      const { putText } = useEditor.getState();
      const written = putText?.path === run.path ? await putText.put(run.base.content, content) : !("conflict" in (await save.mutateAsync({ content, version: run.base.version })));
      if (!written) return setProblem(t(run.selection ? "ai.run.changed" : "ai.result.changed"));
      closeRun();
    } catch (e) {
      setProblem(errorText(e));
    } finally {
      setAccepting(false);
    }
  };

  return (
    <section
      aria-label={t("ai.result.label")}
      className={`flex min-h-0 flex-col gap-3 bg-surface p-3 ${desktop ? "w-[min(30rem,45%)] flex-none border-l border-line" : "flex-1"}`}
    >
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate font-bold text-text">{run.action === "prompt" ? run.name : t(`ai.titles.${run.action}`, { target: run.target ?? "" })}</h2>
        <button
          type="button"
          aria-label={t("ai.result.close")}
          title={t("ai.result.close")}
          onClick={closeRun}
          className="flex size-11 flex-none items-center justify-center rounded-[8px] text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
        >
          <X size={19} strokeWidth={1.8} aria-hidden />
        </button>
      </div>
      <div role="group" aria-label={t("ai.result.runAgain")} className="flex flex-wrap items-center gap-1.5">
        <span className="text-sm text-muted">{t("ai.result.runAgain")}:</span>
        {levels.map((level) => {
          const none = resolved && !resolved[level].name ? (resolved[level].reason ?? "") : null;
          return (
            <button
              key={level}
              type="button"
              aria-pressed={level === run.level}
              disabled={none !== null || stale !== null}
              title={none ?? stale ?? undefined}
              onClick={() => again(level)}
              className={`${chipClass(level === run.level)} disabled:opacity-40`}
            >
              {t(`ai.levels.${level}`)}
            </button>
          );
        })}
        {run.action === "translate" && (
          <button type="button" disabled={stale !== null} title={stale ?? undefined} onClick={() => openPicker(run.path, on)} className={`${chipClass(false)} disabled:opacity-40`}>
            {t("ai.result.otherLanguage")}
          </button>
        )}
      </div>
      <p role="status" className="flex items-center gap-2 text-sm text-text-body">
        <Bee size={18} flying={running} writing={run.phase === "writing"} />
        <span className="min-w-0">{statusText}</span>
      </p>
      <div role="group" aria-label={t("ai.result.views")} className="flex gap-1 rounded-[12px] border border-line p-1">
        {(["rendered", "source", ...(run.mode === "replace" ? ["changes"] : [])] as View[]).map((v) => (
          <button key={v} type="button" aria-pressed={shownView === v} onClick={() => setView(v)} className={tabClass(shownView === v)}>
            {t(`ai.result.${v}`)}
          </button>
        ))}
      </div>
      <div className="min-h-24 flex-1 overflow-y-auto rounded-[12px] border border-line bg-bg px-4 py-3">
        {shownView === "rendered" && run.text && <MarkdownView source={run.text} links={undefined} tasksDisabled onToggleTask={noop} onCreateMissing={noop} tagsStill />}
        {shownView === "source" && <pre className="font-mono text-sm break-words whitespace-pre-wrap text-text">{run.text}</pre>}
        {diff &&
          (diff.every((p) => p.kind === "same") ? (
            <p className="text-sm text-text-body">{t("ai.result.noChanges")}</p>
          ) : (
            <p aria-label={t("ai.result.changes")} className="font-mono text-sm break-words whitespace-pre-wrap text-text">
              {diff.map((part, i) =>
                part.kind === "same" ? (
                  <span key={i}>{part.text}</span>
                ) : part.kind === "removed" ? (
                  <del key={i} className="bg-danger/15 text-danger">
                    {part.text}
                  </del>
                ) : (
                  <ins key={i} className="bg-accent/20 no-underline">
                    {part.text}
                  </ins>
                ),
              )}
            </p>
          ))}
      </div>
      {run.mode === "new" && suffix && <p className="text-sm text-text-body">{t("ai.result.newNote", { name: titleOf(newNoteName(run.path, suffix, 1)) })}</p>}
      {(problem ?? run.error) && <FormError>{problem ?? run.error}</FormError>}
      {copied}
      <div className="flex flex-wrap gap-2">
        {run.mode !== "show" && (
          <button type="button" disabled={!acceptable} onClick={() => void accept()} className={accentButtonClass}>
            {t(run.selection ? "ai.result.accept.selection" : `ai.result.accept.${run.mode}`)}
          </button>
        )}
        <button type="button" onClick={closeRun} className={secondaryButtonClass}>
          {t("ai.result.discard")}
        </button>
        <span className="flex-1" />
        {running && (
          <button type="button" onClick={stopRun} className={secondaryButtonClass}>
            {t("ai.result.stop")}
          </button>
        )}
        <button type="button" disabled={!run.text} onClick={() => copy(run.text)} className={secondaryButtonClass}>
          {t("ai.result.copy")}
        </button>
      </div>
    </section>
  );
}
