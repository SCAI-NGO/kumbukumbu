// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../api/error-text";
import { useFileMarks, useIsArticle, useMayChange, useNote, useSaveNote, type NoteView } from "../api/notes";
import { titleOf } from "../api/paths";
import { FormError, secondaryButtonClass } from "../components/form";
import { showToast } from "../components/Toast";
import MarkdownView from "../note/MarkdownView";
import { useCopied } from "../shell/useCopied";
import { useOpenNote } from "../shell/openInPane";
import { useEditor } from "../state/editor";
import { isSourceFolderPath } from "../vaults/sourceFolders";
import type { AiLevel } from "./api";
import { describedNoteName, describedNoteText, useDescription, withDescription } from "./describe";
import { useResolvedFor } from "./Levels";
import { writeNew } from "./newNote";
import { accentButtonClass, isRunning, RunAgain, RunStatus } from "./RunParts";

const noop = () => {};

/**
 * A picture's description beside it, below it on a phone (understanding documents design §2): run as it opens, again at any
 * level, ended when it closes. It goes into `note`, the one the viewer was opened from, where that embeds the picture and
 * she may change it, or into a note of its own beside the picture where she may write there; else it is only copied, as in a
 * source's folder, whose files are the source's. `onInserted`: it stands in the note now.
 */
export default function DescribePanel({ path, version, note, level, onClose, onInserted }: { path: string; version: string; note: string | null; level: AiLevel; onClose(): void; onInserted(): void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { run, again, stop, stale } = useDescription(path, version, level);
  const { resolved } = useResolvedFor(path, true);
  const openNote = useOpenNote();
  const save = useSaveNote(note ?? "");
  const { copy, status: copied } = useCopied();
  const [writing, setWriting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => setProblem(null), [run.startedAt]);
  // Closed or paged on while a write was under way: what it leads to is no longer wanted.
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);

  const own = !isSourceFolderPath(path);
  const content = useNote(note, { cached: true }).data?.content;
  const held = [useFileMarks(note).sentence !== null, useIsArticle(note), !useMayChange(note ?? path)].some(Boolean);
  const place = useMemo(() => (own && !held && content !== undefined ? withDescription(content, path, "") : null), [own, held, content, path]);
  const beside = useMayChange(describedNoteName(path, 1)) && own;
  const acceptable = run.phase === "done" && run.text.trim() !== "" && !writing && !stale;
  const shownProblem = problem ?? run.error ?? (stale ? t("ai.describe.changed") : null);

  const write = async (work: () => Promise<void>) => {
    setProblem(null);
    setWriting(true);
    try {
      await work();
    } catch (e) {
      setProblem(errorText(e));
    } finally {
      setWriting(false);
    }
  };

  const insert = () =>
    write(async () => {
      const changed = () => setProblem(t("ai.result.changed"));
      const editing = () => useEditor.getState().putText?.path === note;
      // Open in Edit mode behind the viewer, what is written there is saved first, and the description goes through the
      // editor, as an accepted result does (`ResultView`): it would otherwise keep the old text and run into this write.
      if (editing() && !(await useEditor.getState().beforeRead?.({ reread: false }))) return changed();
      const read = queryClient.getQueryData<NoteView>(["note", note]);
      const next = read && withDescription(read.content, path, run.text);
      if (!next) return changed();
      const written = editing() ? await useEditor.getState().putText!.put(read.content, next.text) : !("conflict" in (await save.mutateAsync({ content: next.text, version: read.version })));
      if (!written) return changed();
      showToast(t("ai.describe.inserted", { note: titleOf(note!) }));
      if (here.current) onInserted();
    });

  const makeNote = () =>
    write(async () => {
      const made = await writeNew(queryClient, (n) => describedNoteName(path, n), describedNoteText(path, run.text));
      if (here.current) openNote(made);
    });

  return (
    <section
      aria-label={t("ai.result.label")}
      data-keeps-arrows
      className="flex h-[60%] min-h-0 flex-none flex-col gap-3 border-t border-line bg-surface p-3 pb-[max(12px,env(safe-area-inset-bottom))] text-text sm:landscape:h-auto sm:landscape:w-[min(30rem,45%)] sm:landscape:border-t-0 sm:landscape:border-l lg:h-auto lg:w-[min(30rem,45%)] lg:border-t-0 lg:border-l"
    >
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate font-bold text-text">{t("ai.describe.title")}</h2>
        <button
          type="button"
          aria-label={t("ai.result.close")}
          title={t("ai.result.close")}
          onClick={onClose}
          className="flex size-11 flex-none items-center justify-center rounded-[8px] text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
        >
          <X size={19} strokeWidth={1.8} aria-hidden />
        </button>
      </div>
      <RunAgain level={run.level} resolved={resolved} onRun={again} />
      <RunStatus run={run} />
      <div className="min-h-16 flex-1 overflow-y-auto rounded-[12px] border border-line bg-bg px-4 py-3">
        {run.text && <MarkdownView source={run.text} links={undefined} tasksDisabled onToggleTask={noop} onCreateMissing={noop} tagsStill />}
      </div>
      {place && acceptable && <p className="text-sm text-text-body">{t("ai.describe.goesTo", { note: titleOf(note!) })}</p>}
      {shownProblem && <FormError>{shownProblem}</FormError>}
      {copied}
      <div className="flex flex-wrap gap-2">
        {place && (
          <button type="button" disabled={!acceptable} onClick={() => void insert()} className={accentButtonClass}>
            {t(place.replaced ? "ai.describe.replace" : "ai.describe.insert")}
          </button>
        )}
        {beside && (
          <button type="button" disabled={!acceptable} onClick={() => void makeNote()} className={secondaryButtonClass}>
            {t("ai.describe.newNote")}
          </button>
        )}
        <span className="flex-1" />
        {isRunning(run) && (
          <button type="button" onClick={stop} className={secondaryButtonClass}>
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
